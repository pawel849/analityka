import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchSubmissions, hasUtmFields, parseJfDate, submissionToRow } from "../src/lib/sync/jotform.ts";
import { hashEmailSync } from "../src/lib/sync/woo.ts";
import { attributeLeads, uniqueLeads, type LeadLite, type Touch } from "../src/lib/lead-attribution.ts";

// Układ pól jak w prawdziwym zgłoszeniu z API Jotform; dane osobowe zmyślone.
const SUB = {
  id: "674", form_id: "263", created_at: "2026-12-28 12:20:08", status: "ACTIVE",
  answers: {
    "2": { name: "q2_radio0", text: "Sytuacja zawodowa", type: "control_radio", answer: "Firma" },
    "7": { name: "q7_fullname5", text: "Imię i nazwisko", type: "control_fullname", answer: { first: "Jan", last: "Testowy" } },
    "8": { name: "q8_email6", text: "E-mail", type: "control_email", answer: "Jan@Example.com" },
    "15": { name: "numerTelefonu", text: "Numer telefonu", type: "control_textbox", answer: "500600700" },
  } as Record<string, { name?: string; text?: string; type?: string; answer?: unknown }>,
};
const FORM = { id: "263", title: "Kwalifikacja" };

test("data Jotform: Nowy Jork → UTC, zima i lato", () => {
  assert.equal(parseJfDate("2026-12-28 12:20:08"), "2026-12-28T17:20:08.000Z");
  assert.equal(parseJfDate("2026-07-01 23:00:00"), "2026-07-02T03:00:00.000Z");
  assert.equal(parseJfDate(""), null);
});

test("zgłoszenie → wiersz bez danych osobowych; UTM po nazwie pola", () => {
  const r = submissionToRow(SUB, FORM)!;
  assert.equal(r.customer, hashEmailSync("jan@example.com"));
  assert.equal(r.utm_content, "");
  assert.equal(hasUtmFields(SUB), false);
  assert.ok(!/Example|Testowy|500600700|Firma/i.test(JSON.stringify(r)));
  const withUtm = { ...SUB, answers: { ...SUB.answers, "16": { name: "utm_source", type: "control_textbox", answer: "facebook" }, "17": { name: "utmContent", type: "control_textbox", answer: "Reklama A" }, "18": { name: "typ18", text: "utm_campaign", answer: "K1" } } };
  const u = submissionToRow(withUtm, FORM)!;
  assert.deepEqual([u.utm_source, u.utm_content, u.utm_campaign], ["facebook", "Reklama A", "K1"]);
  assert.equal(hasUtmFields(withUtm), true);
  assert.equal(submissionToRow({ ...SUB, status: "DELETED" }, FORM), null);
});

test("zapytanie: klucz w nagłówku, nie w adresie; błąd API = wyjątek", async () => {
  let url = "", key = "";
  const ok = (async (u: string, i: RequestInit) => { url = u; key = (i.headers as Record<string, string>).APIKEY; return new Response(JSON.stringify({ responseCode: 200, content: [SUB] })); }) as typeof fetch;
  assert.equal((await fetchSubmissions({ region: "eu", apiKey: "tajny", formId: "263", offset: 1000 }, ok)).length, 1);
  assert.equal(url, "https://eu-api.jotform.com/form/263/submissions?limit=1000&offset=1000&orderby=created_at");
  assert.equal(key, "tajny");
  const bad = (async () => new Response(JSON.stringify({ responseCode: 401, message: "You're not authorized" }), { status: 401 })) as typeof fetch;
  await assert.rejects(fetchSubmissions({ region: "us", apiKey: "x", formId: "1", offset: 0 }, bad), /not authorized/);
});

const L = (p: Partial<LeadLite>): LeadLite => ({ id: "1", ts: "2026-12-28T12:00:00Z", customer: "c1", utm_source: "", utm_content: "", ...p });
const T = (p: Partial<Touch>): Touch => ({ customer: "c1", ts: "2026-12-20T12:00:00Z", utm_source: "facebook", utm_content: "Z webinaru", via: "webinar", ...p });

test("UTM reklamy w formularzu wygrywa; mailing nie zasłania reklamy z webinaru", () => {
  assert.deepEqual(attributeLeads([L({ utm_source: "ig", utm_content: "Z+formularza" })], [T({})]).map((a) => [a.ad, a.label, a.via]), [["z formularza", "Z formularza", "form"]]);
  assert.deepEqual(attributeLeads([L({ utm_source: "mailerlite", utm_content: "mail 3" })], [T({})]).map((a) => [a.ad, a.via]), [["z webinaru", "webinar"]]);
});

test("ostatni kontakt z reklamy przed zgłoszeniem, do 90 dni", () => {
  const pick = (t: Touch[]) => attributeLeads([L({})], t)[0];
  assert.equal(pick([T({}), T({ ts: "2026-12-25T12:00:00Z", utm_content: "Nowsza", via: "visit" })]).ad, "nowsza");
  assert.equal(pick([T({}), T({ ts: "2026-12-27T12:00:00Z", utm_source: "", utm_content: "" })]).ad, "z webinaru");
  assert.equal(pick([T({ ts: "2026-12-28T13:00:00Z", via: "order" })]).ad, null);
  assert.equal(pick([T({ ts: "2026-09-01T12:00:00Z" })]).ad, null);
  assert.equal(pick([T({ customer: "c2" })]).bucket, "brak źródła");
  assert.equal(attributeLeads([L({ customer: "" })], [T({ customer: "" })])[0].ad, null);
});

test("ta sama osoba w tym samym formularzu = jeden lead", () => {
  const x = (id: string, ts: string, customer: string, form_id: string) => ({ id, ts, customer, form_id });
  const r = uniqueLeads([x("2", "2026-12-02", "a", "F"), x("1", "2026-12-01", "a", "F"), x("3", "2026-12-03", "a", "G"), x("4", "2026-12-03", "", "F"), x("5", "2026-12-03", "", "F")]);
  assert.deepEqual(r.map((l) => l.id), ["1", "3", "4", "5"]);
});
