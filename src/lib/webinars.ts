// Wyniki webinarów (WebinarJam / EverWebinar): zapisy → obecność → zakup. Tylko prawdziwe dane, brak danych = null.
import { q } from "./db";

/** Ile dni po webinarze liczymy zamówienie w sklepie jako „po webinarze”. */
export const BUY_WINDOW_DAYS = 14;

export interface WebinarStat {
  webinar_id: number;
  name: string;
  product: string;
  first_event: string | null;
  last_event: string | null;
  registrants: number;
  attended_live: number;
  avg_live_min: number | null;
  attended_replay: number;
  avg_replay_min: number | null;
  /** zakup oznaczony przez WebinarJam (pokój na żywo lub powtórka) */
  wj_buyers: number;
  wj_revenue: number;
  /** zapisani z zamówieniem w sklepie (ten sam skrót e-maila) od zapisu do 14 dni po webinarze */
  shop_buyers: number;
  shop_revenue: number;
}

export interface UtmStat {
  source: string;
  medium: string;
  registrants: number;
  attended_live: number;
  shop_buyers: number;
}

const SHOP = `
  SELECT r.id, count(o.*) > 0 AS bought, coalesce(sum(o.gross), 0) AS gross
  FROM webinar_registrants r
  LEFT JOIN orders o ON o.project_id = r.project_id AND r.customer <> '' AND o.customer = r.customer
    AND o.ts::date >= coalesce(r.signup_at, r.event_at)::date
    AND o.ts::date <= coalesce(r.event_at, r.signup_at)::date + ${BUY_WINDOW_DAYS}
  WHERE r.project_id = $1 AND coalesce(r.event_at, r.signup_at) >= (now() - ($2 || ' days')::interval)
  GROUP BY r.id`;

export async function webinarStats(projectId: string, days = 90) {
  const [webinars, utm, total] = await Promise.all([
    q<Record<string, unknown>>(
      `WITH shop AS (${SHOP})
       SELECT r.webinar_id, max(r.webinar_name) AS name, max(r.product) AS product,
              to_char(min(r.event_at), 'YYYY-MM-DD') AS first_event, to_char(max(r.event_at), 'YYYY-MM-DD') AS last_event,
              count(*) AS registrants,
              count(*) FILTER (WHERE r.attended_live) AS attended_live,
              avg(r.time_live_s) FILTER (WHERE r.attended_live AND r.time_live_s > 0) / 60 AS avg_live_min,
              count(*) FILTER (WHERE r.attended_replay) AS attended_replay,
              avg(r.time_replay_s) FILTER (WHERE r.attended_replay AND r.time_replay_s > 0) / 60 AS avg_replay_min,
              count(*) FILTER (WHERE r.purchased_live OR r.purchased_replay) AS wj_buyers,
              coalesce(sum(r.revenue_live + r.revenue_replay), 0) AS wj_revenue,
              count(*) FILTER (WHERE s.bought) AS shop_buyers,
              coalesce(sum(s.gross), 0) AS shop_revenue
       FROM webinar_registrants r JOIN shop s ON s.id = r.id
       GROUP BY r.webinar_id ORDER BY max(r.event_at) DESC NULLS LAST`,
      [projectId, String(days)],
    ),
    q<Record<string, unknown>>(
      `WITH shop AS (${SHOP})
       SELECT coalesce(nullif(r.utm_source, ''), '(brak UTM)') AS source, r.utm_medium AS medium, count(*) AS registrants,
              count(*) FILTER (WHERE r.attended_live) AS attended_live, count(*) FILTER (WHERE s.bought) AS shop_buyers
       FROM webinar_registrants r JOIN shop s ON s.id = r.id
       GROUP BY 1, 2 ORDER BY count(*) DESC LIMIT 15`,
      [projectId, String(days)],
    ),
    q<{ n: string; orders: string }>(
      `SELECT (SELECT count(*) FROM webinar_registrants WHERE project_id = $1) AS n,
              (SELECT count(*) FROM orders WHERE project_id = $1 AND customer <> '') AS orders`,
      [projectId],
    ),
  ]);
  const n = (v: unknown) => Number(v ?? 0);
  const nn = (v: unknown) => (v == null ? null : Math.round(Number(v) * 10) / 10);
  return {
    days,
    /** czy w ogóle są dane z WebinarJam i zamówienia z e-mailem (bez nich zakupy ze sklepu = brak danych) */
    hasRegistrants: n(total[0]?.n) > 0,
    hasShopOrders: n(total[0]?.orders) > 0,
    webinars: webinars.map((w) => ({
      webinar_id: n(w.webinar_id), name: String(w.name ?? ""), product: String(w.product ?? ""),
      first_event: (w.first_event as string) ?? null, last_event: (w.last_event as string) ?? null,
      registrants: n(w.registrants), attended_live: n(w.attended_live), avg_live_min: nn(w.avg_live_min),
      attended_replay: n(w.attended_replay), avg_replay_min: nn(w.avg_replay_min),
      wj_buyers: n(w.wj_buyers), wj_revenue: n(w.wj_revenue), shop_buyers: n(w.shop_buyers), shop_revenue: n(w.shop_revenue),
    })) as WebinarStat[],
    utm: utm.map((u) => ({ source: String(u.source), medium: String(u.medium ?? ""), registrants: n(u.registrants), attended_live: n(u.attended_live), shop_buyers: n(u.shop_buyers) })) as UtmStat[],
  };
}
export type WebinarStats = Awaited<ReturnType<typeof webinarStats>>;
