// Zapis wierszy reklam i zamówień – wspólny dla importu CSV i synchronizacji przez API.
import { q } from "./db";
import type { AdRow, EmailRow } from "./importing";
import type { LeadRow } from "./sync/jotform";
import type { RegistrantRow } from "./sync/webinarjam";

export interface OrderIn {
  order_ref: string;
  ts: string;
  customer: string; // skrót e-maila (16 znaków hex)
  gross: number;
  products: { name: string; price: number | null }[];
  coupon?: string;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_term?: string;
  utm_content?: string;
}

const AD_COLS = [
  "period_start", "period_end", "campaign", "adset", "ad", "spend", "impressions", "reach", "clicks", "video_3s", "thruplay",
  "landing_views", "registrations", "add_to_cart", "checkouts", "purchases", "purchase_value", "title", "body", "ad_id",
] as const;
const AD_KEY = ["period_start", "period_end", "campaign", "adset", "ad"];
const TEXT = new Set([...AD_KEY, "title", "body", "ad_id"]);

/** Nadpisuje wiersze o tym samym kluczu (okres + kampania + zestaw + reklama). */
export async function upsertAdRows(projectId: string, importId: string, rows: AdRow[]) {
  for (let i = 0; i < rows.length; i += 500) {
    // Ten sam klucz dwa razy w jednej paczce = ostatni wiersz wygrywa (Postgres nie pozwala nadpisać wiersza dwukrotnie).
    const unique = new Map<string, AdRow>();
    for (const r of rows.slice(i, i + 500)) unique.set(AD_KEY.map((k) => r[k as keyof AdRow]).join("\u0001"), r);
    const values: unknown[] = [];
    const tuples = [...unique.values()].map((r, j) => {
      const base = j * (AD_COLS.length + 2);
      values.push(projectId, importId, ...AD_COLS.map((c) => (TEXT.has(c) ? String(r[c] ?? "") : Number(r[c]) || 0)));
      return `(${Array.from({ length: AD_COLS.length + 2 }, (_, k) => `$${base + k + 1}`).join(",")})`;
    });
    await q(
      `INSERT INTO ad_rows (project_id, import_id, ${AD_COLS.join(", ")}) VALUES ${tuples.join(",")}
       ON CONFLICT (project_id, period_start, period_end, campaign, adset, ad) DO UPDATE SET
       ${AD_COLS.filter((c) => !AD_KEY.includes(c)).map((c) => (c === "ad_id" ? "ad_id = COALESCE(NULLIF(EXCLUDED.ad_id, ''), ad_rows.ad_id)" : `${c} = EXCLUDED.${c}`)).join(", ")},
       import_id = EXCLUDED.import_id`,
      values,
    );
  }
}

/** Nadpisuje zamówienia o tym samym numerze w tym samym sklepie (source). */
export async function upsertOrders(projectId: string, importId: string, source: string, rows: OrderIn[]) {
  for (let i = 0; i < rows.length; i += 500) {
    const unique = new Map<string, OrderIn>();
    for (const r of rows.slice(i, i + 500)) unique.set(String(r.order_ref), r);
    const values: unknown[] = [];
    const tuples = [...unique.values()].map((r, j) => {
      const base = j * 14;
      values.push(
        projectId, importId, source.slice(0, 100), String(r.order_ref).slice(0, 100), r.ts, String(r.customer ?? "").slice(0, 64),
        Number(r.gross) || 0, JSON.stringify(r.products ?? []), String(r.coupon ?? "").slice(0, 200),
        String(r.utm_source ?? "").slice(0, 200), String(r.utm_medium ?? "").slice(0, 200), String(r.utm_campaign ?? "").slice(0, 200),
        String(r.utm_term ?? "").slice(0, 200), String(r.utm_content ?? "").slice(0, 200),
      );
      return `(${Array.from({ length: 14 }, (_, k) => `$${base + k + 1}${k === 7 ? "::jsonb" : ""}`).join(",")})`;
    });
    // Puste UTM w nowym wierszu nie kasują wcześniej zapisanego źródła (np. import CSV bez kolumn UTM).
    await q(
      `INSERT INTO orders (project_id, import_id, source, order_ref, ts, customer, gross, products, coupon, utm_source, utm_medium, utm_campaign, utm_term, utm_content) VALUES ${tuples.join(",")}
       ON CONFLICT (project_id, source, order_ref) DO UPDATE SET ts = EXCLUDED.ts, customer = EXCLUDED.customer,
       gross = EXCLUDED.gross, products = EXCLUDED.products, coupon = EXCLUDED.coupon, import_id = EXCLUDED.import_id,
       utm_source = COALESCE(NULLIF(EXCLUDED.utm_source, ''), orders.utm_source),
       utm_medium = COALESCE(NULLIF(EXCLUDED.utm_medium, ''), orders.utm_medium),
       utm_campaign = COALESCE(NULLIF(EXCLUDED.utm_campaign, ''), orders.utm_campaign),
       utm_term = COALESCE(NULLIF(EXCLUDED.utm_term, ''), orders.utm_term),
       utm_content = COALESCE(NULLIF(EXCLUDED.utm_content, ''), orders.utm_content)`,
      values,
    );
  }
}

