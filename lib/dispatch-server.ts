import { sql } from "drizzle-orm";
import { getDb } from "../db";

export async function dispatchAccessRole(access: { id: number; role: string }) {
  if (access.role !== "SOLO_LECTURA") return access.role;
  const [permission] = await getDb().execute<{ role: string }>(sql`
    select role from f1_dispatch_preview.warehouse_users where user_id = ${access.id}
  `);
  return permission?.role ?? access.role;
}
