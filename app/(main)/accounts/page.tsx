import { setActive, tiktokChoices } from "@/app/actions";
import { type Channel, getChannels, getSets } from "@/lib/data";
import { PLATFORM_NAME } from "@/lib/types";
import { AddSetForm, ConnectTikTokForm, PostTimeForm } from "./account-forms";

const LONG_LOGIN = ["instagram", "threads"];

function stateOf(c: Channel): { text: string; cls: string } {
  if (!c.connected) return { text: "Not connected", cls: "off" };
  if (c.refresh_error) return { text: "Needs reconnecting", cls: "needs" };
  return c.active ? { text: "Active", cls: "active" } : { text: "Paused", cls: "paused" };
}

const shortDate = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Chicago" });

export default async function AccountsPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const { ok, error } = await searchParams;
  const [sets, channels, tiktok] = await Promise.all([getSets(), getChannels(), tiktokChoices()]);

  return (
    <>
      <h1>Accounts</h1>
      {ok && <p role="status" className="alert info">{ok}</p>}
      {error && <p role="alert" className="alert bad">{error}</p>}
      {tiktok.error && <p role="alert" className="alert bad">TikTok: {tiktok.error}</p>}

      {sets.map((set) => (
        <section key={set.key} className="card set-card" aria-labelledby={`set-${set.key}`}>
          <h2 id={`set-${set.key}`}>{set.name}</h2>
          <ul className="channels">
            {channels.filter((c) => c.set_key === set.key).map((c) => {
              const s = stateOf(c);
              return (
                <li key={c.id} className="channel">
                  <div className="channel-title">
                    <h3>{PLATFORM_NAME[c.platform]}</h3>
                    <span className={`state ${s.cls}`}>{s.text}</span>
                  </div>
                  {c.handle && <p className="muted">{c.handle}</p>}
                  {LONG_LOGIN.includes(c.platform) && c.expires_at && <p className="muted">Login expires {shortDate(c.expires_at)}</p>}

                  <div className="channel-actions">
                    {c.platform === "tiktok" ? (
                      <ConnectTikTokForm channelId={c.id} connected={c.connected} choices={tiktok.choices} />
                    ) : (
                      <a className="button" href={`/api/connect/${c.platform}?channel=${c.id}`}>
                        {c.connected ? `Reconnect ${PLATFORM_NAME[c.platform]}` : `Connect ${PLATFORM_NAME[c.platform]}`}
                      </a>
                    )}

                    {c.connected && (
                      <form action={setActive} className="row">
                        <input type="hidden" name="id" value={c.id} />
                        <input type="hidden" name="active" value={String(!c.active)} />
                        <button aria-label={`${c.active ? "Pause" : "Resume"} ${PLATFORM_NAME[c.platform]} for ${set.name}`}>
                          {c.active ? "Pause" : "Resume"}
                        </button>
                      </form>
                    )}

                    <PostTimeForm channelId={c.id} postTime={c.post_time} label={`${PLATFORM_NAME[c.platform]} for ${set.name}`} />
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      <section className="card stack" aria-labelledby="add-set-heading">
        <h2 id="add-set-heading">Add a set</h2>
        <p className="muted">A set gets four empty account slots. Connect each account after you add it.</p>
        <AddSetForm />
      </section>
    </>
  );
}
