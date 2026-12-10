// Reklama → przychód w sklepie. Wydatki z Meta (ad_rows), sprzedaż z WooCommerce (orders), zapisy z WebinarJam/EverWebinar.
// Każde zamówienie przypisane do jednej reklamy:
//  1) UTM w zamówieniu z reklamy (utm_source facebook/fb/ig/instagram + utm_content) → „bezpośrednio”,
//  2) inaczej zapis na webinar tego samego e-maila (ostatni przed zamówieniem, zamówienie do 14 dni po webinarze) → reklama z UTM zapisu,
//  3) reszta → „bez reklamy” z podziałem na źródło zamówienia.
import { q } from "./db";
import { BUY_WINDOW_DAYS } from "./webinars";
import { AD_SOURCES, TEST_MAX, adKey, attributeOrders, decodeUtm, type OrderLite } from "./ad-attribution";
export { AD_SOURCES, TEST_MAX, adKey, attributeOrders };

export interface AdRevenueRow {
  ad: string;
  campaigns: string[];
  spend: number;
  registrants: number;
  orders: number;
  orders_direct: number;
  orders_webinar: number;
  revenue: number;
  roas: number | null;
  products: { name: string; n: number }[];
  /** reklama z UTM, której nazwy nie ma w wydatkach Meta w tym okresie (stara nazwa, inna kampania) */
  no_spend: boolean;
}

const n = (v: unknown) => Number(v ?? 0) || 0;
const iso = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));

export async function adRevenue(projectId: string, from: string, to: string) {
  const [ads, regCounts, orders, regs] = await Promise.all([
    q<{ ad: string; campaigns: string[]; spend: string }>(
      `SELECT ad, array_agg(DISTINCT campaign) AS campaigns, sum(spend) AS spend FROM ad_rows
       WHERE project_id = $1 AND period_start >= $2::date AND period_start <= $3::date AND ad <> ''
       GROUP BY ad`,
      [projectId, from, to],
    ),
    q<{ utm_content: string; n: string }>(
      `SELECT utm_content, count(*) AS n FROM webinar_registrants
       WHERE project_id = $1 AND signup_at::date >= $2::date AND signup_at::date <= $3::date
         AND lower(utm_source) = ANY($4) AND utm_content <> ''
       GROUP BY utm_content`,
      [projectId, from, to, AD_SOURCES],
    ),
    q<{ order_ref: string; ts: unknown; customer: string; gross: string; products: unknown; utm_source: string; utm_content: string }>(
      `SELECT order_ref, ts, customer, gross, products, utm_source, utm_content FROM orders
       WHERE project_id = $1 AND ts::date >= $2::date AND ts::date <= $3::date AND gross >= $4`,
      [projectId, from, to, TEST_MAX],
    ),
    q<{ customer: string; signup_at: unknown; event_at: unknown; utm_source: string; utm_content: string; webinar: string }>(
      `SELECT customer, signup_at, event_at, utm_source, utm_content, webinar_name AS webinar FROM webinar_registrants
       WHERE project_id = $1 AND customer <> '' AND coalesce(signup_at, event_at)::date <= $3::date
         AND coalesce(event_at, signup_at)::date >= $2::date - ${BUY_WINDOW_DAYS + 1}`,
      [projectId, from, to],
    ),
  ]);

  const parsedOrders: OrderLite[] = orders.map((o) => {
    const prods = (typeof o.products === "string" ? JSON.parse(o.products) : o.products) as { name?: string }[] | null;
    return {
      ref: o.order_ref, ts: iso(o.ts) ?? "", customer: o.customer, gross: n(o.gross),
      products: (prods ?? []).map((p) => String(p.name ?? "")).filter(Boolean),
      utm_source: o.utm_source ?? "", utm_content: o.utm_content ?? "",
    };
  });
  const attrs = attributeOrders(parsedOrders, regs.map((r) => ({ ...r, signup_at: iso(r.signup_at), event_at: iso(r.event_at) })), BUY_WINDOW_DAYS);
  const orderByRef = new Map(parsedOrders.map((o) => [o.ref, o]));

  const rows = new Map<string, AdRevenueRow & { _p: Map<string, number> }>();
  const row = (key: string, label: string) => {
    let r = rows.get(key);
    if (!r) {
      r = { ad: label, campaigns: [], spend: 0, registrants: 0, orders: 0, orders_direct: 0, orders_webinar: 0, revenue: 0, roas: null, products: [], no_spend: true, _p: new Map() };
      rows.set(key, r);
    }
    return r;
  };
  for (const a of ads) {
    const r = row(adKey(a.ad), a.ad);
    r.ad = a.ad;
    r.spend += n(a.spend);
    r.campaigns = [...new Set([...r.campaigns, ...(a.campaigns ?? []).filter(Boolean)])];
    r.no_spend = false;
  }
  for (const c of regCounts) row(adKey(c.utm_content), decodeUtm(c.utm_content)).registrants += n(c.n);

  const other = new Map<string, { orders: number; revenue: number }>();
  for (const a of attrs) {
    const o = orderByRef.get(a.ref)!;
    if (!a.ad) {
      const b = other.get(a.bucket) ?? { orders: 0, revenue: 0 };
      b.orders += 1;
      b.revenue += o.gross;
      other.set(a.bucket, b);
      continue;
    }
    const r = row(a.ad, a.label ?? a.ad);
    r.orders += 1;
    if (a.via === "direct") r.orders_direct += 1;
    else r.orders_webinar += 1;
    r.revenue += o.gross;
    for (const p of o.products) r._p.set(p, (r._p.get(p) ?? 0) + 1);
  }

  const list: AdRevenueRow[] = [...rows.values()]
    .map(({ _p, ...r }) => ({
      ...r,
      spend: Math.round(r.spend * 100) / 100,
      revenue: Math.round(r.revenue * 100) / 100,
      roas: r.spend > 0 ? Math.round((r.revenue / r.spend) * 100) / 100 : null,
      products: [..._p.entries()].map(([name, k]) => ({ name, n: k })).sort((a, b) => b.n - a.n),
    }))
    .filter((r) => r.spend > 0 || r.orders > 0 || r.registrants > 0)
    .sort((a, b) => b.revenue - a.revenue || b.spend - a.spend);

  const total = (k: "spend" | "revenue" | "orders") => Math.round(list.reduce((s, r) => s + r[k], 0) * 100) / 100;
  return {
    from,
    to,
    method:
      `Wydatki z Meta. Przychód brutto z WooCommerce (bez zamówień < ${TEST_MAX} zł). Zamówienie trafia do reklamy z UTM zamówienia, a jeśli go nie ma – z UTM zapisu na webinar tego samego e-maila (ostatni zapis przed zakupem, zakup do ${BUY_WINDOW_DAYS} dni po webinarze). Zapis z reklamy nie dowodzi, że sprzedała reklama (mogły zadziałać maile).`,
    totals: { spend: total("spend"), revenue: total("revenue"), orders: total("orders") },
    ads: list,
    unattributed: [...other.entries()].map(([bucket, v]) => ({ bucket, orders: v.orders, revenue: Math.round(v.revenue * 100) / 100 })).sort((a, b) => b.revenue - a.revenue),
  };
}
export type AdRevenue = Awaited<ReturnType<typeof adRevenue>>;
