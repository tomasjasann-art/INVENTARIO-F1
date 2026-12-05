import { createHash, randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { ZodError, z } from "zod";
import { getDb } from "../../../db";
import { coordinators, suppliers } from "../../../db/schema";
import { getAuthenticatedUser, getKardexAccess } from "../../auth";
import { dispatchAccessRole } from "../../../lib/dispatch-server";
import { createSupabaseAdminClient } from "../../../lib/supabase-auth";
import { canEditDispatch, canPostVoucher, canUpdateDispatch, daySchema, dispatchAttachmentTypes, dispatchBucket, dispatchEnabled, dispatchRole, dispatchSchema, guideLimit, requestFields, statuses, usesTransportRuc, type Dispatch } from "../../../lib/dispatch";

class DispatchError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function authorize() {
  if (!dispatchEnabled()) throw new DispatchError("Módulo no disponible.", 404);
  const user = await getAuthenticatedUser();
  if (!user) throw new DispatchError("Inicia sesión para continuar.", 401);
  const access = await getKardexAccess(user.email, user.userId, user.authProvider);
  if (!access?.active || access.mustChangePassword || !dispatchRole(access.role)) {
    throw new DispatchError("Tu perfil no permite esta operación.", 403);
  }
  const account = createHash("sha256").update(`${user.authProvider}:${user.userId}`).digest("hex");
  return { role: await dispatchAccessRole(access), actor: access.displayName || user.displayName || user.email, account };
}

function failure(error: unknown) {
  if (error instanceof DispatchError) return Response.json({ error: error.message }, { status: error.status });
  if (error instanceof ZodError || error instanceof SyntaxError) {
    const issue = error instanceof ZodError ? error.issues[0] : null;
    return Response.json({ error: issue ? issue.message : "Los datos no son válidos." }, { status: 400 });
  }
  console.error("dispatch", (error as { code?: string; cause?: { code?: string } })?.cause?.code);
  return Response.json({ error: "No se pudo completar la operación de despachos." }, { status: 500 });
}

function json(data: unknown) {
  return Response.json(data, { headers: { "Cache-Control": "private, no-store" } });
}

const rucSchema = z.string().regex(/^\d{11}$/, "El RUC debe tener 11 dígitos.");
async function resolveCompany(ruc: string) {
  const [party] = await getDb().select({ name: suppliers.businessName }).from(suppliers)
    .where(and(eq(suppliers.documentNumber, ruc), eq(suppliers.documentType, "RUC"), eq(suppliers.active, true)));
  return party?.name ?? null;
}

const provincialOnly = sql`data->>'route' = 'Provincia' and data->>'status' = 'Despachado'`;
const rowKey = z.object({ id: z.string().uuid(), revision: z.number().int().nonnegative() });
const statusChange = rowKey.extend({ status: z.enum(statuses) });
const voucherChange = rowKey.extend({ pickupKey: z.string().trim().min(1, "Ingresa la clave de recojo.").max(100) });
const inlineLimit = 3 * 1024 * 1024;
const uploadMode = z.enum(["status", "voucher"]);
const uploadReference = z.object({ key: z.string().uuid(), name: z.string().min(1).max(240), size: z.number().int().positive().max(guideLimit) });
const uploadPrefix = (account: string, row: z.infer<typeof rowKey>, mode: z.infer<typeof uploadMode>) =>
  `${account}/${row.id}/${row.revision}/${mode}`;
type Stored = { data: Dispatch; revision: number; guideName: string | null; voucherName: string | null; pickupKey: string | null };

export async function GET(request: Request) {
  try {
    const { role } = await authorize();
    const params = new URL(request.url).searchParams;
    const db = getDb();
    if (params.has("ruc") || params.has("catalog")) {
      if (!canEditDispatch(role)) throw new DispatchError("Tu perfil no puede consultar el padrón.", 403);
      if (params.has("ruc")) {
        const name = await resolveCompany(rucSchema.parse(params.get("ruc")));
        if (!name) throw new DispatchError("RUC no encontrado en el padrón de proveedores.", 404);
        return json({ name });
      }
      return json(await db.select({ organization: coordinators.organization, name: coordinators.name })
        .from(coordinators).where(eq(coordinators.active, true)).orderBy(coordinators.name));
    }

    if (params.has("guide") || params.has("voucher") || params.has("history")) {
      const id = rowKey.shape.id.parse(params.get("guide") ?? params.get("voucher") ?? params.get("history"));
      if (role === "TRANSPORTE") {
        const [eligible] = await db.execute(sql`select id from f1_dispatch_preview.dispatches where id = ${id} and ${provincialOnly}`);
        if (!eligible) throw new DispatchError("Envío no disponible.", 404);
      }
      if (params.has("history")) {
        return json(await db.execute(sql`
          select revision, changed_at as "changedAt", actor, data, guide_name as "guideName", voucher_name as "voucherName"
          from f1_dispatch_preview.history where dispatch_id = ${id} order by revision desc
        `));
      }
      const isVoucher = params.has("voucher");
      if (isVoucher && !canPostVoucher(role)) throw new DispatchError("Tu perfil no puede acceder al voucher.", 403);
      const columns = isVoucher ? sql`voucher as file, voucher_path as path, voucher_name as name, voucher_type as mime`
        : sql`guide as file, guide_path as path, guide_name as name, guide_type as mime`;
      const [attachment] = await db.execute<{ file: Buffer | null; path: string | null; name: string; mime: string }>(sql`
        select ${columns} from f1_dispatch_preview.dispatches where id = ${id}
        ${role === "TRANSPORTE" ? sql`and ${provincialOnly}` : sql.empty()}
      `);
      if (attachment?.path) {
        const { data, error } = await createSupabaseAdminClient().storage.from(dispatchBucket).createSignedUrl(attachment.path, 60, { download: attachment.name });
        if (!data || error) throw new DispatchError("No se pudo abrir el adjunto.", 503);
        return new Response(null, { status: 302, headers: { Location: data.signedUrl, "Cache-Control": "private, no-store" } });
      }
      if (!attachment?.file) throw new DispatchError("Archivo no encontrado.", 404);
      return new Response(new Uint8Array(attachment.file), { headers: {
        "Content-Type": attachment.mime, "X-Content-Type-Options": "nosniff",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(attachment.name).replace(/['()*]/g, "_")}`,
        "Cache-Control": "private, no-store",
      } });
    }

    const from = daySchema.parse(params.get("from"));
    const to = daySchema.parse(params.get("to"));
    const span = Date.parse(to) - Date.parse(from);
    if (span < 0 || span > 6 * 86400000) throw new DispatchError("Selecciona un día o una semana.", 400);
    const result = await db.execute<Stored>(sql`
      select data, revision, guide_name as "guideName", voucher_name as "voucherName",
        ${canUpdateDispatch(role) ? sql`pickup_key` : sql`null`} as "pickupKey"
      from f1_dispatch_preview.dispatches where day between ${from} and ${to}
      ${role === "TRANSPORTE" ? sql`and ${provincialOnly}` : sql.empty()}
      order by day, data->>'time', id
    `);
    return json(result.map(({ data, revision, guideName, voucherName, pickupKey }) => ({ ...data, revision, guideName, voucherName, pickupKey })));
  } catch (error) { return failure(error); }
}

async function inspectAttachment(value: Blob, filename: string) {
  if (!value.size || value.size > guideLimit) throw new DispatchError("Adjunta un archivo válido de hasta 25 MB.", 413);
  const bytes = Buffer.from(await value.slice(0, 12).arrayBuffer());
  const signature = bytes.subarray(0, 12).toString("hex");
  const brand = bytes.subarray(4, 8).toString("ascii") === "ftyp" ? bytes.subarray(8, 12).toString("ascii") : "";
  const mime = signature.startsWith("255044462d") ? "application/pdf"
    : signature.startsWith("ffd8ff") ? "image/jpeg"
    : signature.startsWith("89504e470d0a1a0a") ? "image/png"
    : signature.startsWith("52494646") && signature.endsWith("57454250") ? "image/webp"
    : ["heic", "heix", "hevc", "hevx"].includes(brand) ? "image/heic"
    : ["mif1", "msf1", "heif"].includes(brand) ? "image/heif" : "";
  if (!mime) throw new DispatchError("Selecciona una foto JPG, PNG, WEBP, HEIC o HEIF, o un archivo PDF.", 400);
  const name = Array.from(filename).filter(char => char >= " " && char !== String.fromCharCode(127))
    .slice(0, 180).join("").trim() || "Adjunto";
  return { name, mime };
}

export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== new URL(request.url).origin) throw new DispatchError("Origen no permitido.", 403);
    const { actor, role, account } = await authorize();
    const db = getDb();
    const params = new URL(request.url).searchParams;
    if (params.has("warehouse")) {
      if (role !== "ADMINISTRADOR") throw new DispatchError("Solo un administrador puede gestionar estos accesos.", 403);
      const { username, enabled, permission } = z.object({
        username: z.string().trim().toLowerCase().min(1).max(100), enabled: z.boolean(), permission: z.enum(["ALMACEN", "TRANSPORTE"]).default("ALMACEN"),
      }).parse(await request.json());
      const [account] = await db.execute<{ id: number }>(sql`
        select id from public.app_users where username = ${username} and
          (${!enabled} or (active and role = 'SOLO_LECTURA'))
      `);
      if (!account) throw new DispatchError("Indica una cuenta activa con rol Solo lectura.", 404);
      if (enabled) {
        await db.execute(sql`insert into f1_dispatch_preview.warehouse_users (user_id, role) values (${account.id}, ${permission})
          on conflict (user_id) do update set role = excluded.role`);
      } else {
        await db.execute(sql`delete from f1_dispatch_preview.warehouse_users where user_id = ${account.id} and role = ${permission}`);
      }
      return json({ enabled });
    }

    if (params.has("upload")) {
      const ticket = rowKey.extend({ mode: uploadMode, mime: z.enum(dispatchAttachmentTypes), size: uploadReference.shape.size }).parse(await request.json());
      if (!(ticket.mode === "status" ? canUpdateDispatch(role) : canPostVoucher(role))) throw new DispatchError("Tu perfil no permite adjuntar este archivo.", 403);
      const [dispatch] = await db.execute<{ revision: number; data: Dispatch }>(sql`
        select revision, data from f1_dispatch_preview.dispatches where id = ${ticket.id}
      `);
      if (!dispatch) throw new DispatchError("La solicitud no existe.", 404);
      if (dispatch.revision !== ticket.revision) throw new DispatchError("La solicitud cambió. Actualiza antes de guardar.", 409);
      if (ticket.mode === "voucher" && (dispatch.data.route !== "Provincia" || dispatch.data.status !== "Despachado")) {
        throw new DispatchError("El voucher corresponde a un despacho a provincia ya confirmado por Almacén.", 400);
      }
      const storage = createSupabaseAdminClient().storage;
      const { data: config } = await storage.getBucket(dispatchBucket);
      if (!config || config.public || config.file_size_limit !== guideLimit) {
        throw new DispatchError("El almacenamiento privado de despachos no está disponible.", 503);
      }
      const key = randomUUID();
      const { data, error } = await storage.from(dispatchBucket).createSignedUploadUrl(`${uploadPrefix(account, ticket, ticket.mode)}/${key}`, { upsert: false });
      if (!data || error) throw new DispatchError("No se pudo preparar la carga. Intenta nuevamente.", 503);
      return json({ key, signedUrl: data.signedUrl });
    }

    if (Number(request.headers.get("content-length")) > inlineLimit + 524288) throw new DispatchError("Actualiza el módulo para adjuntar archivos grandes.", 413);
    const form = await request.formData();
    const mode = z.enum(["request", "status", "voucher"]).parse(form.get("mode"));
    if (!(mode === "request" ? canEditDispatch(role) : mode === "status" ? canUpdateDispatch(role) : canPostVoucher(role))) {
      throw new DispatchError("Tu perfil no permite esta operación.", 403);
    }
    const payload = JSON.parse(String(form.get("dispatch")));
    const { id, revision } = rowKey.parse(payload);
    const status = mode === "status" ? statusChange.parse(payload).status : null;
    const newKey = mode === "voucher" ? voucherChange.parse(payload).pickupKey : null;
    if (role === "ALMACEN" && status && status !== "Despachado") {
      throw new DispatchError("Almacén solo puede confirmar un despacho realizado.", 403);
    }
    const plan = mode === "request" ? dispatchSchema.parse(payload) : null;
    if (plan && revision === 0) {
      for (const [field, label] of Object.entries(requestFields)) {
        if (!plan[field as keyof typeof requestFields]) throw new DispatchError(`Completa el campo ${label}.`, 400);
      }
    }
    let attachment: { name: string; mime: string; path: string | null; bytes: Buffer | null } | null = null;
    if (mode === "voucher" || (mode === "status" && status === "Despachado")) {
      if (form.has("uploadedAttachment")) {
        const uploaded = uploadReference.parse(JSON.parse(String(form.get("uploadedAttachment"))));
        const path = `${uploadPrefix(account, { id, revision }, mode)}/${uploaded.key}`;
        const { data, error } = await createSupabaseAdminClient().storage.from(dispatchBucket).download(path);
        if (error || !data || data.size !== uploaded.size) throw new DispatchError("La carga no pudo verificarse. Intenta nuevamente.", 400);
        const verified = await inspectAttachment(data, uploaded.name);
        if (verified.mime !== data.type && ![verified.mime, data.type].every(type => type === "image/heic" || type === "image/heif")) {
          throw new DispatchError("El tipo del archivo no coincide con su contenido.", 400);
        }
        attachment = { ...verified, path, bytes: null };
      } else {
        const file = form.get("attachment");
        if (file instanceof File && file.size) {
          if (file.size > inlineLimit) throw new DispatchError("Actualiza el módulo para adjuntar archivos grandes.", 413);
          attachment = { ...await inspectAttachment(file, file.name), path: null, bytes: Buffer.from(await file.arrayBuffer()) };
        }
      }
    }
    const transportRuc = usesTransportRuc(plan?.transportKind) ? plan?.transportRuc : undefined;
    const [matchedCompany, matchedTransport] = await Promise.all([
      plan?.ruc ? resolveCompany(plan.ruc) : null,
      transportRuc ? resolveCompany(transportRuc) : null,
    ]);
    return await db.transaction(async tx => {
      const [current] = await tx.execute<Stored>(sql`
        select data, revision, guide_name as "guideName", voucher_name as "voucherName", pickup_key as "pickupKey"
        from f1_dispatch_preview.dispatches where id = ${id} for update
      `);
      if (!current && mode !== "request") throw new DispatchError("La solicitud no existe.", 404);
      if ((current?.revision ?? 0) !== revision) throw new DispatchError("La solicitud cambió. Actualiza antes de guardar.", 409);
      if (status === "Despachado" && !attachment && (current?.data.status !== "Despachado" || !current.guideName)) {
        throw new DispatchError("Adjunta la guía de remisión para confirmar el despacho.", 400);
      }
      if (mode === "voucher" && (current.data.route !== "Provincia" || current.data.status !== "Despachado")) {
        throw new DispatchError("El voucher corresponde a un despacho a provincia ya confirmado por Almacén.", 400);
      }
      if (mode === "voucher" && !attachment && !current.voucherName) {
        throw new DispatchError("Adjunta el voucher de envío.", 400);
      }
      if (plan?.ruc) {
        if (!matchedCompany && (!current || current.data.ruc !== plan.ruc || !current.data.businessName)) {
          throw new DispatchError("RUC no encontrado en el padrón de proveedores.", 400);
        }
        plan.businessName = matchedCompany ?? current.data.businessName;
      }
      if (plan) {
        if (current?.data.ruc && !plan.ruc) throw new DispatchError("Indica el RUC de la contrata.", 400);
        plan.contractor = plan.ruc ? undefined : current?.data.contractor;
        plan.transportRuc = transportRuc;
        if (usesTransportRuc(plan.transportKind)) {
          const sameTransport = current && current.data.transportRuc === transportRuc && current.data.transportKind === plan.transportKind;
          if (!transportRuc && !sameTransport) throw new DispatchError("Indica el RUC del transportista.", 400);
          if (transportRuc && !matchedTransport && (!sameTransport || !current.data.transportCompany)) {
            throw new DispatchError("RUC del transportista no encontrado en el padrón de proveedores.", 400);
          }
          plan.transportCompany = matchedTransport ?? current?.data.transportCompany;
        } else if (plan.transportKind === "Aplicativo" && !plan.transportCompany) {
          throw new DispatchError("Indica el nombre del aplicativo.", 400);
        }
      }
      const next = revision + 1;
      const entry = plan
        ? { ...plan, quantity: current?.data.quantity, businessName: plan.ruc ? plan.businessName : undefined, status: current?.data.status ?? "Programado" }
        : { ...current.data, status: status ?? current.data.status };
      if (current?.voucherName && entry.route !== "Provincia") throw new DispatchError("Conserva el tipo Provincia mientras exista un voucher asociado.", 400);
      const guide = mode === "status" ? attachment : null;
      const voucher = mode === "voucher" ? attachment : null;
      const guideName = guide?.name ?? current?.guideName ?? null;
      const voucherName = voucher?.name ?? current?.voucherName ?? null;
      const data = JSON.stringify({ ...entry, revision: next });
      if (current) {
        await tx.execute(sql`
          update f1_dispatch_preview.dispatches set day = ${entry.day}, revision = ${next}, data = ${data}::jsonb,
          guide = case when ${!!guide} then ${guide?.bytes ?? null}::bytea else guide end,
          guide_path = case when ${!!guide} then ${guide?.path ?? null}::text else guide_path end,
          guide_name = ${guideName}, guide_type = coalesce(${guide?.mime ?? null}, guide_type),
          voucher = case when ${!!voucher} then ${voucher?.bytes ?? null}::bytea else voucher end,
          voucher_path = case when ${!!voucher} then ${voucher?.path ?? null}::text else voucher_path end, voucher_name = ${voucherName},
          voucher_type = coalesce(${voucher?.mime ?? null}, voucher_type), pickup_key = coalesce(${newKey}, pickup_key) where id = ${id}
        `);
      } else {
        const inserted = await tx.execute(sql`
          insert into f1_dispatch_preview.dispatches (id, day, revision, data)
          values (${id}, ${entry.day}, ${next}, ${data}::jsonb) on conflict (id) do nothing returning id
        `);
        if (!inserted.length) throw new DispatchError("La solicitud ya se guardó. Actualiza antes de continuar.", 409);
      }
      await tx.execute(sql`
        insert into f1_dispatch_preview.history (dispatch_id, revision, actor, data, guide_name, voucher_name)
        values (${id}, ${next}, ${actor}, ${data}::jsonb, ${guideName}, ${voucherName})
      `);
      return json({ ...entry, revision: next, guideName, voucherName });
    });
  } catch (error) { return failure(error); }
}

