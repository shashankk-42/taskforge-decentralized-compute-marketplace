import { LoginClient } from "@/components/login-client";
import { PageShell } from "@/components/page-shell";

export default function LenderLoginPage() {
  return (
    <PageShell
      title="Lender"
      highlight="Sign in"
      description="Sign in on the laptop that is hosting your online GPU."
    >
      <LoginClient role="LENDER" />
    </PageShell>
  );
}
