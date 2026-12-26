-- Shorts Poster. Everything here lives in the private `poster` schema.
-- It never touches public tables, auth, or the other storage buckets.

create extension if not exists pg_net with schema extensions;

-- 1. Sets -------------------------------------------------------------------
create table poster.sets (
  key text primary key check (key ~ '^[a-z0-9_]{1,40}$'),
  name text not null check (length(name) between 1 and 60),
  created_at timestamptz not null default now()
);
insert into poster.sets (key, name) values
  ('ball_vs_ball', 'Ball vs Ball'), ('trivia', 'Trivia'), ('dev', 'Dev');

delete from poster.channels where platform = 'facebook';

alter table poster.channels
  drop constraint channels_set_key_check,
  drop constraint channels_platform_check,
  add constraint channels_platform_check check (platform in ('tiktok', 'youtube', 'instagram', 'threads')),
  add constraint channels_set_key_fkey foreign key (set_key) references poster.sets (key);
-- One real account can only belong to one set, so it can't get two videos a day by mistake.
create unique index channels_one_account on poster.channels (platform, external_id) where external_id is not null;

alter table poster.videos
  drop constraint videos_set_key_check,
  add constraint videos_set_key_fkey foreign key (set_key) references poster.sets (key),
  add column made_for_kids boolean,
  add column ai_generated boolean;

-- 2. Posting state ----------------------------------------------------------
-- step: null = nothing sent; prepared = uploaded but not public (safe to redo);
--       submitting = the one call that makes it public is in flight (never redo);
--       submitted = platform accepted it, waiting to see it live (read-only checks).
alter table poster.posts
  add column step text check (step in ('prepared', 'submitting', 'submitted')),
  add column step_data jsonb not null default '{}',
  add column claim_token uuid,
  add column locked_until timestamptz,
  add column started_at timestamptz,
  add column dry_run_at timestamptz;

drop function poster.claim_due_posts(integer);
drop function poster.mark_failed(uuid, text, boolean);
drop function poster.mark_published(uuid, text, text);

create function poster.mark_failed(p_post_id uuid, p_token uuid, p_error text, p_definite boolean, p_retry boolean default true)
returns text language plpgsql set search_path to '' as $$
declare s text;
begin
  update poster.posts set last_error = left(p_error, 1000),
    status = case when not p_definite then 'needs_check' when p_retry and attempts < 3 then 'queued' else 'failed' end,
    next_attempt_at = case when p_definite and p_retry and attempts < 3 then now() + attempts * interval '10 minutes' end,
    step = case when p_definite then null else step end,
    step_data = case when p_definite then '{}'::jsonb else step_data end,
    claim_token = null, locked_until = null
  where id = p_post_id and claim_token = p_token and status = 'publishing' returning status into s;
  if s is null then raise exception 'lost claim on post %', p_post_id; end if;
  return s;
end $$;

create function poster.mark_published(p_post_id uuid, p_token uuid, p_remote_id text, p_remote_url text default null)
returns void language plpgsql set search_path to '' as $$
begin
  update poster.posts set status = 'published', published_at = now(), remote_id = p_remote_id,
    remote_url = p_remote_url, last_error = null, claim_token = null, locked_until = null, next_attempt_at = null
  where id = p_post_id and claim_token = p_token and status = 'publishing' and step = 'submitted';
  if not found then raise exception 'lost claim on post %', p_post_id; end if;
end $$;

-- Move a claimed post to its next step. Steps only go forward, and only one
-- caller can ever enter 'submitting' for a given try.
create function poster.advance_post(p_post_id uuid, p_token uuid, p_step text, p_data jsonb default '{}', p_remote_id text default null)
returns void language plpgsql set search_path to '' as $$
begin
  update poster.posts set step = p_step, step_data = step_data || p_data, remote_id = coalesce(p_remote_id, remote_id)
  where id = p_post_id and claim_token = p_token and status = 'publishing' and locked_until > now()
    and case p_step
      when 'prepared' then step is null or step = 'prepared'
      when 'submitting' then step is null or step = 'prepared'
      when 'submitted' then step = 'submitting' end;
  if not found then raise exception 'lost claim on post %', p_post_id; end if;
