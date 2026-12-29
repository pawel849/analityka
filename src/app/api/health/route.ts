import { isAdmin } from "@/lib/auth";
import { bufferEnabled, bufferLength } from "@/lib/buffer";
import { databaseEnvName, q } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Diagnostyka wdrożenia (po zalogowaniu): zmienne środowiskowe i połączenie z bazą. Nie zwraca wartości sekretów. */
export async function GET() {
  if (!(await isAdmin())) return Response.json({ error: "Zaloguj się, aby zobaczyć diagnostykę" }, { status: 401 });
  const dbVar = databaseEnvName();
  const related = Object.keys(process.env).filter((k) => /(^|_)(DATABASE|POSTGRES|NEON)|^PG[A-Z]/.test(k)).sort();
  let database: { ok: boolean; error?: string; tables?: number; sizeMB?: number; largestTablesMB?: Record<string, number> } = { ok: false };
  try {
    const rows = await q<{ n: string }>(
      "SELECT count(*) AS n FROM information_schema.tables WHERE table_schema = 'public'",
    );
    const [size] = await q<{ b: string }>("SELECT pg_database_size(current_database()) AS b");
    const top = await q<{ name: string; b: string }>(
      "SELECT relname AS name, pg_total_relation_size(oid) AS b FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace ORDER BY 2 DESC LIMIT 5",
    );
    const mb = (v: unknown) => Math.round(Number(v ?? 0) / 104_857.6) / 10;
    database = { ok: true, tables: Number(rows[0]?.n ?? 0), sizeMB: mb(size?.b), largestTablesMB: Object.fromEntries(top.map((t) => [t.name, mb(t.b)])) };
  } catch (e) {
    database = { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  let buffer: { enabled: boolean; waiting?: number | null; error?: string } = { enabled: bufferEnabled() };
  try {
    if (buffer.enabled) buffer.waiting = await bufferLength();
  } catch (e) {
    buffer = { enabled: true, error: e instanceof Error ? e.message : String(e) };
  }
  return Response.json({
    env: {
      APP_PASSWORD: !!process.env.APP_PASSWORD,
      AUTH_SECRET: !!process.env.AUTH_SECRET,
      databaseVariableUsed: dbVar,
      databaseRelatedVariables: related,
    },
    database,
    buffer,
    deployment: {
      environment: process.env.VERCEL_ENV ?? null,
      branch: process.env.VERCEL_GIT_COMMIT_REF ?? null,
      commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null,
    },
  });
}
