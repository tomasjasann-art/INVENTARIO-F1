import { sql } from "drizzle-orm";
import { ZodError, z } from "zod";
import { getDb } from "../../../db";
import { getAuthenticatedUser, getKardexAccess } from "../../auth";
import { dispatchAccessRole } from "../../../lib/dispatch-server";
import { canEditDispatch, canUpdateDispatch, daySchema, dispatchEnabled, dispatchRole, dispatchSchema, guideLimit, type Dispatch } from "../../../lib/dispatch";

class DispatchError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function authorize(write = false) {
  if (!dispatchEnabled()) throw new DispatchError("Módulo no disponible.", 404);
  const user = await getAuthenticatedUser();
  if (!user) throw new DispatchError("Inicia sesión para continuar.", 401);
  const access = await getKardexAccess(user.email, user.userId, user.authProvider);
  if (!access?.active || access.mustChangePassword || !dispatchRole(access.role)) {
    throw new DispatchError("Tu perfil no permite esta operación.", 403);
  }
  const role = await dispatchAccessRole(access);
  if (write && !canUpdateDispatch(role)) throw new DispatchError("Tu perfil es de consulta.", 403);
  return { role, actor: access.displayName || user.displayName || user.email };
}

function failure(error: unknown) {
  if (error instanceof DispatchError) return Response.json({ error: error.message }, { status: error.status });
  if (error instanceof ZodError || error instanceof SyntaxError) {
    const issue = error instanceof ZodError ? error.issues[0] : null;
    return Response.json({ error: issue ? `Revisa ${issue.path.join(".") || "los datos"}: ${issue.message}` : "Los datos no son válidos." }, { status: 400 });
  }
  console.error("dispatch", (error as { code?: string; cause?: { code?: string } })?.cause?.code);
  return Response.json({ error: "No se pudo completar la operación de despachos." }, { status: 500 });
}

function json(data: unknown) {
  return Response.json(data, { headers: { "Cache-Control": "private, no-store" } });
}

