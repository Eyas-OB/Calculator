"use client";
import { useActionState, useState } from "react";
import { addSet, connectTikTok, setPostTime } from "@/app/actions";

type Choice = { id: string; handle: string; disconnected: boolean };

export function ConnectTikTokForm({ channelId, connected, choices }: { channelId: string; connected: boolean; choices: Choice[] }) {
  const [state, formAction, pending] = useActionState(connectTikTok, null);
  const [buffer, setBuffer] = useState(choices.find((c) => !c.disconnected)?.id ?? "");
  const selectId = `buffer-${channelId}`;

  if (!choices.length) {
    return <p className="muted">No TikTok accounts found in Buffer. Connect TikTok in Buffer first.</p>;
  }

  return (
    <form action={formAction} className="stack">
      <input type="hidden" name="id" value={channelId} />
      <label htmlFor={selectId}>
        TikTok account
        <select id={selectId} name="buffer" value={buffer} onChange={(e) => setBuffer(e.target.value)}>
          {choices.map((c) => (
            <option key={c.id} value={c.id} disabled={c.disconnected}>
              {c.handle}{c.disconnected ? " (Buffer lost its login)" : ""}
            </option>
          ))}
        </select>
      </label>
      <div className="row">
        <button disabled={pending}>{connected ? "Change TikTok account" : "Connect TikTok"}</button>
      </div>
      {state?.error && <p role="alert" className="alert bad">{state.error}</p>}
      {state?.ok && <p role="status" className="ok">{state.ok}</p>}
    </form>
  );
}

export function PostTimeForm({ channelId, postTime, label }: { channelId: string; postTime: string; label: string }) {
  const [state, formAction, pending] = useActionState(setPostTime, null);
  const [time, setTime] = useState(postTime);
  const inputId = `post-time-${channelId}`;

  return (
    <form action={formAction} className="row">
      <input type="hidden" name="id" value={channelId} />
      <label htmlFor={inputId}>
        Posts at (Chicago time) <span className="sr-only">for {label}</span>
      </label>
      <input id={inputId} type="time" name="post_time" value={time} onChange={(e) => setTime(e.target.value)} required />
      <button disabled={pending}>Save time</button>
      {state?.error && <span role="alert" className="error">{state.error}</span>}
      {state?.ok && <span role="status" className="ok">{state.ok}</span>}
    </form>
  );
}

export function AddSetForm() {
  const [state, formAction, pending] = useActionState(addSet, null);
  const [name, setName] = useState("");
  return (
    <form action={formAction} className="stack">
      <label>
        Set name
        <input name="name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} required />
      </label>
      <div className="row">
        <button className="primary" disabled={pending}>Add set</button>
      </div>
      {state?.error && <p role="alert" className="alert bad">{state.error}</p>}
      {state?.ok && <p role="status" className="ok">{state.ok}</p>}
    </form>
  );
}
