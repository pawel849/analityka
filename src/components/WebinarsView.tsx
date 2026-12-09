import Link from "next/link";
import { Clock, MonitorPlay, Plug, ShoppingCart, UserPlus, Users } from "lucide-react";
import { BUY_WINDOW_DAYS, type WebinarStats } from "@/lib/webinars";

const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "—");
const int = (v: number) => String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
const zl = (v: number) => `${int(v)} zł`;
const min = (v: number | null) => (v == null ? "—" : `${Math.round(v)} min`);

/** Webinary: lejek zapis → na żywo → zakup dla każdego webinaru + źródła zapisów (UTM). */
export function WebinarsView({ projectId, s }: { projectId: string; s: WebinarStats }) {
  if (!s.hasRegistrants)
    return (
      <div className="wb-empty card">
        <Plug size={28} />
        <b>Brak danych z WebinarJam</b>
        <Link className="btn primary" href={`/projects/${projectId}/dane?s=api`}>Podłącz WebinarJam</Link>
      </div>
    );
  return (
    <div className="wb">
      {!s.webinars.length && <p className="hint">Brak webinarów w ostatnich {s.days} dniach.</p>}
      {s.webinars.map((w) => {
        const steps = [
          { icon: UserPlus, label: "Zapisani", v: w.registrants },
          { icon: Users, label: "Na żywo", v: w.attended_live },
          { icon: ShoppingCart, label: s.hasShopOrders ? `Kupili (sklep, ${BUY_WINDOW_DAYS} dni)` : "Kupili (WebinarJam)", v: s.hasShopOrders ? w.shop_buyers : w.wj_buyers },
        ];
        return (
          <section key={`${w.product}-${w.webinar_id}`} className="wb-card card">
            <header className="wb-head">
              <MonitorPlay size={20} />
              <h3>{w.name || `Webinar ${w.webinar_id}`}</h3>
              <span className="badge">{w.product === "everwebinar" ? "EverWebinar" : "WebinarJam"}</span>
              {w.first_event && <span className="hint">{w.first_event === w.last_event ? w.first_event : `${w.first_event} – ${w.last_event}`}</span>}
            </header>
            <div className="wb-funnel">
              {steps.map((x, i) => (
                <div key={x.label} className="wb-step">
                  <div className="wb-bar"><i style={{ width: `${w.registrants ? Math.max(2, (x.v / w.registrants) * 100) : 0}%` }} /></div>
                  <span className="wb-l"><x.icon size={15} /> {x.label}</span>
                  <b>{int(x.v)}</b>
                  {i > 0 && <em>{pct(x.v, steps[i - 1].v)}</em>}
                </div>
              ))}
            </div>
            <div className="wb-tiles">
              <div><Clock size={16} /><span>Śr. czas na żywo</span><b>{min(w.avg_live_min)}</b></div>
              <div><MonitorPlay size={16} /><span>Powtórka</span><b>{int(w.attended_replay)}</b><small>{min(w.avg_replay_min)}</small></div>
              <div><ShoppingCart size={16} /><span>Zakupy wg WebinarJam</span><b>{int(w.wj_buyers)}</b><small>{zl(w.wj_revenue)}</small></div>
              <div><ShoppingCart size={16} /><span>Zakupy w sklepie</span>{s.hasShopOrders ? <><b>{int(w.shop_buyers)}</b><small>{zl(w.shop_revenue)} brutto</small></> : <b className="gap-tag">brak danych</b>}</div>
            </div>
          </section>
        );
      })}
      {s.utm.length > 0 && (
        <section className="wb-card card">
          <header className="wb-head"><UserPlus size={20} /><h3>Skąd zapisy (UTM)</h3></header>
          <div className="wb-utm">
            {s.utm.map((u) => (
              <div key={`${u.source}|${u.medium}`} className="wb-utm-row">
                <span>{u.source}{u.medium && <small> / {u.medium}</small>}</span>
                <div className="wb-bar"><i style={{ width: `${(u.registrants / Math.max(1, s.utm[0].registrants)) * 100}%` }} /></div>
                <b>{int(u.registrants)}</b>
                <em title="obecni na żywo">{pct(u.attended_live, u.registrants)} na żywo</em>
                <em title="kupili w sklepie">{s.hasShopOrders ? `${int(u.shop_buyers)} kupiło` : "—"}</em>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
