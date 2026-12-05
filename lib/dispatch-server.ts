import { sql } from "drizzle-orm";
import { getDb } from "../db";
import { dispatchIsProduction } from "./dispatch";

const schema = sql.identifier(dispatchIsProduction() ? "f1_dispatch" : "f1_dispatch_preview");
export const dispatchTables = {
  dispatches: sql`${schema}.dispatches`,
  history: sql`${schema}.history`,
  warehouseUsers: sql`${schema}.warehouse_users`,
};

export async function dispatchAccessRole(access: { id: number; role: string }) {
  if (access.role !== "SOLO_LECTURA") return access.role;
  const [permission] = await getDb().execute<{ role: string }>(sql`
    select role from ${dispatchTables.warehouseUsers} where user_id = ${access.id}
  `);
  return permission?.role ?? access.role;
}
