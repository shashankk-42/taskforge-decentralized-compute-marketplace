import { PageShell } from "@/components/page-shell";
import { AdminPayoutsClient } from "@/components/admin-payouts-client";

export default function AdminPage() {
  return (
    <PageShell
      title="Admin"
      highlight="Console"
      description="Review manual lender payout requests and record settlement references."
    >
      <AdminPayoutsClient />
    </PageShell>
  );
}
