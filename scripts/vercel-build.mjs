import { spawnSync } from "node:child_process";

const executable = process.platform === "win32" ? "pnpm.cmd" : "pnpm";

function run(args) {
  const result = spawnSync(executable, args, { stdio: "inherit", env: process.env });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

if (process.env.VERCEL_ENV === "production") {
  throw new Error("Esta rama solo se puede compilar para validación.");
}

for (const name of Object.keys(process.env)) {
  if (/DATABASE_URL|POSTGRES|SUPABASE|CLERK/.test(name)) delete process.env[name];
}

run(["exec", "tsc", "--noEmit"]);
run(["lint"]);
run(["exec", "next", "build"]);