end $$;

-- Let go of a post that is still being processed by the platform; look again later.
create function poster.release_post(p_post_id uuid, p_token uuid, p_wait interval, p_note text default null)
returns void language plpgsql set search_path to '' as $$
begin
  update poster.posts set claim_token = null, locked_until = null, next_attempt_at = now() + p_wait, last_error = p_note
  where id = p_post_id and claim_token = p_token and status = 'publishing' and step in ('prepared', 'submitted');
  if not found then raise exception 'lost claim on post %', p_post_id; end if;
end $$;

create function poster.claim_post(p_platforms text[], p_skip uuid[] default '{}')
returns setof poster.posts language plpgsql set search_path to '' as $$
declare today date := (now() at time zone 'America/Chicago')::date;
begin
  perform pg_advisory_xact_lock(hashtext('poster:claim'));

  -- Died during the call that makes it public: we can't know, so a person must look.
  update poster.posts set status = 'needs_check', claim_token = null, locked_until = null,
    last_error = 'Interrupted while publishing. Check the account before retrying.'
  where status = 'publishing' and step = 'submitting' and locked_until < now();
  -- Accepted, but not confirmed live after 6 hours.
  update poster.posts set status = 'needs_check', claim_token = null, locked_until = null,
    last_error = coalesce(last_error || ' ', '') || 'Not confirmed live after 6 hours. Check the account.'
  where status = 'publishing' and step = 'submitted' and started_at < now() - interval '6 hours'
    and (locked_until is null or locked_until < now());
  -- Died, or stuck for 6 hours, before anything could be public: safe to try again.
  update poster.posts set claim_token = null, locked_until = null, step = null, step_data = '{}',
    last_error = 'Stopped before publishing.',
    status = case when attempts < 3 then 'queued' else 'failed' end,
    next_attempt_at = case when attempts < 3 then now() + attempts * interval '10 minutes' end
  where status = 'publishing' and (locked_until is null or locked_until < now())
    and (step is null or (step = 'prepared' and started_at < now() - interval '6 hours'));

  return query
  update poster.posts p set
    attempts = p.attempts + case when p.status = 'queued' then 1 else 0 end,
    started_at = case when p.status = 'queued' then now() else p.started_at end,
    status = 'publishing', claimed_at = now(), claim_token = gen_random_uuid(),
    locked_until = now() + interval '10 minutes'
  where p.id = (
    select q.id from poster.posts q join poster.channels c on c.id = q.channel_id
    where c.platform = any (p_platforms) and c.publish_via <> 'manual' and q.id <> all (p_skip) and (
      (q.status = 'publishing' and q.step in ('prepared', 'submitted')
        and (q.locked_until is null or q.locked_until < now())
        and coalesce(q.next_attempt_at, '-infinity') <= now())
      or (q.status = 'queued' and c.active and coalesce(q.next_attempt_at, q.scheduled_for) <= now()
        -- At most one video per account per day, so a backlog never floods an account.
        and not exists (
          select 1 from poster.posts o where o.channel_id = q.channel_id and o.id <> q.id and (
            o.status = 'publishing'
            or (o.status = 'published' and (o.published_at at time zone 'America/Chicago')::date = today)
            or (o.status = 'needs_check' and (o.started_at at time zone 'America/Chicago')::date = today))))
    )
    order by (q.status = 'publishing') desc, q.scheduled_for
    limit 1 for update of q)
  returning p.*;
end $$;

