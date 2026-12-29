import { seal } from "../secret-box";
import { META_DEFAULT_VERSION, normalizeAccountId } from "./meta";
import { WOO_DEFAULT_PAID, normalizeSiteUrl } from "./woo";

export interface IntegrationInput {
  provider?: string;
  name?: string;
  // Meta
  accountId?: string;
  token?: string;
  version?: string;
  // WooCommerce
  site?: string;
  key?: string;
  secret?: string;
  paidStatuses?: string;
  events?: boolean;
  // WebinarJam / EverWebinar
  product?: string;
  apiKey?: string;
  webinarIds?: string;
  // Jotform (apiKey jak wyżej)
  region?: string;
  formIds?: string;
  // wspólne
  days?: number;
  enabled?: boolean;
}

/** Zamienia dane z formularza na konfigurację + zaszyfrowany klucz (puste klucze = bez zmian przy edycji). */
export function buildConfig(provider: string, b: IntegrationInput, prev?: Record<string, unknown>) {
  const days = Math.min(Math.max(Math.round(Number(b.days ?? prev?.days ?? 90)) || 90, 1), 1095);
  if (provider === "meta") {
    const accountId = normalizeAccountId(String(b.accountId ?? prev?.accountId ?? ""));
    const version = String(b.version || prev?.version || META_DEFAULT_VERSION).trim();
    if (!/^v\d+\.\d+$/.test(version)) throw new Error("Wersja API w formacie np. v26.0");
    const token = (b.token ?? "").trim();
    return { config: { accountId, version, days }, secret: token ? seal(token) : null };
  }
  if (provider === "woocommerce") {
    const site = normalizeSiteUrl(String(b.site ?? prev?.site ?? ""));
    const paidStatuses = String(b.paidStatuses ?? prev?.paidStatuses ?? WOO_DEFAULT_PAID).trim() || WOO_DEFAULT_PAID;
    const events = b.events ?? (prev?.events as boolean | undefined) ?? true;
    const key = (b.key ?? "").trim();
    const secret = (b.secret ?? "").trim();
    if ((key && !secret) || (!key && secret)) throw new Error("Podaj oba klucze: Consumer key i Consumer secret.");
    return { config: { site, paidStatuses, events, days }, secret: key ? seal(`${key}\n${secret}`) : null };
  }
  if (provider === "webinarjam") {
    const product = (b.product ?? prev?.product) === "everwebinar" ? "everwebinar" : "webinarjam";
    const raw = b.webinarIds ?? (Array.isArray(prev?.webinarIds) ? (prev!.webinarIds as number[]).join(",") : "");
    const ids = String(raw).split(/[\s,;]+/).filter(Boolean);
    if (ids.some((x) => !/^\d+$/.test(x))) throw new Error("ID webinarów: same liczby oddzielone przecinkami (albo puste = wszystkie).");
    const apiKey = (b.apiKey ?? "").trim();
    return { config: { product, webinarIds: ids.map(Number), days }, secret: apiKey ? seal(apiKey) : null };
  }
  if (provider === "jotform") {
    const region = (b.region ?? prev?.region) === "eu" ? "eu" : "us";
    const raw = b.formIds ?? (Array.isArray(prev?.formIds) ? (prev!.formIds as string[]).join(",") : "");
    // można wkleić samo ID albo link do formularza
    const formIds = String(raw).split(/[\s,;]+/).filter(Boolean).map((x) => x.match(/^(?:https?:\/\/\S*?\/)?(\d{6,})\/?(?:\?\S*)?$/)?.[1] ?? "");
    if (formIds.some((x) => !x)) throw new Error("Formularze: ID (same cyfry) albo linki do formularzy, oddzielone przecinkami. Puste = wszystkie.");
    const apiKey = (b.apiKey ?? "").trim();
    return { config: { region, formIds: [...new Set(formIds)], days }, secret: apiKey ? seal(apiKey) : null };
  }
  throw new Error("Nieznany rodzaj integracji");
}

