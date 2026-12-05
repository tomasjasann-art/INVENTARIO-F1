import { randomUUID } from "node:crypto";
import { dispatchAttachmentTypes, dispatchBucket, guideLimit } from "../lib/dispatch.ts";
import { createSupabaseAdminClient } from "../lib/supabase-auth.ts";

export async function prepareDispatchStorage() {
  const { storage } = createSupabaseAdminClient();
  let { data: config } = await storage.getBucket(dispatchBucket());
  const created = !config;
  if (created) {
    await storage.createBucket(dispatchBucket(), {
      public: false,
      allowedMimeTypes: [...dispatchAttachmentTypes],
      fileSizeLimit: guideLimit,
    });
    ({ data: config } = await storage.getBucket(dispatchBucket()));
  }
  if (!config || config.public || config.file_size_limit !== guideLimit) {
    throw new Error("No se pudo verificar el almacenamiento privado de 25 MB de Despachos.");
  }
  if (!created) return;

  const bucket = storage.from(dispatchBucket());
  const path = `verification/${randomUUID()}`;
  const pdf = Buffer.alloc(guideLimit, 0x20);
  pdf.write("%PDF-1.4\n");
  try {
    const upload = await bucket.createSignedUploadUrl(path, { upsert: false });
    if (!upload.data) throw new Error("No se pudo firmar la carga de prueba.");
    const sent = await fetch(upload.data.signedUrl, {
      method: "PUT", headers: { "Content-Type": "application/pdf", "x-upsert": "false" }, body: pdf,
    });
    await sent.body?.cancel();
    if (!sent.ok) throw new Error(`Falló la carga de prueba de 25 MB (${sent.status}).`);
    const download = await bucket.createSignedUrl(path, 60);
    if (!download.data) throw new Error("No se pudo firmar la descarga de prueba.");
    const received = await fetch(download.data.signedUrl);
    const downloaded = received.ok && (await received.arrayBuffer()).byteLength === guideLimit;
    if (!downloaded) throw new Error("La descarga de prueba no devolvió los 25 MB completos.");
    console.log("Despachos: carga y descarga firmadas de 25 MB verificadas.");
  } finally {
    const removed = await bucket.remove([path]);
    if (removed.error) throw new Error("No se pudo retirar el archivo temporal de verificación.");
  }
}