-- Same behavior as before, plus: YouTube needs a made-for-kids answer.
create or replace function poster.approve_video(p_video_id uuid)
returns date language plpgsql set search_path to '' as $$
declare v poster.videos; d date;
begin
  select * into v from poster.videos where id = p_video_id for update;
  if not found then raise exception 'video not found'; end if;
  if v.approved_at is not null then raise exception 'video already approved'; end if;
  if v.made_for_kids is null then raise exception 'answer the made-for-kids question first'; end if;
  if v.ai_generated is null then raise exception 'answer the AI question first'; end if;
  perform pg_advisory_xact_lock(hashtext('poster:' || v.set_key));
  if not exists (select 1 from poster.channels where set_key = v.set_key and active) then
    raise exception 'no active accounts in this set';
  end if;
  d := (now() at time zone 'America/Chicago')::date + 1;
  while exists (
    select 1 from poster.posts p join poster.channels c on c.id = p.channel_id
    where c.set_key = v.set_key and c.active and p.post_date = d and p.status <> 'cancelled'
  ) loop d := d + 1; end loop;
  insert into poster.posts (video_id, channel_id, caption, post_date, scheduled_for)
  select v.id, c.id, coalesce(nullif(v.captions ->> c.platform, ''), v.title), d,
         (d + c.post_time) at time zone 'America/Chicago'
  from poster.channels c where c.set_key = v.set_key and c.active;
  update poster.videos set approved_at = now() where id = v.id;
  return d;
end $$;

-- 3. Metrics, tokens, housekeeping -------------------------------------------
create table poster.post_metrics (
  post_id uuid not null references poster.posts (id) on delete cascade,
  captured_at timestamptz not null default now(),
  views bigint, likes bigint, comments bigint, shares bigint,
  primary key (post_id, captured_at)
);

-- Tokens are AES-256-GCM ciphertext. The key is only in the Vercel environment.
create table poster.account_tokens (
  channel_id uuid primary key references poster.channels (id) on delete cascade,
  access_token_enc text not null,
  refresh_token_enc text,
  expires_at timestamptz,
  refreshed_at timestamptz not null default now(),
  refresh_error text
);

create table poster.app_state (
  key text primary key,
  value jsonb not null default '{}',
  updated_at timestamptz not null default now()
);

create function poster.storage_bytes() returns bigint
language sql stable security definer set search_path to '' as $$
  select coalesce(sum((metadata ->> 'size')::bigint), 0)::bigint from storage.objects
$$;
-- Uploads that were started but never saved.
create function poster.orphan_files() returns setof text
language sql stable security definer set search_path to '' as $$
  select o.name from storage.objects o
  where o.bucket_id = 'poster-shorts' and o.created_at < now() - interval '1 day'
    and not exists (select 1 from poster.videos v where v.storage_path = o.name)
$$;

-- 4. Database login for the app: this schema and nothing else ----------------
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'poster_app') then create role poster_app nologin; end if;
end $$;
grant usage on schema poster to poster_app;
grant select, insert, update, delete on all tables in schema poster to poster_app;

alter table poster.sets enable row level security;
alter table poster.post_metrics enable row level security;
alter table poster.account_tokens enable row level security;
alter table poster.app_state enable row level security;
do $$ declare t text; begin
  foreach t in array array['sets', 'channels', 'videos', 'posts', 'post_metrics', 'account_tokens', 'app_state'] loop
    execute format('create policy app_only on poster.%I to poster_app using (true) with check (true)', t);
  end loop;
end $$;

-- 5. Timer -------------------------------------------------------------------
-- Does nothing until both Vault secrets exist (see README).
create function poster.call_app(p_path text) returns void
language plpgsql set search_path to '' as $$
declare u text; s text;
begin
  select decrypted_secret into u from vault.decrypted_secrets where name = 'poster_app_url';
  select decrypted_secret into s from vault.decrypted_secrets where name = 'poster_cron_secret';
  if u is null or s is null then return; end if;
  perform net.http_post(url := rtrim(u, '/') || p_path, body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || s),
    timeout_milliseconds := 290000);
end $$;

revoke all on all functions in schema poster from public;
grant execute on all functions in schema poster to poster_app;
revoke execute on function poster.call_app(text) from poster_app;

select cron.schedule('poster-worker', '*/5 * * * *', $$select poster.call_app('/api/worker')$$);
select cron.schedule('poster-daily', '20 11 * * *', $$select poster.call_app('/api/daily')$$);
