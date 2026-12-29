import Link from "next/link";
import { ClipboardList, Megaphone, Plug } from "lucide-react";
import type { LeadSources } from "@/lib/leads";
import type { LeadVia } from "@/lib/lead-attribution";

const int = (v: number) => String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
const zl = (v: number) => `${int(v)} zł`;
const VIA: Record<LeadVia, string> = { form: "UTM w formularzu", webinar: "zapis na webinar", order: "wcześniejsze zamówienie", visit: "wejście na stronę" };

/** Reklama → leady z formularzy Jotform → zakupy po zgłoszeniu. */
export function LeadsView({ projectId, r }: { projectId: string; r: LeadSources }) {
  if (!r.connected && !r.forms.length)
    return (
      <div className="wb-empty card">
        <Plug size={28} />
        <b>Brak danych z Jotform</b>
        <Link className="btn primary" href={`/projects/${projectId}/dane?s=api`}>Podłącz Jotform</Link>
      </div>
    );
  if (!r.totals.leads) return <p className="hint">Brak zgłoszeń w okresie {r.from} – {r.to}.</p>;
  return (
    <div className="wb">
      <section className="wb-card card">
        <header className="wb-head">
          <Megaphone size={20} />
          <h3>Reklama → leady</h3>
          <span className="hint">{r.from} – {r.to} · z reklamy {r.totals.attributed} z {r.totals.leads}</span>
        </header>
        <p className="hint">{r.method}</p>
        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              <tr><th>Reklama</th><th>Leady</th><th>Wydane</th><th>Koszt leada</th><th>Skąd wiadomo</th><th>Kupili później</th><th>Przychód</th><th>Formularz</th></tr>
            </thead>
            <tbody>
              {r.ads.map((a) => (
                <tr key={a.ad}>
                  <td>{a.ad}</td>
                  <td><b>{a.leads}</b></td>
                  <td>{a.spend ? zl(a.spend) : <small className="gap-tag" title="Tej nazwy nie ma w wydatkach Meta w tym okresie">brak w wydatkach</small>}</td>
                  <td>{a.cpl == null ? "—" : zl(a.cpl)}</td>
                  <td><small>{(Object.keys(VIA) as LeadVia[]).filter((v) => a.via[v]).map((v) => `${VIA[v]}: ${a.via[v]}`).join(", ")}</small></td>
                  <td>{a.buyers || "—"}</td>
                  <td>{a.revenue ? zl(a.revenue) : "—"}</td>
                  <td><small>{a.forms.map((f) => `${f.name} ×${f.n}`).join(", ")}</small></td>
                </tr>
              ))}
              {r.unattributed.map((u) => (
                <tr key={u.bucket}><td>Bez reklamy – {u.bucket}</td><td><b>{u.leads}</b></td><td colSpan={6}></td></tr>
              ))}
            </tbody>
          </table>
        </div>
        {r.ads_without_leads.count > 0 && <p className="hint">Reklamy bez leadów: {r.ads_without_leads.count}, wydane {zl(r.ads_without_leads.spend)}.</p>}
      </section>
      <section className="wb-card card">
        <header className="wb-head"><ClipboardList size={20} /><h3>Zgłoszenia</h3></header>
        <div className="tbl-wrap">
          <table className="tbl">
            <thead><tr><th>Data</th><th>Formularz</th><th>Reklama</th><th>Skąd wiadomo</th><th>Kupił później</th><th></th></tr></thead>
            <tbody>
              {r.leads.map((l) => (
                <tr key={l.id}>
                  <td>{l.ts.slice(0, 10)}</td>
                  <td>{l.form}</td>
                  <td>{l.ad ?? <small className="gap-tag">{l.source}</small>}</td>
                  <td>{l.via ? VIA[l.via] : "—"}</td>
                  <td title={l.bought.join(", ")}>{l.revenue ? zl(l.revenue) : "—"}</td>
                  <td><a href={`https://form.jotform.com/inbox/${l.form_id}/${l.id}`} target="_blank" rel="noreferrer">Otwórz w Jotform</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
