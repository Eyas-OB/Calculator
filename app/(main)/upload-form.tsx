"use client";
import { useRef, useState } from "react";
import { finishUpload, startUpload, type FileFacts } from "@/app/actions";
import type { SetRow } from "@/lib/data";
import { videoErrors } from "@/lib/types";

type Item = { key: string; name: string; state: "checking" | "uploading" | "done" | "error"; percent: number; error?: string };

/** Safari and some systems leave the type empty for .mov files. */
const typeOf = (f: File) => f.type || (/\.mov$/i.test(f.name) ? "video/quicktime" : /\.mp4$/i.test(f.name) ? "video/mp4" : "");

function measure(file: File): Promise<{ width: number; height: number; duration: number }> {
  return new Promise((resolve, reject) => {
    const v = document.createElement("video");
    const url = URL.createObjectURL(file);
    const end = (fn: () => void) => { clearTimeout(timer); URL.revokeObjectURL(url); fn(); };
    const timer = setTimeout(() => end(() => reject(new Error("This browser can’t read the video."))), 20_000);
    v.preload = "metadata";
    v.onloadedmetadata = () => end(() => resolve({ width: v.videoWidth, height: v.videoHeight, duration: v.duration }));
    v.onerror = () => end(() => reject(new Error("This browser can’t read the video. Export it as H.264 MP4.")));
    v.src = url;
  });
}

function send(url: string, file: File, type: string, onPercent: (n: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("PUT", url);
    x.setRequestHeader("Content-Type", type);
    x.upload.onprogress = (e) => e.lengthComputable && onPercent(Math.round((e.loaded / e.total) * 100));
    x.onload = () => (x.status < 300 ? resolve() : reject(new Error(`Upload refused (${x.status}).`)));
    x.onerror = () => reject(new Error("The upload was interrupted."));
    x.send(file);
  });
}

export function UploadForm({ sets }: { sets: SetRow[] }) {
  const [setKey, setSetKey] = useState(sets[0]?.key ?? "");
  const [items, setItems] = useState<Item[]>([]);
  const [over, setOver] = useState(false);
  const queue = useRef(Promise.resolve());

  const patch = (key: string, p: Partial<Item>) => setItems((all) => all.map((i) => (i.key === key ? { ...i, ...p } : i)));

  async function upload(key: string, file: File, set: string) {
    try {
      const type = typeOf(file);
      const early = videoErrors({ type, size: file.size, width: 1, height: 2, duration: 3 }); // before reading a huge file
      if (early.length) throw new Error(early.join(" "));
      const size = await measure(file);
      const errors = videoErrors({ type, size: file.size, ...size });
      if (errors.length) throw new Error(errors.join(" "));
      const hash = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      const facts: FileFacts = {
        setKey: set, name: file.name, type, size: file.size, ...size,
        sha256: [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join(""),
      };
      const start = await startUpload(facts);
      if ("error" in start) throw new Error(start.error);
      patch(key, { state: "uploading" });
      await send(start.url, file, type, (percent) => patch(key, { percent }));
      const end = await finishUpload(start.path, facts);
      if ("error" in end) throw new Error(end.error);
      patch(key, { state: "done", percent: 100 });
    } catch (e) {
      patch(key, { state: "error", error: (e as Error).message });
    }
  }

  function add(files: FileList | null) {
    for (const file of Array.from(files ?? [])) {
      const key = crypto.randomUUID();
      setItems((all) => [...all, { key, name: file.name, state: "checking", percent: 0 }]);
      queue.current = queue.current.then(() => upload(key, file, setKey)); // one at a time
    }
  }

  return (
    <div className="stack">
      <fieldset className="chips">
        <legend>Set</legend>
        {sets.map((s) => (
          <label key={s.key}><input type="radio" name="set" checked={setKey === s.key} onChange={() => setSetKey(s.key)} /> {s.name}</label>
        ))}
      </fieldset>
      <label className={`drop${over ? " over" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}>
        <input type="file" accept="video/mp4,video/quicktime,.mp4,.mov" multiple onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
        <strong>Drop Shorts here, or choose files</strong>
        <span className="muted">Vertical MP4 or MOV, 3 to 60 seconds, up to 50 MB each</span>
      </label>
      {items.length > 0 && (
        <ul className="uploads" aria-live="polite">
          {items.map((i) => (
            <li key={i.key} className={i.state}>
              <span className="name">{i.name}</span>
              {i.state === "checking" && <span className="muted">Waiting</span>}
              {i.state === "uploading" && <progress max={100} value={i.percent} />}
              {i.state === "done" && <span className="ok">Ready to approve</span>}
              {i.state === "error" && <span className="error">{i.error}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
