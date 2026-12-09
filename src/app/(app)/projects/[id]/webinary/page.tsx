import Link from "next/link";
import { notFound } from "next/navigation";
import { ToolHeader } from "@/components/shell/ToolHeader";
import { WebinarsView } from "@/components/WebinarsView";
import { loadProject } from "@/lib/project-context";
import { webinarStats } from "@/lib/webinars";

export const dynamic = "force-dynamic";

const PERIODS = [30, 90, 365];

export default async function WebinarsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ d?: string }> }) {
  const { id } = await params;
  const { d } = await searchParams;
  if (!(await loadProject(id))) notFound();
  const days = PERIODS.includes(Number(d)) ? Number(d) : 90;
  const stats = await webinarStats(id, days);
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
      <WebinarsView projectId={id} s={stats} />
    </>
  );
}
