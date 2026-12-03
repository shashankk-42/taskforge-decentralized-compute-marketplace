import Link from "next/link";
import type { MarketplaceLender } from "@/lib/api";
import { cn } from "@/lib/utils";

type GpuInstanceCardProps = {
  lender: MarketplaceLender;
};

const statusStyles: Record<string, string> = {
  online: "bg-emerald-500",
  busy: "bg-amber-500",
  offline: "bg-slate-400"
};

export function GpuInstanceCard({ lender }: GpuInstanceCardProps) {
  const statusClass = statusStyles[lender.status] ?? statusStyles.offline;
  const pricePerHour = (lender.pricePerMinute * 60).toFixed(0);

  return (
    <article className="tf-card flex flex-col gap-4 transition hover:-translate-y-1 hover:shadow-xl">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-xl text-foreground">{lender.gpu}</h3>
          <p className="text-sm text-slate-500">CUDA {lender.cudaVersion}</p>
        </div>
        <div className="flex items-center gap-2 rounded-full border border-border px-3 py-1 text-sm capitalize">
          <span className={cn("h-2 w-2 rounded-full", statusClass)} />
          {lender.status}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <div>
          <p className="text-slate-500">VRAM</p>
          <p className="font-semibold">{lender.vram} GB</p>
        </div>
        <div>
          <p className="text-slate-500">RAM</p>
          <p className="font-semibold">{lender.ram ?? "—"} GB</p>
        </div>
        <div>
          <p className="text-slate-500">CPU</p>
          <p className="font-semibold truncate">{lender.cpu}</p>
        </div>
        <div>
          <p className="text-slate-500">OS</p>
          <p className="font-semibold">{lender.os}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <div className="flex flex-wrap gap-4 text-sm">
          <span>
            ⭐ <strong>{lender.rating.toFixed(1)}</strong>
          </span>
          <span className="text-slate-600">{lender.jobsCompleted} jobs</span>
          <span className="font-semibold text-accent">
            ₹{lender.pricePerMinute}/min · ~₹{pricePerHour}/hr
          </span>
        </div>
        {lender.status === "online" ? (
          <Link
            href={`/login/borrower?lenderId=${encodeURIComponent(lender.id)}`}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-bold text-slate-900 shadow-glow transition hover:-translate-y-0.5"
          >
            Rent GPU
          </Link>
        ) : (
          <span className="rounded-lg bg-slate-200 px-4 py-2 text-sm font-bold text-slate-500">
            Unavailable
          </span>
        )}
      </div>
    </article>
  );
}
