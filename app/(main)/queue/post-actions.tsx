"use client";
import { useActionState, useState } from "react";
import { resolvePost } from "@/app/actions";
import type { PostStatus } from "@/lib/types";

/** Cancels a queued post after a confirm. */
export function PostCancel({ postId, label }: { postId: string; label: string }) {
  const [state, formAction, pending] = useActionState(resolvePost, null);
  return (
    <form
      action={formAction}
      onSubmit={(e) => {
        if (!confirm(`Cancel the ${label}? It will not be posted.`)) e.preventDefault();
      }}
    >
      <input type="hidden" name="id" value={postId} />
      <button name="intent" value="cancel" className="link danger" disabled={pending} aria-label={`Cancel ${label}`}>
        Cancel
      </button>
      {state?.error && <span role="alert" className="error"> {state.error}</span>}
    </form>
  );
}

/** Actions for a failed or needs_check post. The typed link and checkbox survive an error. */
export function ProblemActions({ postId, status, label }: { postId: string; status: PostStatus; label: string }) {
  const [state, formAction, pending] = useActionState(resolvePost, null);
  const [url, setUrl] = useState("");
  const [notLive, setNotLive] = useState(false);
  const checkId = `not-live-${postId}`;
  const urlId = `live-url-${postId}`;

  return (
    <form action={formAction} className="stack">
      <input type="hidden" name="id" value={postId} />

      {status === "needs_check" && (
        <>
          <label htmlFor={urlId}>
            Link to the live post (optional)
          </label>
          <input id={urlId} type="url" name="url" inputMode="url" placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} />
          <div className="row">
            <button name="intent" value="live" className="primary" formNoValidate disabled={pending} aria-label={`It is live: ${label}`}>
              It is live
            </button>
          </div>
        </>
      )}

      <label className="choice" htmlFor={checkId}>
        <input id={checkId} type="checkbox" name="confirm" value="not_live" required checked={notLive} onChange={(e) => setNotLive(e.target.checked)} />
        I looked at the account and it is not live
      </label>

      <div className="row">
        {status === "needs_check" ? (
          <>
            <button name="intent" value="retry" disabled={pending} aria-label={`Not live, post it again: ${label}`}>Not live, post it again</button>
            <button name="intent" value="cancel" formNoValidate disabled={pending} aria-label={`Not live, skip it: ${label}`}>Not live, skip it</button>
          </>
        ) : (
          <>
            <button name="intent" value="retry" disabled={pending} aria-label={`Post it again: ${label}`}>Post it again</button>
            <button name="intent" value="cancel" formNoValidate disabled={pending} aria-label={`Skip it: ${label}`}>Skip it</button>
          </>
        )}
      </div>

      {state?.error && <p role="alert" className="alert bad">{state.error}</p>}
      {state?.ok && <p role="status" className="ok">{state.ok}</p>}
    </form>
  );
}
