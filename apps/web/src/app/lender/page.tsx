import { PageShell } from "@/components/page-shell";
import { LenderDashboardClient } from "@/components/lender-dashboard-client";

export default function LenderDashboard() {
  return (
    <PageShell
      title="Lender"
      highlight="Dashboard"
      eyebrow="Lender finances"
      description="Track your GPU agent, personal earnings, withdrawable balance, and payout activity."
      imageSrc="/images/lender-gpu-workstation.png"
      imageAlt="High-performance GPU workstation in a developer studio"
    >
      <LenderDashboardClient />
    </PageShell>
  );
}
