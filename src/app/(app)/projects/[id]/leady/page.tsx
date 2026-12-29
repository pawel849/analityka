import Link from "next/link";
import { notFound } from "next/navigation";
import { LeadsView } from "@/components/LeadsView";
import { ToolHeader } from "@/components/shell/ToolHeader";
import { leadSources } from "@/lib/leads";
import { loadProject } from "@/lib/project-context";

export const dynamic = "force-dynamic";

const PERIODS = [30, 90, 365];

export default async function LeadsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ d?: string; f?: string }> }) {
  const { id } = await params;
  const { d, f } = await searchParams;
  if (!(await loadProject(id))) notFound();
  const days = PERIODS.includes(Number(d)) ? Number(d) : 90;
  const form = /^\d+$/.test(f ?? "") ? f! : "";
  const to = new Date().toISOString().slice(0, 10);
  const from = new Date(Date.now() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
  const r = await leadSources(id, from, to, form);
  return (
    <>
      <ToolHeader
        tool="leady"
        projectId={id}
        actions={
          <div className="seg">
            {PERIODS.map((p) => <Link key={p} href={`?d=${p}${form ? `&f=${form}` : ""}`} className={p === days ? "on" : ""}>{p} dni</Link>)}
          </div>
        }
      />
      {r.forms.length > 1 && (
        <div className="seg" style={{ marginBottom: 12 }}>
          <Link href={`?d=${days}`} className={form ? "" : "on"}>Wszystkie formularze</Link>
          {r.forms.map((x) => <Link key={x.form_id} href={`?d=${days}&f=${x.form_id}`} className={form === x.form_id ? "on" : ""}>{x.name}</Link>)}
        </div>
      )}
      <LeadsView projectId={id} r={r} />
    </>
  );
}
