import { spawnSync } from "node:child_process";

const executable = process.platform === "win32" ? "pnpm.cmd" : "pnpm";

function run(args) {
  const result = spawnSync(executable, args, { stdio: "inherit", env: process.env });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const fallbackDatabaseUrl = process.env.POSTGRES_URL || process.env.SUPABASE_DB_URL;
if (!process.env.DATABASE_URL && fallbackDatabaseUrl) process.env.DATABASE_URL = fallbackDatabaseUrl;

const dispatchPreview = process.env.VERCEL_ENV === "preview"
  && process.env.VERCEL_GIT_COMMIT_REF === "validacion-programacion-despachos";
if (dispatchPreview) {
  console.log("Vista previa de despachos: el esquema aislado se configura por separado.");
} else if (process.env.DATABASE_URL?.trim()) {
  console.log("DATABASE_URL detectada: aplicando migraciones PostgreSQL pendientes…");
  run(["db:migrate"]);
} else {
  console.log("DATABASE_URL no configurada: se omite la migración y se genera la pantalla de configuración.");
}

if (dispatchPreview || process.env.VERCEL_ENV === "production") {
  const { prepareDispatchStorage } = await import("./dispatch-preview-storage.mjs");
  await prepareDispatchStorage();
}

run(["exec", "next", "build"]);
