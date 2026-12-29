// Bufor zdarzeń ze skryptu śledzącego (Redis z REST API, np. Upstash z Vercel Marketplace).
// Po co: baza Neon zasypia po 5 min bez zapytań i liczy czas pracy. Zapis każdej wizyty osobno nie daje jej zasnąć.
// Zdarzenia czekają w Redisie i trafiają do bazy paczką: najwyżej raz na godzinę z ruchu na stronach albo od razu, gdy ktoś otwiera dane w aplikacji.
// Gdy baza nie działa (np. wyczerpany limit), zdarzenia zostają w buforze i zapiszą się później.
// Bez zmiennych Redis – jak dawniej, zapis prosto do bazy. Treść w buforze jest zaszyfrowana (bywają w niej e-maile).
// Gwarancja „co najmniej raz”: przerwanie dokładnie między zapisem a wyczyszczeniem bufora może zdublować ostatnią paczkę.
import { insertEvents, projectIdForKey, rememberIdentity, type CleanEvent } from "./collect";
import { q } from "./db";
import { seal, unseal } from "./secret-box";

export interface BufferItem { k: string; ts: string; ev: CleanEvent[] }

const FLUSH_EVERY_S = 3600;
const LOCK_S = 60;
const BUDGET_MS = 15_000;
const MAX_EVENTS = 500; // jeden INSERT w insertEvents
// Podgląd (preview) i produkcja mogą mieć wspólny Redis, ale inne bazy i AUTH_SECRET – osobne klucze.
const key = (name: string) => `anl:${process.env.VERCEL_ENV ?? "local"}:${name}`;

const conn = () => {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url: url.replace(/\/+$/, ""), token } : null;
};
export const bufferEnabled = () => conn() !== null;

async function redis(...cmds: (string | number)[][]): Promise<unknown[]> {
  const c = conn()!;
  const res = await fetch(`${c.url}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${c.token}`, "content-type": "application/json" },
    body: JSON.stringify(cmds),
    cache: "no-store",
    signal: AbortSignal.timeout(5_000),
  });
  if (!res.ok) throw new Error(`Redis: HTTP ${res.status}`);
  return ((await res.json()) as { result?: unknown; error?: string }[]).map((r) => {
    if (r.error) throw new Error(`Redis: ${r.error}`);
    return r.result;
  });
}

/** Dopisuje do bufora. Zwraca true, gdy minęła godzina od ostatniego zapisu do bazy i pora na kolejny. */
export async function bufferEvents(item: BufferItem): Promise<boolean> {
  await redis(["RPUSH", key("events"), seal(JSON.stringify(item))]);
  // osobno: błąd tutaj nie może spowodować drugiego zapisu tych samych zdarzeń
  return redis(["SET", key("due"), 1, "NX", "EX", FLUSH_EVERY_S]).then(([r]) => r === "OK", () => false);
}

export async function bufferLength(): Promise<number | null> {
  return bufferEnabled() ? Number((await redis(["LLEN", key("events")]))[0]) : null;
}

/** Zapis jednej partii do bazy. Rzuca wyjątek tylko wtedy, gdy baza nie działa; pojedyncze wadliwe zdarzenia są pomijane. */
export async function storeItems(items: BufferItem[]) {
  const groups = new Map<string, BufferItem[]>();
  for (const it of items) {
    const pid = await projectIdForKey(it.k);
    if (pid) groups.set(pid, [...(groups.get(pid) ?? []), it]);
  }
  const store = async (pid: string, list: BufferItem[]) => {
    const events = list.flatMap((it) => it.ev.map((e) => ({ ...e, ts: new Date(it.ts) })));
    for (const e of events) if (e.type === "identify" && e.email) await rememberIdentity(pid, e.email, e.visitor_id);
    await insertEvents(pid, events);
  };
  for (const [pid, list] of groups) {
    try {
      await store(pid, list);
    } catch (e) {
      await q("SELECT 1"); // baza nie działa → wyjątek, bufor zostaje nietknięty
      if (list.length === 1) {
        console.error("buffer: pominięto wadliwy wpis", e);
        continue;
      }
      for (const it of list)
        try {
          await store(pid, [it]);
        } catch (e2) {
          await q("SELECT 1");
          console.error("buffer: pominięto wadliwy wpis", e2);
        }
    }
  }
}

/** Przenosi bufor do bazy. Nigdy nie rzuca wyjątku – strona ma działać także bez bufora. */
export async function flushBuffer(): Promise<void> {
  if (!bufferEnabled()) return;
  const t0 = Date.now();
  let locked = false;
  try {
    if (!(await bufferLength())) return;
    locked = (await redis(["SET", key("lock"), 1, "NX", "EX", LOCK_S]))[0] === "OK";
    if (!locked) return;
    while (Date.now() - t0 < BUDGET_MS) {
      const raw = (await redis(["LRANGE", key("events"), 0, 99]))[0] as string[];
      if (!raw.length) break;
      const items: BufferItem[] = [];
      let taken = 0;
      let events = 0;
      for (const r of raw) {
        let it: BufferItem | null = null;
        try {
          it = JSON.parse(unseal(r)) as BufferItem;
        } catch (e) {
          console.error("buffer: nieczytelny wpis (zmieniony AUTH_SECRET?)", e);
        }
        if (it && items.length && events + it.ev.length > MAX_EVENTS) break;
        taken++;
        if (it) {
          items.push(it);
          events += it.ev.length;
        }
      }
      await storeItems(items);
      await redis(["LTRIM", key("events"), taken, -1]);
    }
  } catch (e) {
    console.error("buffer: zapis do bazy nieudany, zdarzenia zostają w buforze", e);
  } finally {
    if (locked) await redis(["DEL", key("lock")]).catch(() => {});
  }
}
