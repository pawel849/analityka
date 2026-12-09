import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchRegistrants, listWebinars, parseDuration, parseWjDate, registrantToRow, yes } from "../src/lib/sync/webinarjam.ts";
import { hashEmailSync } from "../src/lib/sync/woo.ts";

// Przykład z dokumentacji WebinarJam („Get a list of registrants and attendees”), skrócony.
const DOC = {
  id: 841, lead_id: 299, schedule_id: 938, event_id: 4400, first_name: "Test", last_name: "", phone_country_code: "+91", phone_number: "",
  email: "Test@Test.com", ip: "1.2.3.4", webinar: "WebinarJam Test Webinar", schedule: "Fri, 31 Oct 2025, 12:00 PM", event: "Fri, 31 Oct 2025, 12:00 PM",
  signup_date: "Tue, 12 Aug 2025, 12:06 AM", attended_live: "Yes", date_live: "", entered_live: "00:00:00", time_live: "01:02:03",
  purchased_live: "No", revenue_live: 0, attended_replay: "No", date_replay: "", time_replay: "00:00:00", purchased_replay: "Yes", revenue_replay: 497,
  utm_source: "facebook", utm_medium: "cpc", utm_campaign: null, utm_term: null, utm_content: null,
};

test("daty i czas z WebinarJam", () => {
  assert.equal(parseWjDate("Tue, 12 Aug 2025, 12:06 AM"), "2025-08-12T00:06:00");
  assert.equal(parseWjDate("Fri, 31 Oct 2025, 12:00 PM"), "2025-10-31T12:00:00");
  assert.equal(parseWjDate("Fri, 5 Jan 2024, 01:00 PM"), "2024-01-05T13:00:00");
  assert.equal(parseWjDate("2024-01-05 13:00"), "2024-01-05T13:00:00");
  assert.equal(parseWjDate(""), null);
  assert.equal(parseWjDate("Just in time"), null);
  assert.equal(parseDuration("01:02:03"), 3723);
  assert.equal(parseDuration("00:00:00"), 0);
  assert.ok(yes("Yes") && yes(1) && yes("1") && !yes("No") && !yes(0) && !yes(""));
});

test("zapisany → wiersz: bez e-maila jawnie, tylko skrót", () => {
  const r = registrantToRow(DOC, { webinar_id: 556, name: "X" })!;
  assert.equal(r.registrant_id, "841");
  assert.equal(r.customer, hashEmailSync("test@test.com"));
  assert.equal(r.webinar_name, "WebinarJam Test Webinar");
  assert.equal(r.event_at, "2025-10-31T12:00:00");
  assert.equal(r.signup_at, "2025-08-12T00:06:00");
  assert.equal(r.attended_live, true);
  assert.equal(r.time_live_s, 3723);
  assert.equal(r.purchased_replay, true);
  assert.equal(r.revenue_replay, 497);
  assert.equal(r.utm_source, "facebook");
  assert.equal(r.utm_campaign, "");
  assert.ok(!JSON.stringify(r).includes("Test@Test.com") && !JSON.stringify(r).includes("1.2.3.4"));
});

test("zapytania: POST formularzem, api_key + webinar_id + page + date_range; błąd API = wyjątek", async () => {
  const calls: { url: string; body: string }[] = [];
  const fake = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: String(init.body) });
    if (url.endsWith("/webinars")) return new Response(JSON.stringify({ status: "success", webinars: [{ webinar_id: 1, name: "A" }] }));
    return new Response(JSON.stringify({ status: "success", registrants: { current_page: 2, data: [DOC] } }));
  }) as typeof fetch;
  assert.deepEqual((await listWebinars("everwebinar", "k", fake)).map((w) => w.name), ["A"]);
  assert.equal(calls[0].url, "https://api.webinarjam.com/everwebinar/webinars");
  const rows = await fetchRegistrants({ product: "webinarjam", apiKey: "k", webinarId: 556, page: 2, dateRange: 8 }, fake);
  assert.equal(rows.length, 1);
  assert.equal(calls[1].url, "https://api.webinarjam.com/webinarjam/registrants");
  assert.equal(calls[1].body, "api_key=k&webinar_id=556&page=2&date_range=8");
  const bad = (async () => new Response(JSON.stringify({ status: "error", message: "Invalid API key" }), { status: 401 })) as typeof fetch;
  await assert.rejects(listWebinars("webinarjam", "x", bad), /Invalid API key/);
});
