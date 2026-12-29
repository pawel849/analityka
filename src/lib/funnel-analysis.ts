import { flushBuffer } from "./buffer";
import { analyze, matchesFilters, type AnalysisResult, type DataMode, type GraphEdge, type GraphNode, type ManualRow, type TrackedEvent } from "./analysis";
import { evaluate } from "./formula";
import type { NodeFilter } from "./catalog";
import { loadAds } from "./project-data";
import { parseAdsMatch, adMatches } from "./setup";
import { one, q } from "./db";

export interface CustomMetric {
  id: string;
  name: string;
  formula: string;
  format: string;
}

export interface DailyPoint {
  day: string;
  visitors: number;
  leads: number;
  sales: number;
  revenue: number;
}

export interface FullAnalysis extends AnalysisResult {
  mode: DataMode;
  daily: DailyPoint[];
  countries: { country: string; people: number }[];
  from: string;
  to: string;
  eventCount: number;
  truncated: boolean;
  custom: (CustomMetric & { value: number | null; error?: string })[];
}

const MAX_EVENTS = 300_000;

export function defaultRange(): { from: string; to: string } {
  const to = new Date();
  const from = new Date(to.getTime() - 29 * 86400_000);
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
}

export async function loadFunnel(funnelId: string) {
  const funnel = await one<{ project_id: string; graph: { nodes: GraphNode[]; edges: GraphEdge[] } | string }>(
    "SELECT project_id, graph FROM funnels WHERE id = $1",
    [funnelId],
  );
  if (!funnel) return null;
  const graph = typeof funnel.graph === "string" ? JSON.parse(funnel.graph) : funnel.graph;
  return { projectId: funnel.project_id, nodes: (graph.nodes ?? []) as GraphNode[], edges: (graph.edges ?? []) as GraphEdge[] };
}

/** Zostawia tylko osoby, które mają choć jedno zdarzenie spełniające wszystkie warunki. */
export function filterVisitors(events: TrackedEvent[], filters: NodeFilter[]): TrackedEvent[] {
  const active = filters.filter((f) => f.key);
  if (!active.length) return events;
  const keep = new Set<string>();
  for (const e of events) if (matchesFilters(active, e)) keep.add(e.visitor_id);
  return events.filter((e) => keep.has(e.visitor_id));
}

export async function runFunnelAnalysis(
  funnelId: string,
  from: string,
  to: string,
  mode: DataMode = "traffic",
  filters: NodeFilter[] = [],
): Promise<FullAnalysis | null> {
  const funnel = await one<{ project_id: string; graph: { nodes: GraphNode[]; edges: GraphEdge[] } }>(
    "SELECT project_id, graph FROM funnels WHERE id = $1",
    [funnelId],
  );
  if (!funnel) return null;
  const graph = typeof funnel.graph === "string" ? JSON.parse(funnel.graph) : funnel.graph;
  // Tylko elementy lejka (bez tekstów, kształtów i widgetów).
  const nodes: GraphNode[] = (graph.nodes ?? [])
    .filter((n: GraphNode & { type?: string }) => (n.type ?? "funnel") === "funnel" && n.data?.category)
    .map((n: GraphNode) => ({ id: n.id, data: n.data }));
  const edges: GraphEdge[] = (graph.edges ?? []).map((e: GraphEdge) => ({ id: e.id, source: e.source, target: e.target, data: e.data }));

  const loaded = await loadEvents(funnel.project_id, from, to);
  const truncated = loaded.truncated;
  const events = filterVisitors(loaded.events, filters);

  const manual = (
    await q<{ node_id: string; metric: string; value: number }>(
      `SELECT node_id, metric, SUM(value) AS value FROM manual_data
       WHERE funnel_id = $1 AND day >= $2 AND day <= $3 GROUP BY node_id, metric`,
      [funnelId, from, to],
    )
  ).map((m): ManualRow => ({ ...m, value: Number(m.value) }));

  // Wydatki i wyniki z importu reklam → węzły źródeł z ustawionym „adsMatch” (proporcjonalnie do dni zakresu).
  const adNodes = nodes.filter((n) => n.data.category === "source" && n.data.adsMatch?.trim());
  if (adNodes.length) {
    const ads = await loadAds(funnel.project_id, from, to);
    const f = Date.parse(`${from}T00:00:00Z`);
    const t = Date.parse(`${to}T00:00:00Z`);
    for (const n of adNodes) {
      const tokens = parseAdsMatch(n.data.adsMatch!);
      const sums = { spend: 0, impressions: 0, clicks: 0, video_3s: 0 };
      for (const a of ads) {
        if (!adMatches(tokens, a.source, `${a.campaign} | ${a.adset} | ${a.ad}`)) continue;
        const s = Date.parse(`${a.start}T00:00:00Z`);
        const e = Date.parse(`${a.end}T00:00:00Z`);
        const days = Math.round((e - s) / 86400_000) + 1;
        const overlap = Math.round((Math.min(e, t) - Math.max(s, f)) / 86400_000) + 1;
        if (overlap <= 0 || days <= 0) continue;
        const share = overlap / days;
        sums.spend += a.spend * share;
        sums.impressions += a.impressions * share;
        sums.clicks += a.clicks * share;
        sums.video_3s += a.video_3s * share;
      }
      for (const [metric, value] of Object.entries(sums)) if (value) manual.push({ node_id: n.id, metric, value });
    }
  }

  const result = analyze(nodes, edges, events, manual, { mode });

  const metrics = await q<CustomMetric>(
    "SELECT id, name, formula, format FROM custom_metrics WHERE funnel_id = $1 ORDER BY created_at",
    [funnelId],
  );
  const byLabel = (label: string) => nodes.find((n) => n.data.label.trim().toLowerCase() === label.trim().toLowerCase());
  const custom = metrics.map((m) => {
    try {
      const value = evaluate(m.formula, {
        vars: { ...result.totals },
        node: (label, field) => {
          const n = byLabel(label);
          if (!n) throw new Error(`Brak węzła „${label}”`);
          const v = (result.nodes[n.id] as unknown as Record<string, unknown>)[field];
          if (v === undefined) throw new Error(`Węzeł nie ma pola „${field}”`);
          return typeof v === "number" ? v : null;
        },
        edge: (a, b) => {
          const na = byLabel(a);
          const nb = byLabel(b);
          const e = na && nb ? edges.find((x) => x.source === na.id && x.target === nb.id) : undefined;
          if (!e) throw new Error(`Brak strzałki „${a}” → „${b}”`);
          return result.edges[e.id]?.people ?? null;
        },
      });
      return { ...m, value };
    } catch (err) {
      return { ...m, value: null, error: err instanceof Error ? err.message : String(err) };
    }
  });

  return { ...result, mode, daily: dailySeries(events, from, to), countries: topCountries(events), from, to, eventCount: events.length, truncated, custom };
}

