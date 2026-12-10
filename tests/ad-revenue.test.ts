import { test } from "node:test";
import assert from "node:assert/strict";
import { adKey, attributeOrders, type OrderLite, type RegLite } from "../src/lib/ad-attribution.ts";

const O = (p: Partial<OrderLite>): OrderLite => ({ ref: "1", ts: "2026-12-05T12:00:00Z", customer: "c1", gross: 797, products: [], utm_source: "", utm_content: "", ...p });
const R = (p: Partial<RegLite>): RegLite => ({ customer: "c1", signup_at: "2026-12-03T10:00:00", event_at: "2026-12-03T20:00:00", utm_source: "facebook", utm_content: "Głos wyraża Twoją osobowość", webinar: "PRO", ...p });

test("klucz reklamy", () => {
  assert.equal(adKey("  Głos wyraża  Twoją osobowość "), "głos wyraża twoją osobowość");
  assert.equal(adKey("Mit na temat komunikacji – kopia"), "mit na temat komunikacji");
  assert.equal(adKey("Mit na temat komunikacji - Kopia 2"), "mit na temat komunikacji");
  assert.equal(adKey("Nie+mów+YYY+02-+grafika"), adKey("Nie mów YYY 02- grafika"));
  assert.equal(adKey("IARO+-+Szkolenie+Medialne+-+VIDEO_01"), adKey("IARO - Szkolenie Medialne - VIDEO_01"));
  assert.equal(adKey("100%"), "100%");
});

test("UTM w zamówieniu wygrywa", () => {
  const [a] = attributeOrders([O({ utm_source: "facebook", utm_content: "Zmiana głosu w 90 min" })], [R({})]);
  assert.deepEqual([a.ad, a.via], ["zmiana głosu w 90 min", "direct"]);
});

test("zamówienie po webinarze → reklama z zapisu", () => {
  const [a] = attributeOrders([O({ utm_source: "webinarjam" })], [R({})]);
  assert.deepEqual([a.ad, a.via], ["głos wyraża twoją osobowość", "webinar"]);
});

test("ostatni zapis przed zakupem", () => {
  const [a] = attributeOrders([O({})], [R({ utm_content: "Stara" , signup_at: "2026-11-20T10:00:00", event_at: "2026-11-20T20:00:00" }), R({ utm_content: "Nowa" })]);
  assert.equal(a.ad, "nowa");
});

test("poza oknem 14 dni i zapis bez UTM", () => {
  const [late] = attributeOrders([O({ ts: "2026-12-25T12:00:00Z" })], [R({})]);
  assert.deepEqual([late.ad, late.bucket], [null, "zamówienie: brak źródła"]);
  const [noUtm] = attributeOrders([O({})], [R({ utm_source: "", utm_content: "" })]);
  assert.deepEqual([noUtm.ad, noUtm.via, noUtm.bucket], [null, "webinar", "webinar PRO – zapis bez UTM reklamy"]);
});

test("późniejsze zakupy idą do reklamy pierwszego zakupu, bez podwójnego liczenia", async () => {
  const { laterPurchases } = await import("../src/lib/ad-attribution.ts");
  const orders = [
    O({ ref: "a", ts: "2026-12-05T12:00:00Z", utm_source: "webinarjam" }),
    O({ ref: "b", ts: "2026-12-20T12:00:00Z", gross: 4166.67, products: ["Akademia Medialna – rata"] }),
    O({ ref: "c", ts: "2026-12-01T12:00:00Z", gross: 47 }),
    O({ ref: "d", ts: "2026-12-21T12:00:00Z", customer: "c2", utm_source: "facebook", utm_content: "Inna" }),
  ];
  const attrs = attributeOrders(orders, [R({})]);
  const later = laterPurchases(orders, attrs);
  const l = later.get("głos wyraża twoją osobowość")!;
  assert.equal(l.orders, 1);
  assert.equal(l.revenue, 4166.67);
  assert.equal(later.get("inna"), undefined);
});
