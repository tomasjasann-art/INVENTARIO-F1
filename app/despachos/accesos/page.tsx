import { notFound, redirect } from "next/navigation";
import { getAuthenticatedUser, getKardexAccess, signInPath, signOutPath } from "../../auth";
import { dispatchEnabled } from "../../../lib/dispatch";
import DispatchPermissions from "./DispatchPermissions";

export const dynamic = "force-dynamic";

export default async function DispatchPermissionsPage() {
  if (!dispatchEnabled()) notFound();
  const user = await getAuthenticatedUser();
  if (!user) redirect(signInPath("/despachos/accesos"));
  const access = await getKardexAccess(user.email, user.userId, user.authProvider);
  if (!access?.active || access.mustChangePassword || access.role !== "ADMINISTRADOR") redirect("/despachos");
  return <DispatchPermissions name={access.displayName || user.displayName} signOut={signOutPath()} />;
}
