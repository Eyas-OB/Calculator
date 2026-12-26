import Link from "next/link";
import { getDrafts } from "@/lib/data";
import { signedUrl } from "@/lib/storage";
import { ApproveAll, DraftCard } from "./draft-card";

export default async function ApprovePage() {
  const drafts = await getDrafts();
  const items = await Promise.all(drafts.map(async (draft) => ({ draft, url: await signedUrl(draft.storage_path, 3600) })));

  return (
    <>
      <h1>Approve</h1>
      {items.length === 0 ? (
        <section className="card empty stack" aria-label="Nothing to approve">
          <p>Nothing waiting for approval.</p>
          <p><Link href="/">Upload Shorts</Link></p>
        </section>
      ) : (
        <>
          <ApproveAll count={items.length} />
          {items.map(({ draft, url }) => (
            <DraftCard key={draft.id} draft={draft} url={url} />
          ))}
        </>
      )}
    </>
  );
}
