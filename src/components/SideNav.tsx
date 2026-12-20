"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { canManage, type TenantRole } from "@/lib/roles";

export type NavTenant = { id: string; name: string; role: TenantRole };

/** Left column of the work area. Pure navigation: the tenant is taken from ?tenant= like the pages do. */
export default function SideNav({ tenants, isAdmin, email, logout }: {
  tenants: NavTenant[]; isAdmin: boolean; email: string; logout: () => void | Promise<void>;
}) {
  const path = usePathname();
  const wanted = useSearchParams().get("tenant");
  const current = tenants.find((t) => t.id === wanted) ?? tenants[0] ?? null;
  const q = current ? `?tenant=${current.id}` : "";
  const staff = current ? canManage(current.role) : false;
  const items: { href: string; label: string; on: boolean; hide?: boolean }[] = [
    { href: `/app${q}`, label: "Start", on: path === "/app" },
    { href: `/app/campaigns${q}`, label: staff ? "Utskick" : "Utskick (utkast)", on: path.startsWith("/app/campaigns") },
    { href: `/app/list${q}`, label: "Adresslista", on: path.startsWith("/app/list"), hide: !staff },
    { href: `/app/hjalp${q}`, label: "Hjälp", on: path.startsWith("/app/hjalp") },
    { href: `/admin${q}`, label: "D&G administration", on: path.startsWith("/admin"), hide: !isAdmin },
  ];
  return (
    <aside className="side">
      <Link href={`/app${q}`} className="side-mark" aria-label="D&G Utskick, start">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/dg-logo-white.svg" alt="" width={34} height={35} /><em>Utskick</em>
      </Link>
      {current && (
        <div className="side-ten">
          <small>Förening</small>
          {current.name}
          {tenants.length > 1 && (
            <div className="side-switch">
              {tenants.filter((t) => t.id !== current.id).map((t) => <Link key={t.id} href={`${path}?tenant=${t.id}`}>Byt till {t.name}</Link>)}
            </div>
          )}
        </div>
      )}
      <nav className="side-nav" aria-label="Meny">
        {items.filter((i) => !i.hide).map((i) => (
          <Link key={i.href} href={i.href} className={i.on ? "on" : ""} aria-current={i.on ? "page" : undefined}>{i.label}</Link>
        ))}
      </nav>
      <div className="side-me">
        <span title={email}>{email}</span>
        <form action={logout}><button className="link" type="submit">Logga ut</button></form>
      </div>
    </aside>
  );
}
