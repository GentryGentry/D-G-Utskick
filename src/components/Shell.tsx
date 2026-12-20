import { Suspense } from "react";
import { requireFullAuth } from "@/lib/auth";
import { loadContext } from "@/lib/tenant";
import { logout } from "@/app/login/actions";
import SideNav from "./SideNav";

/** Frame for every signed-in page: dark side column, light work area. Reads only the user's own memberships. */
export default async function Shell({ children }: { children: React.ReactNode }) {
  const { supabase, user } = await requireFullAuth();
  const { tenants, isAdmin } = await loadContext(supabase, user.id);
  return (
    <div className="shell">
      <Suspense fallback={<aside className="side" />}>
        <SideNav tenants={tenants} isAdmin={isAdmin} email={user.email ?? ""} logout={logout} />
      </Suspense>
      <main className="work">{children}</main>
    </div>
  );
}
