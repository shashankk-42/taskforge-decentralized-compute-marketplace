import Link from "next/link";
import { PageShell } from "@/components/page-shell";

export default function ForLendersPage() {
  return (
    <PageShell
      title="Earn with"
      highlight="Your GPU"
      description="List your hardware, set a per-minute rate, and accept jobs from the marketplace."
    >
      <div className="tf-card">
        <ul className="space-y-2 text-left text-slate-600">
          <li>Keep 70% of each completed job</li>
          <li>Automatic job dispatch via lender CLI</li>
          <li>Sandboxed Docker execution</li>
        </ul>
        <Link href="/lender" className="btn-primary mt-6">
          Open lender dashboard
        </Link>
      </div>
    </PageShell>
  );
}
