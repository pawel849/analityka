// Reklama → leady z formularzy Jotform (Akademia Medialna i inne high tickety) → późniejsze zakupy.
import { one, q } from "./db";
import { AD_SOURCES, TEST_MAX, adKey } from "./ad-attribution";
import { adNameResolver } from "./ad-revenue";
import { LEAD_WINDOW_DAYS, attributeLeads, uniqueLeads, type LeadVia, type Touch } from "./lead-attribution";
import { hashEmailSync } from "./sync/woo";

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v ?? ""));
const n = (v: unknown) => Number(v ?? 0) || 0;
const round = (v: number) => Math.round(v * 100) / 100;

export interface LeadAdRow {
  ad: string;
  spend: number;
  leads: number;
  /** wydatki reklamy ÷ leady; null = reklamy nie ma w wydatkach Meta w tym okresie */
  cpl: number | null;
  via: Record<LeadVia, number>;
  forms: { name: string; n: number }[];
  /** osoby, które po zgłoszeniu złożyły zamówienie w sklepie */
  buyers: number;
  revenue: number;
}
export interface LeadItem {
  id: string;
  form_id: string;
  form: string;
  ts: string;
  ad: string | null;
  via: LeadVia | null;
  source: string;
  bought: string[];
  revenue: number;
}

/** Wejścia na stronę z reklamy dla osób rozpoznanych po e-mailu przez skrypt śledzący. */
async function visitTouches(projectId: string, customers: Set<string>): Promise<Touch[]> {
  const ids = await q<{ email: string; visitor_id: string }>("SELECT email, visitor_id FROM identities WHERE project_id = $1", [projectId]);
  const byVisitor = new Map<string, string>();
  for (const i of ids) {
    const h = hashEmailSync(i.email);
    if (customers.has(h)) byVisitor.set(i.visitor_id, h);
  }
  if (!byVisitor.size) return [];
  const ev = await q<{ visitor_id: string; ts: unknown; utm_source: string; utm_content: string }>(
    `SELECT visitor_id, ts, utm_source, utm_content FROM events
     WHERE project_id = $1 AND NOT is_test AND visitor_id = ANY($2) AND utm_content <> '' AND lower(utm_source) = ANY($3)`,
    [projectId, [...byVisitor.keys()], AD_SOURCES],
  );
  return ev.map((e) => ({ customer: byVisitor.get(e.visitor_id)!, ts: iso(e.ts), utm_source: e.utm_source, utm_content: e.utm_content, via: "visit" }));
}

