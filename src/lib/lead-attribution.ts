// Czyste funkcje przypisania leadów (Jotform) do reklam – bez bazy, testowane w tests/jotform.test.ts.
import { AD_SOURCES, adKey, decodeUtm } from "./ad-attribution.ts";

export type LeadVia = "form" | "webinar" | "order" | "visit";
export interface LeadLite { id: string; ts: string; customer: string; utm_source: string; utm_content: string }
/** Wcześniejszy kontakt tej samej osoby (ten sam skrót e-maila) z UTM. */
export interface Touch { customer: string; ts: string; utm_source: string; utm_content: string; via: Exclude<LeadVia, "form"> }
export interface LeadAttribution { id: string; ad: string | null; label: string; via: LeadVia | null; bucket: string }

/** Ile dni przed zgłoszeniem szukamy reklamy, z której przyszła osoba. */
export const LEAD_WINDOW_DAYS = 90;
const DAY = 86_400_000;
export const isAdTouch = (t: { utm_source: string; utm_content: string }) =>
  AD_SOURCES.includes(t.utm_source.trim().toLowerCase()) && !!t.utm_content.trim();

/**
 * 1) UTM reklamy w samym zgłoszeniu, 2) ostatni wcześniejszy kontakt z reklamy (zapis na webinar, zamówienie, wejście na stronę)
 * do 90 dni przed zgłoszeniem, 3) bez reklamy – z podanym powodem.
 */
export function attributeLeads(leads: LeadLite[], touches: Touch[]): LeadAttribution[] {
  const by = new Map<string, Touch[]>();
  for (const t of touches) if (t.customer && isAdTouch(t)) by.set(t.customer, [...(by.get(t.customer) ?? []), t]);
  return leads.map((l) => {
    const hit = (utm: string, via: LeadVia) => ({ id: l.id, ad: adKey(utm), label: decodeUtm(utm), via, bucket: "reklama" });
    if (isAdTouch(l)) return hit(l.utm_content, "form");
    const t = Date.parse(l.ts);
    const last = (by.get(l.customer) ?? [])
      .filter((x) => {
        const at = Date.parse(x.ts);
        // data zapisu z WebinarJam nie ma strefy czasowej – stąd dzień zapasu
        return at <= t + (x.via === "webinar" ? DAY : 0) && at >= t - LEAD_WINDOW_DAYS * DAY;
      })
      .sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts))[0];
    if (last) return hit(last.utm_content, last.via);
    const src = l.utm_source.trim().toLowerCase();
    return { id: l.id, ad: null, label: "", via: null, bucket: src ? `źródło: ${src}` : "brak źródła" };
  });
}

/** Ta sama osoba w tym samym formularzu = jeden lead (najwcześniejsze zgłoszenie). Bez e-maila – każde zgłoszenie osobno. */
export function uniqueLeads<T extends { id: string; ts: string; customer: string; form_id: string }>(leads: T[]): T[] {
  const seen = new Set<string>();
  return [...leads]
    .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))
    .filter((l) => {
      const k = `${l.form_id}|${l.customer || l.id}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
}
