// Czyste funkcje przypisania zamówień do reklam (bez bazy – testowane w tests/ad-revenue.test.ts).

export const AD_SOURCES = ["facebook", "fb", "ig", "instagram", "meta"];
/** Zamówienia poniżej tej kwoty to testy (1–5 zł) – pomijane. */
export const TEST_MAX = 10;

/** Nazwa z UTM bez kodowania URL („Nie+mów+YYY” → „Nie mów YYY”, %C3%B3 → ó). */
export function decodeUtm(v: string): string {
  const plus = v.replace(/\+/g, " ");
  try {
    return decodeURIComponent(plus).trim();
  } catch {
    return plus.trim();
  }
}

/** Klucz reklamy: bez kodowania URL, małe litery, pojedyncze spacje, bez „ – kopia” na końcu. */
export function adKey(name: string): string {
  return decodeUtm(name)
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/\s*[–-]\s*kopia(\s*\d+)?$/u, "")
    .trim();
}

export interface OrderLite { ref: string; ts: string; customer: string; gross: number; products: string[]; utm_source: string; utm_content: string }
export interface RegLite { customer: string; signup_at: string | null; event_at: string | null; utm_source: string; utm_content: string; webinar: string }
export type Via = "direct" | "webinar";
export interface Attribution { ref: string; ad: string | null; label?: string; via: Via | null; bucket: string }

const isAd = (src: string) => AD_SOURCES.includes(src.trim().toLowerCase());
const DAY = 86_400_000;

/** Czysta funkcja: przypisanie zamówień do reklam (testowana w tests/ad-revenue.test.ts). */
export function attributeOrders(orders: OrderLite[], regs: RegLite[], windowDays = 14): Attribution[] {
  const byCustomer = new Map<string, RegLite[]>();
  for (const r of regs) {
    if (!r.customer) continue;
    const list = byCustomer.get(r.customer) ?? [];
    list.push(r);
    byCustomer.set(r.customer, list);
  }
  return orders.map((o) => {
    if (isAd(o.utm_source) && o.utm_content.trim()) return { ref: o.ref, ad: adKey(o.utm_content), label: decodeUtm(o.utm_content), via: "direct", bucket: "reklama" };
    const t = Date.parse(o.ts);
    const match = (byCustomer.get(o.customer) ?? [])
      .filter((r) => {
        const start = Date.parse(r.signup_at ?? r.event_at ?? "");
        const end = Date.parse(r.event_at ?? r.signup_at ?? "");
        // signup liczony od początku dnia (zakup tego samego dnia przed zapisem z innej strefy czasowej)
        return Number.isFinite(start) && Number.isFinite(end) && t >= start - DAY && t <= end + (windowDays + 1) * DAY;
      })
      .sort((a, b) => Date.parse(b.signup_at ?? b.event_at ?? "") - Date.parse(a.signup_at ?? a.event_at ?? ""))[0];
    if (match) {
      if (isAd(match.utm_source) && match.utm_content.trim()) return { ref: o.ref, ad: adKey(match.utm_content), label: decodeUtm(match.utm_content), via: "webinar", bucket: "reklama" };
      return { ref: o.ref, ad: null, via: "webinar", bucket: `webinar ${match.webinar} – zapis bez UTM reklamy` };
    }
    const src = o.utm_source.trim().toLowerCase();
    return { ref: o.ref, ad: null, via: null, bucket: src ? `zamówienie: ${src}` : "zamówienie: brak źródła" };
  });
}


export interface Later { orders: number; revenue: number; products: Map<string, number>; refs: string[] }

/**
 * Późniejsze zakupy kupujących z reklamy: dla każdego klienta bierzemy jego pierwsze zamówienie przypisane do reklamy,
 * a potem doliczamy tej reklamie każde kolejne zamówienie tego klienta, które samo nie jest przypisane do żadnej reklamy
 * (np. Akademia Medialna, Storytelling, raty). Bez podwójnego liczenia.
 */
export function laterPurchases(orders: OrderLite[], attrs: Attribution[]): Map<string, Later> {
  const byRef = new Map(orders.map((o) => [o.ref, o]));
  const counted = new Set(attrs.filter((a) => a.ad).map((a) => a.ref));
  const first = new Map<string, { ad: string; t: number }>();
  for (const a of attrs) {
    if (!a.ad) continue;
    const o = byRef.get(a.ref);
    if (!o?.customer) continue;
    const t = Date.parse(o.ts);
    const cur = first.get(o.customer);
    if (!cur || t < cur.t) first.set(o.customer, { ad: a.ad, t });
  }
  const out = new Map<string, Later>();
  for (const o of orders) {
    const f = o.customer ? first.get(o.customer) : undefined;
    if (!f || counted.has(o.ref) || Date.parse(o.ts) <= f.t) continue;
    const l: Later = out.get(f.ad) ?? { orders: 0, revenue: 0, products: new Map(), refs: [] };
    l.refs.push(o.ref);
    l.orders += 1;
    l.revenue += o.gross;
    for (const p of o.products) l.products.set(p, (l.products.get(p) ?? 0) + 1);
    out.set(f.ad, l);
  }
  return out;
}
