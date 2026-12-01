import { LoginClient } from "@/components/login-client";
import { PageShell } from "@/components/page-shell";

export default function AdminLoginPage() {
  return (
    <PageShell
      title="Admin"
      highlight="Sign in"
      description="Sign in to review and settle manual lender payout requests."
    >
      <LoginClient role="ADMIN" />
    </PageShell>
  );
}
