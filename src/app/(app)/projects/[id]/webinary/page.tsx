import Link from "next/link";
import { notFound } from "next/navigation";
import { ToolHeader } from "@/components/shell/ToolHeader";
import { WebinarsView } from "@/components/WebinarsView";
import { loadProject } from "@/lib/project-context";
import { webinarStats } from "@/lib/webinars";
import { adRevenue } from "@/lib/ad-revenue";
import { AdRevenueView } from "@/components/AdRevenueView";

export const dynamic = "force-dynamic";

const PERIODS = [30, 90, 365];

export default async function WebinarsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ d?: string }> }) {
  const { id } = await params;
  const { d } = await searchParams;
  if (!(await loadProject(id))) notFound();
  const days = PERIODS.includes(Number(d)) ? Number(d) : 90;
  const to = new Date().toISOString().slice(0, 10);
  const from = new Date(Date.now() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
  const [stats, revenue] = await Promise.all([webinarStats(id, days), adRevenue(id, from, to)]);
  return (
    <>
      <ToolHeader
        tool="webinary"
        projectId={id}
        actions={
          <div className="seg">
            {PERIODS.map((p) => <Link key={p} href={`?d=${p}`} className={p === days ? "on" : ""}>{p} dni</Link>)}
          </div>
        }
      />
      <AdRevenueView r={revenue} />
      <WebinarsView projectId={id} s={stats} />
    </>
  );
}
