// Jotform API → zgłoszenia z formularzy (leady na Akademię i inne oferty high ticket).
// GET {baza}/form/{id}/submissions?limit=1000&offset=…, klucz w nagłówku APIKEY; odpowiedź { responseCode, message, content }.
// Bez filtra dat w zapytaniu: na forum Jotform zgłaszano, że filtr created_at bywa ignorowany – pobieramy wszystko.
// Nie zapisujemy imienia, e-maila, telefonu ani odpowiedzi – tylko skrót e-maila (do połączenia z webinarem i zakupami) i UTM.
import { hashEmailSync } from "./woo.ts";

export type JfRegion = "us" | "eu";
export const JF_PAGE = 1000;
const HOSTS: Record<JfRegion, string> = { us: "https://api.jotform.com", eu: "https://eu-api.jotform.com" };
// JOTFORM_API_BASE – tylko do testów z atrapą API (poza produkcją albo z SYNC_ALLOW_LOCAL=1).
const base = (region: JfRegion) =>
  (process.env.NODE_ENV !== "production" || process.env.SYNC_ALLOW_LOCAL === "1") && process.env.JOTFORM_API_BASE
    ? process.env.JOTFORM_API_BASE
    : HOSTS[region];

type Fetch = typeof fetch;

export interface JfForm { id: string; title: string; status: string }

export interface JfAnswer { name?: string; text?: string; type?: string; answer?: unknown }
export interface JfSubmission { id?: unknown; form_id?: unknown; created_at?: unknown; status?: unknown; answers?: Record<string, JfAnswer> | null }

export interface LeadRow {
  submission_id: string;
  form_id: string;
  form_name: string;
  ts: string;
  customer: string;
  utm_source: string;
  utm_medium: string;
  utm_campaign: string;
  utm_term: string;
  utm_content: string;
}

async function call<T>(region: JfRegion, path: string, apiKey: string, doFetch: Fetch): Promise<T> {
  let res: Response;
  try {
    res = await doFetch(`${base(region)}${path}`, { headers: { APIKEY: apiKey, accept: "application/json" }, signal: AbortSignal.timeout(25_000) });
  } catch (e) {
    throw new Error(`Jotform: brak połączenia z API (${e instanceof Error ? e.message : String(e)}).`);
  }
  let data: { responseCode?: number; message?: string; content?: unknown };
  try {
    data = JSON.parse(await res.text());
  } catch {
    throw new Error(`Jotform: odpowiedź nie jest JSON (HTTP ${res.status}).`);
  }
  if (!res.ok || Number(data.responseCode) !== 200) {
    throw new Error(`Jotform: ${data.message || `HTTP ${res.status}`}. Sprawdź klucz API i region konta (USA / UE).`);
  }
  return data.content as T;
}

const str = (v: unknown) => (v == null ? "" : String(v)).trim().slice(0, 200);
const toForm = (f: Record<string, unknown>): JfForm => ({ id: str(f.id), title: str(f.title), status: str(f.status).toUpperCase() });

export async function listForms(region: JfRegion, apiKey: string, doFetch: Fetch = fetch): Promise<JfForm[]> {
  const r = await call<Record<string, unknown>[]>(region, "/user/forms?limit=1000", apiKey, doFetch);
  return (Array.isArray(r) ? r : []).map(toForm).filter((f) => f.id && f.status !== "DELETED");
}

export async function getForm(region: JfRegion, apiKey: string, id: string, doFetch: Fetch = fetch): Promise<JfForm> {
  return toForm(await call<Record<string, unknown>>(region, `/form/${encodeURIComponent(id)}`, apiKey, doFetch));
}

export async function fetchSubmissions(
  opts: { region: JfRegion; apiKey: string; formId: string; offset: number },
  doFetch: Fetch = fetch,
): Promise<JfSubmission[]> {
  const r = await call<JfSubmission[]>(opts.region, `/form/${encodeURIComponent(opts.formId)}/submissions?limit=${JF_PAGE}&offset=${opts.offset}&orderby=created_at`, opts.apiKey, doFetch);
  return Array.isArray(r) ? r : [];
}

const NY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
});
/**
 * „2026-12-28 12:20:08” → ISO. API nie podaje strefy; wg większości odpowiedzi wsparcia Jotform to czas serwera (Nowy Jork).
 * Gdyby konto zwracało inną strefę, data przesunie się o kilka godzin – przypisanie do reklam to wytrzymuje.
 */
export function parseJfDate(v: unknown): string | null {
  const m = typeof v === "string" ? v.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/) : null;
  if (!m) return null;
  const wall = Date.parse(`${m[1]}T${m[2]}Z`);
  if (Number.isNaN(wall)) return null;
  const offsetAt = (t: number) => {
    const p = Object.fromEntries(NY.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`) - t;
  };
  const first = wall - offsetAt(wall);
  return new Date(wall - offsetAt(first)).toISOString();
}

const letters = (v: unknown) => String(v ?? "").toLowerCase().replace(/[^a-z]/g, "");
/** Pole UTM po nazwie („utm_source”, „utmSource”, „q16_utm_source”) albo po etykiecie. */
function utmField(answers: JfAnswer[], key: string): JfAnswer | undefined {
  const k = letters(key);
  return answers.find((a) => letters(a.name).endsWith(k)) ?? answers.find((a) => letters(a.text) === k);
}

/** Czy formularz ma w ogóle pole utm_content (Jotform zwraca też pola bez odpowiedzi). */
export const hasUtmFields = (s: JfSubmission) => !!utmField(Object.values(s.answers ?? {}), "utm_content");

export const isDeleted = (s: JfSubmission) => str(s.status).toUpperCase() === "DELETED";

export function submissionToRow(s: JfSubmission, form: { id: string; title: string }): LeadRow | null {
  const id = str(s.id);
  const ts = parseJfDate(s.created_at);
  if (!id || !ts || isDeleted(s)) return null;
  const answers = Object.values(s.answers ?? {});
  const email = answers.find((a) => a.type === "control_email" && typeof a.answer === "string" && a.answer.includes("@"))?.answer;
  const utm = (k: string) => {
    const v = utmField(answers, k)?.answer;
    return typeof v === "string" || typeof v === "number" ? str(v) : "";
  };
  return {
    submission_id: id,
    form_id: form.id,
    form_name: form.title,
    ts,
    customer: typeof email === "string" ? hashEmailSync(email) : "",
    utm_source: utm("utm_source"),
    utm_medium: utm("utm_medium"),
    utm_campaign: utm("utm_campaign"),
    utm_term: utm("utm_term"),
    utm_content: utm("utm_content"),
  };
}
