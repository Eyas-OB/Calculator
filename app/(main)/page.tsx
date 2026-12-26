import Link from "next/link";
import { getSets } from "@/lib/data";
import { UploadForm } from "./upload-form";

export default async function UploadPage() {
  return (
    <>
      <h1>Upload</h1>
      <UploadForm sets={[...(await getSets())]} />
      <p><Link href="/approve">Go to approve</Link></p>
    </>
  );
}