export async function leadSources(projectId: string, from: string, to: string, formId?: string) {
  const [connected, forms, raw, ads, resolve] = await Promise.all([
    one("SELECT id FROM integrations WHERE project_id = $1 AND provider = 'jotform' LIMIT 1", [projectId]),
    q<{ form_id: string; name: string }>("SELECT form_id, max(form_name) AS name FROM jotform_leads WHERE project_id = $1 GROUP BY form_id ORDER BY max(ts) DESC", [projectId]),
    // do końca okresu, bez dolnej granicy: powtórne zgłoszenie osoby z wcześniejszego okresu to nie nowy lead
    q<{ id: string; form_id: string; form_name: string; ts: unknown; customer: string; utm_source: string; utm_content: string }>(
      `SELECT submission_id AS id, form_id, form_name, ts, customer, utm_source, utm_content FROM jotform_leads
       WHERE project_id = $1 AND ts::date <= $2::date AND ($3 = '' OR form_id = $3)`,
      [projectId, to, formId ?? ""],
    ),
    q<{ ad: string; spend: string }>(
      "SELECT ad, sum(spend) AS spend FROM ad_rows WHERE project_id = $1 AND period_start >= $2::date AND period_start <= $3::date AND ad <> '' GROUP BY ad",
      [projectId, from, to],
    ),
    adNameResolver(projectId),
  ]);
  const leads = uniqueLeads(raw.map((l) => ({ ...l, ts: iso(l.ts), utm_content: resolve(l.utm_content) }))).filter((l) => l.ts.slice(0, 10) >= from);
  const customers = new Set(leads.map((l) => l.customer).filter(Boolean));
  const list = [...customers];

  const [regs, orders, visits] = customers.size
    ? await Promise.all([
        q<{ customer: string; ts: unknown; utm_source: string; utm_content: string }>(
          `SELECT customer, coalesce(signup_at, event_at) AS ts, utm_source, utm_content FROM webinar_registrants
           WHERE project_id = $1 AND customer = ANY($2) AND coalesce(signup_at, event_at) IS NOT NULL`,
          [projectId, list],
        ),
        q<{ customer: string; ts: unknown; gross: string; products: unknown; utm_source: string; utm_content: string }>(
          "SELECT customer, ts, gross, products, utm_source, utm_content FROM orders WHERE project_id = $1 AND customer = ANY($2) AND gross >= $3",
          [projectId, list, TEST_MAX],
        ),
        visitTouches(projectId, customers),
      ])
    : [[], [], []];
  const touches: Touch[] = [
    ...regs.map((r) => ({ ...r, ts: iso(r.ts), via: "webinar" as const })),
    ...orders.map((o) => ({ customer: o.customer, ts: iso(o.ts), utm_source: o.utm_source ?? "", utm_content: o.utm_content ?? "", via: "order" as const })),
    ...visits,
  ].map((t) => ({ ...t, utm_content: resolve(t.utm_content) }));
  const attrs = new Map(attributeLeads(leads, touches).map((a) => [a.id, a]));

  const spend = new Map<string, { label: string; spend: number }>();
  for (const a of ads) {
    const k = adKey(a.ad);
    spend.set(k, { label: a.ad, spend: (spend.get(k)?.spend ?? 0) + n(a.spend) });
  }

  type Acc = LeadAdRow & { _f: Map<string, number>; _b: Set<string> };
  const rows = new Map<string, Acc>();
  const other = new Map<string, number>();
  const items: LeadItem[] = [];
  // Zamówienie liczymy raz – także gdy osoba zgłosiła się w kilku formularzach (najwcześniejsze zgłoszenie przed zakupem).
  const usedOrders = new Set<number>();
  for (const l of leads) {
    const a = attrs.get(l.id)!;
    let revenue = 0;
    const bought: string[] = [];
    if (l.customer)
      orders.forEach((o, i) => {
        if (o.customer !== l.customer || usedOrders.has(i) || Date.parse(iso(o.ts)) <= Date.parse(l.ts)) return;
        usedOrders.add(i);
        revenue += n(o.gross);
        const p = (typeof o.products === "string" ? JSON.parse(o.products) : o.products) as { name?: string }[] | null;
        bought.push(...(p ?? []).map((x) => String(x.name ?? "")).filter(Boolean));
      });
    const label = a.ad ? spend.get(a.ad)?.label ?? a.label : null;
    items.push({ id: l.id, form_id: l.form_id, form: l.form_name, ts: l.ts, ad: label, via: a.via, source: a.bucket, bought, revenue: round(revenue) });
    if (!a.ad || !a.via) {
      other.set(a.bucket, (other.get(a.bucket) ?? 0) + 1);
      continue;
    }
    let r = rows.get(a.ad);
    if (!r) {
      r = { ad: label!, spend: spend.get(a.ad)?.spend ?? 0, leads: 0, cpl: null, via: { form: 0, webinar: 0, order: 0, visit: 0 }, forms: [], buyers: 0, revenue: 0, _f: new Map(), _b: new Set() };
      rows.set(a.ad, r);
    }
    r.leads += 1;
    r.via[a.via] += 1;
    r.revenue += revenue;
    r._f.set(l.form_name, (r._f.get(l.form_name) ?? 0) + 1);
    if (revenue > 0) r._b.add(l.customer);
  }
  const adsOut: LeadAdRow[] = [...rows.values()]
    .map(({ _f, _b, ...r }) => ({
      ...r,
      spend: round(r.spend),
      cpl: r.spend > 0 ? round(r.spend / r.leads) : null,
      revenue: round(r.revenue),
      buyers: _b.size,
      forms: [..._f.entries()].map(([name, k]) => ({ name, n: k })).sort((a, b) => b.n - a.n),
    }))
    .sort((a, b) => b.leads - a.leads || b.spend - a.spend);
  const noLead = [...spend.entries()].filter(([k, v]) => !rows.has(k) && v.spend > 0);
  return {
    from,
    to,
    method:
      `Lead = osoba, która wysłała formularz Jotform (powtórne zgłoszenia liczone raz). Reklama: z UTM w zgłoszeniu, a jeśli ich nie ma – z ostatniego wcześniejszego kontaktu tego samego e-maila (zapis na webinar, zamówienie, wejście na stronę) do ${LEAD_WINDOW_DAYS} dni przed zgłoszeniem. Koszt leada = całe wydatki reklamy w okresie ÷ leady, także gdy reklama kieruje na webinar. Zakupy = zamówienia w sklepie po zgłoszeniu, do dziś; sprzedaży poza sklepem tu nie ma.`,
    connected: !!connected,
    forms,
    totals: { leads: leads.length, attributed: adsOut.reduce((s, r) => s + r.leads, 0) },
    ads: adsOut,
    ads_without_leads: { count: noLead.length, spend: round(noLead.reduce((s, [, v]) => s + v.spend, 0)) },
    unattributed: [...other.entries()].map(([bucket, k]) => ({ bucket, leads: k })).sort((a, b) => b.leads - a.leads),
    leads: items.reverse().slice(0, 200),
  };
}
export type LeadSources = Awaited<ReturnType<typeof leadSources>>;
