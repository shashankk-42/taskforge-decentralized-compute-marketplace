import Link from "next/link";
import { PageShell } from "@/components/page-shell";

export default function HowItWorksPage() {
  return (
    <PageShell
      title="How"
      highlight="TaskForge Works"
      description="Borrowers submit jobs, lenders execute in Docker, escrow releases payment on completion."
    >
      <ol className="space-y-6">
        {[
          ["Borrower selects GPU", "Browse marketplace and estimate cost from per-minute pricing."],
          ["Credits locked in escrow", "Wallet balance is held until the job finishes or is refunded."],
          ["Lender executes job", "The CLI pulls pending jobs, runs training in an isolated container."],
          ["Payment split", "70% to lender, 30% platform fee on successful completion."]
        ].map(([title, body], i) => (
          <li key={title} className="tf-card flex gap-4">
            <span className="font-display text-2xl font-bold text-accent">{i + 1}</span>
            <div>
              <h3 className="font-display text-lg">{title}</h3>
              <p className="mt-1 text-slate-600">{body}</p>
            </div>
          </li>
        ))}
      </ol>
      <Link href="/borrower" className="btn-primary mt-8">
        Submit your first job
      </Link>
    </PageShell>
  );
}
