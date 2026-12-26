"use client";
import Link from "next/link";
import { useActionState, useState } from "react";
import { approveAll, discardDraft, saveDraft } from "@/app/actions";
import type { Draft } from "@/lib/data";
import { PLATFORM_NAME, PLATFORMS, type Platform } from "@/lib/types";

const CAPTION_LABEL: Record<Platform, string> = {
  tiktok: "TikTok caption",
  youtube: "YouTube description",
  instagram: "Instagram caption",
  threads: "Threads text",
};

type Answer = "yes" | "no" | "";
const toAnswer = (v: boolean | null): Answer => (v === true ? "yes" : v === false ? "no" : "");

function formatSize(bytes: number): string {
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

function AnswerGroup({ name, legend, value, onChange }: { name: string; legend: string; value: Answer; onChange: (v: Answer) => void }) {
  return (
    <fieldset>
      <legend>
        {legend} <span className="required">Required to approve</span>
      </legend>
      <div className="radios">
        <label><input type="radio" name={name} value="yes" checked={value === "yes"} onChange={() => onChange("yes")} /> Yes</label>
        <label><input type="radio" name={name} value="no" checked={value === "no"} onChange={() => onChange("no")} /> No</label>
      </div>
    </fieldset>
  );
}

export function DraftCard({ draft, url }: { draft: Draft; url: string }) {
  const [state, formAction, pending] = useActionState(saveDraft, null);
  // Controlled inputs keep typed text when an action returns an error.
  const [title, setTitle] = useState(draft.title);
  const [captions, setCaptions] = useState<Record<Platform, string>>(() => {
    const init = {} as Record<Platform, string>;
    for (const p of PLATFORMS) init[p] = draft.captions[p] ?? "";
    return init;
  });
  const [madeForKids, setMadeForKids] = useState<Answer>(toAnswer(draft.made_for_kids));
  const [aiGenerated, setAiGenerated] = useState<Answer>(toAnswer(draft.ai_generated));
  const headingId = `draft-${draft.id}`;

  return (
    <article className="card draft" aria-labelledby={headingId}>
      <div className="draft-head">
        <h2 id={headingId}>{draft.title}</h2>
        <dl className="draft-meta">
          <div><dt>Set</dt><dd>{draft.set_name}</dd></div>
          <div><dt>Length</dt><dd>{draft.duration_seconds.toFixed(1)} s</dd></div>
          <div><dt>Size</dt><dd>{formatSize(draft.size_bytes)}</dd></div>
        </dl>
      </div>

      <video className="preview" src={url} controls preload="metadata" playsInline aria-label={`Preview of ${draft.title}`} />

      <p className={draft.platforms.length ? "platforms" : "platforms none"}>
        {draft.platforms.length ? (
          <>Will post to {draft.platforms.map((p) => PLATFORM_NAME[p]).join(", ")} when approved.</>
        ) : (
          <>No account in this set is connected yet. <Link href="/accounts">Connect an account</Link></>
        )}
      </p>

      <form action={formAction} className="field-group">
        <input type="hidden" name="id" value={draft.id} />
        <label>
          Title
          <input name="title" maxLength={100} value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <p className="field-note">{title.length} of 100 characters</p>

        {PLATFORMS.map((p) => (
          <label key={p}>
            {CAPTION_LABEL[p]}
            <textarea
              name={`caption_${p}`}
              value={captions[p]}
              onChange={(e) => setCaptions((c) => ({ ...c, [p]: e.target.value }))}
            />
          </label>
        ))}

        <AnswerGroup name="made_for_kids" legend="Made for kids?" value={madeForKids} onChange={setMadeForKids} />
        <AnswerGroup name="ai_generated" legend="Realistic AI-made or altered content?" value={aiGenerated} onChange={setAiGenerated} />

        {state?.error && <p role="alert" className="alert bad">{state.error}</p>}
        {state?.ok && <p role="status" className="ok">{state.ok}</p>}

        <div className="draft-actions">
          <div>
            <button name="intent" value="save" disabled={pending}>Save</button>
            <button name="intent" value="approve" className="primary" disabled={pending}>Approve</button>
          </div>
        </div>
      </form>

      <form
        action={discardDraft}
        onSubmit={(e) => {
          if (!confirm(`Discard "${draft.title}"? The file is deleted and cannot be recovered.`)) e.preventDefault();
        }}
      >
        <input type="hidden" name="id" value={draft.id} />
        <button className="danger">Discard this video</button>
      </form>
    </article>
  );
}

export function ApproveAll({ count }: { count: number }) {
  const [state, formAction, pending] = useActionState(approveAll, null);
  return (
    <form action={formAction} className="card approve-all" aria-labelledby="approve-all-heading">
      <h2 id="approve-all-heading">Approve all</h2>
      <p className="muted">
        Approves the {count === 1 ? "video" : `${count} videos`} below with each video&apos;s last saved text. Each one needs both questions answered. Videos that are not ready stay here with a reason.
      </p>
      {state?.error && <p role="alert" className="alert bad">{state.error}</p>}
      {state?.ok && <p role="status" className="ok">{state.ok}</p>}
      <div>
        <button className="primary" disabled={pending}>Approve all</button>
      </div>
    </form>
  );
}