export async function loadEvents(projectId: string, from: string, to: string): Promise<{ events: TrackedEvent[]; truncated: boolean }> {
  await flushBuffer();
  const fromTs = `${from}T00:00:00Z`;
  const toTs = `${to}T23:59:59.999Z`;
  const rawEvents = await q<{
    id: string;
    ts: Date | string;
    type: string;
    name: string;
    visitor_id: string;
    url: string;
    path: string;
    referrer: string;
    utm_source: string;
    utm_medium: string;
    utm_campaign: string;
    utm_content: string;
    utm_term: string;
    country: string;
    element: string;
    value: number | null;
    scroll: number | null;
  }>(
    `SELECT id, ts, type, name, visitor_id, url, path, referrer, utm_source, utm_medium, utm_campaign, utm_content, utm_term, country, element, value, scroll
     FROM events WHERE project_id = $1 AND ts >= $2 AND ts <= $3 ORDER BY ts LIMIT ${MAX_EVENTS + 1}`,
    [projectId, fromTs, toTs],
  );
  const truncated = rawEvents.length > MAX_EVENTS;
  const events: TrackedEvent[] = rawEvents.slice(0, MAX_EVENTS).map((e) => ({
    ...e,
    ts: new Date(e.ts).getTime(),
    value: e.value == null ? null : Number(e.value),
    scroll: e.scroll == null ? null : Number(e.scroll),
  }));

  return { events, truncated };
}

export function dailySeries(events: TrackedEvent[], from: string, to: string): DailyPoint[] {
  const days = new Map<string, { v: Set<string>; leads: Set<string>; sales: number; revenue: number }>();
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86400_000) {
    days.set(new Date(t).toISOString().slice(0, 10), { v: new Set(), leads: new Set(), sales: 0, revenue: 0 });
  }
  for (const e of events) {
    const d = days.get(new Date(e.ts).toISOString().slice(0, 10));
    if (!d) continue;
    if (e.type === "pageview") d.v.add(e.visitor_id);
    else if (e.type === "lead" || e.type === "form_submit") d.leads.add(e.visitor_id);
    else if (e.type === "purchase") {
      d.sales++;
      d.revenue += e.value ?? 0;
    }
  }
  return [...days.entries()].map(([day, d]) => ({ day, visitors: d.v.size, leads: d.leads.size, sales: d.sales, revenue: d.revenue }));
}

export function topCountries(events: TrackedEvent[]): { country: string; people: number }[] {
  const m = new Map<string, Set<string>>();
  for (const e of events) {
    if (e.type !== "pageview") continue;
    const c = e.country || "??";
    const s = m.get(c) ?? new Set<string>();
    s.add(e.visitor_id);
    m.set(c, s);
  }
  return [...m.entries()].map(([country, s]) => ({ country, people: s.size })).sort((a, b) => b.people - a.people).slice(0, 10);
}