export async function GET(request: Request) {
  try {
    await authorize();
    const params = new URL(request.url).searchParams;
    const db = getDb();
    if (params.has("guide") || params.has("history")) {
      const id = z.string().uuid().parse(params.get("guide") ?? params.get("history"));
      if (params.has("history")) {
        return json(await db.execute(sql`
          select revision, changed_at as "changedAt", actor, data, guide_name as "guideName"
          from f1_dispatch_preview.history where dispatch_id = ${id} order by revision desc
        `));
      }
      const [file] = await db.execute<{ guide: Buffer; name: string; mime: string }>(sql`
        select guide, guide_name as name, guide_type as mime from f1_dispatch_preview.dispatches where id = ${id} and guide is not null
      `);
      if (!file) throw new DispatchError("Guía no encontrada.", 404);
      return new Response(new Uint8Array(file.guide), { headers: {
        "Content-Type": file.mime, "X-Content-Type-Options": "nosniff",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.name).replace(/['()*]/g, "_")}`,
        "Cache-Control": "private, no-store"
      } });
    }
    const from = daySchema.parse(params.get("from"));
    const to = daySchema.parse(params.get("to"));
    if (!(Date.parse(to) - Date.parse(from) >= 0 && Date.parse(to) - Date.parse(from) <= 6 * 86400000)) {
      throw new DispatchError("Selecciona un día o una semana.", 400);
    }
    const result = await db.execute<{ data: Dispatch; revision: number; guideName: string | null }>(sql`
      select data, revision, guide_name as "guideName" from f1_dispatch_preview.dispatches
      where day between ${from} and ${to} order by day, data->>'time', id
    `);
    return json(result.map(({ data, revision, guideName }) => ({ ...data, revision, guideName })));
  } catch (error) { return failure(error); }
}

async function readGuide(value: FormDataEntryValue | null) {
  if (!(value instanceof File) || value.size === 0) return null;
  if (value.size > guideLimit) throw new DispatchError("El archivo de GR supera los 3 MB.", 413);
  const bytes = Buffer.from(await value.arrayBuffer());
  const signature = bytes.subarray(0, 8).toString("hex");
  const mime = signature.startsWith("255044462d") ? "application/pdf"
    : signature.startsWith("ffd8ff") ? "image/jpeg"
    : signature === "89504e470d0a1a0a" ? "image/png" : "";
  if (!mime) throw new DispatchError("Adjunta una GR válida en PDF, JPG o PNG.", 400);
  const name = Array.from(value.name).filter(char => char >= " " && char !== String.fromCharCode(127))
    .slice(0, 180).join("").trim() || "Guía de remisión";
  return { bytes, name, mime };
}

export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== new URL(request.url).origin) throw new DispatchError("Origen no permitido.", 403);
    const { actor, role } = await authorize(true);
    if (new URL(request.url).searchParams.has("warehouse")) {
      if (role !== "ADMINISTRADOR") throw new DispatchError("Solo un administrador puede gestionar el acceso de Almacén.", 403);
      const { username, enabled } = z.object({ username: z.string().trim().toLowerCase().min(1).max(100), enabled: z.boolean() }).parse(await request.json());
      const [account] = await getDb().execute<{ id: number }>(sql`
        select id from public.app_users where username = ${username} and
          (${!enabled} or (active and role = 'SOLO_LECTURA'))
      `);
      if (!account) throw new DispatchError("Para habilitar Almacén, indica una cuenta activa con rol Solo lectura.", 404);
      if (enabled) {
        await getDb().execute(sql`insert into f1_dispatch_preview.warehouse_users (user_id) values (${account.id}) on conflict do nothing`);
      } else {
        await getDb().execute(sql`delete from f1_dispatch_preview.warehouse_users where user_id = ${account.id}`);
      }
      return json({ enabled });
    }
    if (Number(request.headers.get("content-length")) > guideLimit + 524288) throw new DispatchError("Carga demasiado grande.", 413);
    const multipart = request.headers.get("content-type")?.startsWith("multipart/form-data");
    const form = multipart ? await request.formData() : null;
    const statusOnly = form?.get("mode") === "status";
    if (!statusOnly && !canEditDispatch(role)) throw new DispatchError("Almacén solo puede actualizar estados y guías.", 403);
    const records = z.array(dispatchSchema).min(1).max(form ? 1 : 100).parse(
      form ? [JSON.parse(String(form.get("dispatch")))] : await request.json()
    );
    if (new Set(records.map(row => row.id)).size !== records.length) throw new DispatchError("La carga contiene filas duplicadas.", 400);
    const guide = await readGuide(form?.get("guide") ?? null);
    const result = await getDb().transaction(async tx => {
      const saved: Dispatch[] = [];
      for (const row of records) {
        const { id, revision, status } = row;
        const [current] = await tx.execute<{ revision: number; guideName: string | null; data: Dispatch }>(sql`
          select revision, guide_name as "guideName", data from f1_dispatch_preview.dispatches where id = ${id} for update
        `);
        if (statusOnly && !current) throw new DispatchError("El despacho no existe.", 404);
        if ((current?.revision ?? 0) !== revision) throw new DispatchError("La fila cambió. Actualiza antes de volver a guardar.", 409);
        const entry = statusOnly ? { ...current.data, status } : row;
        const day = entry.day;
        const guideName = guide?.name ?? current?.guideName ?? null;
        if (status === "Despachado" && !guideName) throw new DispatchError("Adjunta la guía de remisión antes de marcar el despacho como despachado.", 400);
        const next = revision + 1;
        const data = JSON.stringify({ ...entry, revision: next });
        if (current) {
          await tx.execute(sql`
            update f1_dispatch_preview.dispatches set day = ${day}, revision = ${next}, data = ${data}::jsonb,
            guide = coalesce(${guide?.bytes ?? null}::bytea, guide), guide_name = ${guideName},
            guide_type = coalesce(${guide?.mime ?? null}, guide_type) where id = ${id}
          `);
        } else {
          const inserted = await tx.execute(sql`
            insert into f1_dispatch_preview.dispatches (id, day, revision, data, guide, guide_name, guide_type)
            values (${id}, ${day}, ${next}, ${data}::jsonb, ${guide?.bytes ?? null}, ${guideName}, ${guide?.mime ?? null})
            on conflict (id) do nothing returning id
          `);
          if (!inserted.length) throw new DispatchError("La fila ya se guardó. Actualiza antes de continuar.", 409);
        }
        await tx.execute(sql`
          insert into f1_dispatch_preview.history (dispatch_id, revision, actor, data, guide_name)
          values (${id}, ${next}, ${actor}, ${data}::jsonb, ${guideName})
        `);
        saved.push({ ...entry, revision: next, guideName });
      }
      return saved;
    });
    return json(result);
  } catch (error) { return failure(error); }
}
