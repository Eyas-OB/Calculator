-- Minimal stand-ins for the Supabase pieces the migration uses, plus the
-- `poster` schema exactly as it was before the migration. Local testing only.
create schema storage; create table storage.objects (bucket_id text, name text, metadata jsonb, created_at timestamptz default now());
create schema cron; create function cron.schedule(text, text, text) returns bigint language sql as 'select 1::bigint';
create schema net; create function net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds int) returns bigint language sql as 'select 1::bigint';
create schema vault; create table vault.decrypted_secrets (name text, decrypted_secret text);
create schema poster;
create table poster.channels (
  id uuid primary key default gen_random_uuid(),
  set_key text not null constraint channels_set_key_check check (set_key in ('ball_vs_ball','trivia','dev')),
  platform text not null constraint channels_platform_check check (platform in ('tiktok','instagram','threads','facebook','youtube')),
  publish_via text not null check (publish_via in ('direct','buffer','manual')),
  handle text, external_id text, post_time time not null default '17:00', active boolean not null default false,
  created_at timestamptz not null default now(), unique (set_key, platform));
create table poster.videos (
  id uuid primary key default gen_random_uuid(),
  set_key text not null constraint videos_set_key_check check (set_key in ('ball_vs_ball','trivia','dev')),
  storage_path text not null unique, sha256 text not null unique check (sha256 ~ '^[0-9a-f]{64}$'),
  title text not null, captions jsonb not null default '{}',
  duration_seconds numeric not null check (duration_seconds > 0 and duration_seconds <= 60),
  width int not null check (width > 0), height int not null check (height > 0),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 52428800),
  approved_at timestamptz, file_deleted_at timestamptz, created_at timestamptz not null default now(), check (height > width));
create table poster.posts (
  id uuid primary key default gen_random_uuid(),
  video_id uuid not null references poster.videos on delete restrict,
  channel_id uuid not null references poster.channels on delete restrict,
  caption text not null, post_date date not null, scheduled_for timestamptz not null,
  status text not null default 'queued' check (status in ('queued','publishing','published','failed','needs_check','cancelled')),
  attempts int not null default 0, next_attempt_at timestamptz, claimed_at timestamptz, published_at timestamptz,
  remote_id text, remote_url text, last_error text, created_at timestamptz not null default now(), unique (video_id, channel_id));
create unique index posts_one_per_channel_per_day on poster.posts (channel_id, post_date) where status <> 'cancelled';
alter table poster.channels enable row level security; alter table poster.videos enable row level security; alter table poster.posts enable row level security;
create view poster.videos_ready_to_delete as select v.id, v.storage_path from poster.videos v join poster.posts p on p.video_id = v.id
  where v.file_deleted_at is null group by v.id, v.storage_path
  having bool_and(p.status in ('published','cancelled')) and bool_or(p.status = 'published');
create view poster.runway as select s.set_key, count(distinct p.post_date) as days_queued, max(p.post_date) as last_day
  from (select distinct set_key from poster.channels where active) s left join poster.channels c on c.set_key = s.set_key
  left join poster.posts p on p.channel_id = c.id and p.status = 'queued' group by s.set_key;
create function poster.approve_video(p_video_id uuid) returns date language sql as 'select current_date';
create function poster.claim_due_posts(p_limit integer default 5) returns setof poster.posts language sql as 'select * from poster.posts limit 0';
create function poster.mark_failed(p_post_id uuid, p_error text, p_definite boolean) returns text language sql as 'select null::text';
create function poster.mark_published(p_post_id uuid, p_remote_id text, p_remote_url text default null) returns void language sql as '';
insert into poster.channels (set_key, platform, publish_via)
  select s, p, case p when 'tiktok' then 'buffer' else 'direct' end
  from unnest(array['ball_vs_ball','trivia','dev']) s, unnest(array['tiktok','instagram','threads','facebook','youtube']) p;
