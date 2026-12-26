import Link from "next/link";
import { logout } from "@/app/actions";
import { requireOwner } from "@/lib/auth";
import { getAlerts } from "@/lib/data";

export const dynamic = "force-dynamic";

const PAGES = [["/", "Upload"], ["/approve", "Approve"], ["/queue", "Queue"], ["/accounts", "Accounts"], ["/stats", "Stats"]];

export default async function MainLayout({ children }: { children: React.ReactNode }) {
  await requireOwner();
  const alerts = await getAlerts();
  return (
    <>
      <header className="top">
        <strong>Shorts Poster</strong>
        <nav>{PAGES.map(([href, name]) => <Link key={href} href={href}>{name}</Link>)}</nav>
        <form action={logout}><button className="link">Log out</button></form>
      </header>
      {alerts.length > 0 && (
        <section className="alerts" aria-label="Alerts">
          {alerts.map((a) => (
            <p key={a.text} className={`alert ${a.level}`}>{a.text}{a.href && <> <Link href={a.href}>Open</Link></>}</p>
          ))}
        </section>
      )}
      <main>{children}</main>
    </>
  );
}
