import { sql } from "drizzle-orm";
import { getDb } from "../db";

export async function dispatchAccessRole(access: { id: number; role: string }) {
  if (access.role !== "SOLO_LECTURA") return access.role;
  const [warehouse] = await getDb().execute(sql`
    select user_id from f1_dispatch_preview.warehouse_users where user_id = ${access.id}
  `);
  return warehouse ? "ALMACEN" : access.role;
}
