// WebinarJam / EverWebinar API → zapisani i obecni na webinarach.
// Dokumentacja (support.webinarjam.com, kolekcja „Developer API”): POST, dane jako formularz (curl --data),
// pola api_key, webinar_id, page, date_range; odpowiedź { status, registrants: { current_page, data: [...] } }.
// E-maile nie są zapisywane – tylko skrót (ten sam co przy zamówieniach), żeby połączyć zapisy z zakupami.
import { hashEmailSync } from "./woo.ts";

export type WjProduct = "webinarjam" | "everwebinar";
export const WJ_PRODUCTS: WjProduct[] = ["webinarjam", "everwebinar"];
// WEBINARJAM_API_BASE – tylko do testów z atrapą API (poza produkcją albo z SYNC_ALLOW_LOCAL=1).
const BASE =
  (process.env.NODE_ENV !== "production" || process.env.SYNC_ALLOW_LOCAL === "1") && process.env.WEBINARJAM_API_BASE
    ? process.env.WEBINARJAM_API_BASE
    : "https://api.webinarjam.com";

/** date_range z dokumentacji: 0 = cały czas, 8 = ostatnie 30 dni. */
export const WJ_ALL_TIME = 0;
export const WJ_LAST_30 = 8;

type Fetch = typeof fetch;

export interface WjWebinar {
  webinar_id: number;
  name: string;
  title?: string;
  type?: string | null;
  timezone?: string;
}

/** Wiersz zapisanego – tylko to, co potrzebne do analityki (bez imienia, telefonu, adresu IP i linków do pokoju). */
export interface RegistrantRow {
  registrant_id: string;
  webinar_id: number;
  webinar_name: string;
  schedule_id: string;
  event_at: string | null;
  signup_at: string | null;
  customer: string;
  attended_live: boolean;
  time_live_s: number;
  attended_replay: boolean;
  time_replay_s: number;
  purchased_live: boolean;
  revenue_live: number;
  purchased_replay: boolean;
  revenue_replay: number;
  utm_source: string;
  utm_medium: string;
  utm_campaign: string;
  utm_term: string;
  utm_content: string;
}

async function call<T>(product: WjProduct, path: string, params: Record<string, string | number>, doFetch: Fetch): Promise<T> {
  const body = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
  let res: Response;
  try {
    res = await doFetch(`${BASE}/${product}/${path}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body,
      signal: AbortSignal.timeout(25_000),
    });
  } catch (e) {
    throw new Error(`WebinarJam: brak połączenia z API (${e instanceof Error ? e.message : String(e)}).`);
  }
  const text = await res.text();
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`WebinarJam: odpowiedź nie jest JSON (HTTP ${res.status}).`);
  }
  if (res.status === 429) throw new Error("WebinarJam: za dużo zapytań (limit 20/s) – spróbuj za chwilę.");
  if (!res.ok || data.status !== "success") {
    const msg = typeof data.message === "string" ? data.message : typeof data.error === "string" ? data.error : `HTTP ${res.status}`;
    throw new Error(`WebinarJam: ${msg}`);
  }
  return data as T;
}

export async function listWebinars(product: WjProduct, apiKey: string, doFetch: Fetch = fetch): Promise<WjWebinar[]> {
  const r = await call<{ webinars?: WjWebinar[] }>(product, "webinars", { api_key: apiKey }, doFetch);
  return Array.isArray(r.webinars) ? r.webinars : [];
}

export async function fetchRegistrants(
  opts: { product: WjProduct; apiKey: string; webinarId: number; page: number; dateRange: number },
  doFetch: Fetch = fetch,
): Promise<Record<string, unknown>[]> {
  const r = await call<{ registrants?: { data?: Record<string, unknown>[] } }>(
    opts.product,
    "registrants",
    { api_key: opts.apiKey, webinar_id: opts.webinarId, page: opts.page, date_range: opts.dateRange },
    doFetch,
  );
  return Array.isArray(r.registrants?.data) ? r.registrants!.data! : [];
}

const MONTHS: Record<string, string> = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };

/** „Tue, 12 Aug 2025, 12:06 AM” → „2025-08-12T00:06:00” (czas strefy webinaru – API jej nie podaje przy dacie). */
export function parseWjDate(v: unknown): string | null {
  if (typeof v !== "string" || !v.trim()) return null;
  const m = v.match(/(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4}),?\s+(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
  if (m) {
    const mon = MONTHS[m[2].toLowerCase()];
    if (!mon) return null;
    let h = Number(m[4]);
    const ap = m[6]?.toUpperCase();
    if (ap === "PM" && h < 12) h += 12;
    if (ap === "AM" && h === 12) h = 0;
    return `${m[3]}-${mon}-${m[1].padStart(2, "0")}T${String(h).padStart(2, "0")}:${m[5]}:00`;
  }
  const iso = v.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/);
  return iso ? `${iso[1]}T${iso[2]}:00` : null;
}

/** „01:23:45” → sekundy. */
export function parseDuration(v: unknown): number {
  if (typeof v === "number") return Math.max(0, v);
  const m = typeof v === "string" ? v.match(/^(\d+):(\d{2}):(\d{2})$/) : null;
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0;
}

/** Dokumentacja podaje liczby, przykład – „Yes”/„No”. Przyjmujemy oba. */
export const yes = (v: unknown) => v === true || v === 1 || (typeof v === "string" && /^(yes|1|true)$/i.test(v.trim()));
const num = (v: unknown) => (typeof v === "number" ? v : Number(String(v ?? "").replace(",", ".")) || 0);
const str = (v: unknown) => (v == null ? "" : String(v)).trim().slice(0, 200);

export function registrantToRow(r: Record<string, unknown>, webinar: { webinar_id: number; name: string }): RegistrantRow | null {
  const email = str(r.email);
  const id = str(r.id) || (str(r.lead_id) && `${str(r.lead_id)}-${str(r.schedule_id ?? r.schedule)}`) || (email && `${hashEmailSync(email)}-${str(r.schedule_id ?? r.schedule)}`);
  if (!id) return null;
  return {
    registrant_id: id,
    webinar_id: webinar.webinar_id,
    webinar_name: str(r.webinar) || webinar.name,
    schedule_id: str(r.schedule_id),
    event_at: parseWjDate(r.event) ?? parseWjDate(r.schedule),
    signup_at: parseWjDate(r.signup_date),
    customer: email ? hashEmailSync(email) : "",
    attended_live: yes(r.attended_live),
    time_live_s: parseDuration(r.time_live),
    attended_replay: yes(r.attended_replay),
    time_replay_s: parseDuration(r.time_replay),
    purchased_live: yes(r.purchased_live),
    revenue_live: num(r.revenue_live),
    purchased_replay: yes(r.purchased_replay),
    revenue_replay: num(r.revenue_replay),
    utm_source: str(r.utm_source),
    utm_medium: str(r.utm_medium),
    utm_campaign: str(r.utm_campaign),
    utm_term: str(r.utm_term),
    utm_content: str(r.utm_content),
  };
}