/** Nadpisuje kampanie o tej samej dacie i nazwie. */
export async function upsertEmails(projectId: string, importId: string, rows: EmailRow[]) {
  for (let i = 0; i < rows.length; i += 500) {
    const unique = new Map<string, EmailRow>();
    for (const r of rows.slice(i, i + 500)) unique.set(`${r.sent_at}\u0001${r.name}`, r);
    const values: unknown[] = [];
    const tuples = [...unique.values()].map((r, j) => {
      const base = j * 8;
      values.push(projectId, importId, r.sent_at, String(r.name ?? "").slice(0, 300), Number(r.sent) || 0, Number(r.opens) || 0, Number(r.clicks) || 0, Number(r.unsubscribes) || 0);
      return `(${Array.from({ length: 8 }, (_, k) => `$${base + k + 1}`).join(",")})`;
    });
    await q(
      `INSERT INTO email_campaigns (project_id, import_id, sent_at, name, sent, opens, clicks, unsubscribes) VALUES ${tuples.join(",")}
       ON CONFLICT (project_id, sent_at, name) DO UPDATE SET sent = EXCLUDED.sent, opens = EXCLUDED.opens, clicks = EXCLUDED.clicks,
       unsubscribes = EXCLUDED.unsubscribes, import_id = EXCLUDED.import_id`,
      values,
    );
  }
}

const WR_COLS = [
  "registrant_id", "webinar_id", "webinar_name", "schedule_id", "event_at", "signup_at", "customer", "attended_live", "time_live_s",
  "attended_replay", "time_replay_s", "purchased_live", "revenue_live", "purchased_replay", "revenue_replay",
  "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content",
] as const;

/** Zapisani na webinar (WebinarJam/EverWebinar) – nadpisuje po (projekt, produkt, id zapisu), bo obecność i zakupy zmieniają się po webinarze. */
export async function upsertRegistrants(projectId: string, integrationId: string, product: string, rows: RegistrantRow[]) {
  for (let i = 0; i < rows.length; i += 300) {
    const unique = new Map<string, RegistrantRow>();
    for (const r of rows.slice(i, i + 300)) unique.set(r.registrant_id, r);
    const values: unknown[] = [];
    const n = WR_COLS.length + 3;
    const tuples = [...unique.values()].map((r, j) => {
      values.push(projectId, integrationId, product, ...WR_COLS.map((c) => r[c]));
      return `(${Array.from({ length: n }, (_, k) => `$${j * n + k + 1}`).join(",")})`;
    });
    await q(
      `INSERT INTO webinar_registrants (project_id, integration_id, product, ${WR_COLS.join(", ")}) VALUES ${tuples.join(",")}
       ON CONFLICT (project_id, product, registrant_id) DO UPDATE SET
       ${WR_COLS.filter((c) => c !== "registrant_id").map((c) => `${c} = EXCLUDED.${c}`).join(", ")}, integration_id = EXCLUDED.integration_id, updated_at = now()`,
      values,
    );
  }
}

const LEAD_COLS = ["submission_id", "form_id", "form_name", "ts", "customer", "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"] as const;

/** Zgłoszenia z Jotform – nadpisuje po (projekt, id zgłoszenia). */
export async function upsertLeads(projectId: string, integrationId: string, rows: LeadRow[]) {
  for (let i = 0; i < rows.length; i += 500) {
    const unique = new Map(rows.slice(i, i + 500).map((r) => [r.submission_id, r]));
    const values: unknown[] = [];
    const n = LEAD_COLS.length + 2;
    const tuples = [...unique.values()].map((r, j) => {
      values.push(projectId, integrationId, ...LEAD_COLS.map((c) => r[c]));
      return `(${Array.from({ length: n }, (_, k) => `$${j * n + k + 1}`).join(",")})`;
    });
    await q(
      `INSERT INTO jotform_leads (project_id, integration_id, ${LEAD_COLS.join(", ")}) VALUES ${tuples.join(",")}
       ON CONFLICT (project_id, submission_id) DO UPDATE SET
       ${LEAD_COLS.filter((c) => c !== "submission_id").map((c) => `${c} = EXCLUDED.${c}`).join(", ")}, integration_id = EXCLUDED.integration_id, updated_at = now()`,
      values,
    );
  }
}
