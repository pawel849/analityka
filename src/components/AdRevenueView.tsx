import { Megaphone } from "lucide-react";
import type { AdRevenue } from "@/lib/ad-revenue";

const int = (v: number) => String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
const zl = (v: number) => `${int(v)} zł`;

/** Reklama → wydane → zapisy → zamówienia i przychód z WooCommerce (bezpośrednio + przez webinar). */
export function AdRevenueView({ r }: { r: AdRevenue }) {
  if (!r.ads.length && !r.unattributed.length) return null;
  return (
    <section className="wb-card card">
      <header className="wb-head">
        <Megaphone size={20} />
        <h3>Reklama → przychód w sklepie</h3>
        <span className="hint">{r.from} – {r.to}</span>
      </header>
      <p className="hint">{r.method}</p>
      <div className="tbl-wrap">
        <table className="tbl">
          <thead>
            <tr><th>Reklama</th><th>Wydane</th><th>Zapisy</th><th>Zamówienia</th><th>Przychód Woo</th><th>ROAS</th><th title="Kolejne zakupy tych samych kupujących do dziś (Akademia, Storytelling, raty…)">Później</th><th>ROAS z późniejszymi</th><th>Produkty</th></tr>
          </thead>
          <tbody>
            {r.ads.map((a) => (
              <tr key={a.ad}>
                <td>{a.ad}{a.no_spend && <small className="gap-tag" title="Nazwa z UTM, której nie ma w wydatkach Meta w tym okresie"> brak w wydatkach</small>}</td>
                <td>{a.spend ? zl(a.spend) : "—"}</td>
                <td>{a.registrants ? int(a.registrants) : "—"}</td>
                <td title={`bezpośrednio: ${a.orders_direct}, przez webinar: ${a.orders_webinar}`}>{a.orders ? `${a.orders} (${a.orders_direct} bezp. / ${a.orders_webinar} web.)` : "—"}</td>
                <td>{a.revenue ? zl(a.revenue) : "—"}</td>
                <td>{a.roas == null ? "—" : a.roas.toFixed(2).replace(".", ",")}{a.low_sample && a.orders > 0 && <small className="gap-tag" title="Mniej niż 5 zamówień – wynik niepewny"> mało danych</small>}</td>
                <td title={a.later_products.map((p) => `${p.name} ×${p.n}`).join(", ")}>{a.later_orders ? `${zl(a.later_revenue)} (${a.later_orders})` : "—"}</td>
                <td><b>{a.roas_total == null ? "—" : a.roas_total.toFixed(2).replace(".", ",")}</b></td>
                <td><small>{a.products.slice(0, 4).map((p) => `${p.name} ×${p.n}`).join(", ")}</small></td>
              </tr>
            ))}
            <tr>
              <td><b>Razem reklamy</b></td><td><b>{zl(r.totals.spend)}</b></td><td></td><td><b>{r.totals.orders}</b></td><td><b>{zl(r.totals.revenue)}</b></td>
              <td><b>{r.totals.spend > 0 ? (r.totals.revenue / r.totals.spend).toFixed(2).replace(".", ",") : "—"}</b></td>
              <td><b>{zl(r.totals.later_revenue)}</b></td>
              <td><b>{r.totals.spend > 0 ? ((r.totals.revenue + r.totals.later_revenue) / r.totals.spend).toFixed(2).replace(".", ",") : "—"}</b></td><td></td>
            </tr>
          </tbody>
        </table>
      </div>
      {r.unattributed.length > 0 && (
        <>
          <h4>Zamówienia bez reklamy</h4>
          <div className="tbl-wrap">
            <table className="tbl">
              <tbody>
                {r.unattributed.map((u) => (
                  <tr key={u.bucket}><td>{u.bucket}</td><td>{u.orders} zam.</td><td>{zl(u.revenue)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
