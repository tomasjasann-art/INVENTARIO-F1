import { notFound, redirect } from "next/navigation";
import { getAuthenticatedUser, getKardexAccess, signInPath, signOutPath } from "../auth";
import { canEditDispatch, dispatchEnabled, dispatchRole } from "../../lib/dispatch";
import DispatchApp from "./DispatchApp";
import { dispatchAccessRole } from "../../lib/dispatch-server";

export const dynamic = "force-dynamic";
export default async function DispatchPage() {
  if (!dispatchEnabled()) notFound();
  const user = await getAuthenticatedUser();
  if (!user) redirect(signInPath("/despachos"));
  const access = await getKardexAccess(user.email, user.userId, user.authProvider);
  if (!access?.active || access.mustChangePassword || !dispatchRole(access.role)) redirect("/");
  const role = await dispatchAccessRole(access);
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Lima", dateStyle: "short" }).format(new Date());
  return <DispatchApp today={today} name={access.displayName || user.displayName} role={role}
    signOut={signOutPath()} editable={canEditDispatch(role)} />;
}
