import { LoginClient } from "@/components/login-client";
import { PageShell } from "@/components/page-shell";

export default function BorrowerLoginPage({
  searchParams
}: {
  searchParams?: { lenderId?: string | string[] };
}) {
  const lenderId = Array.isArray(searchParams?.lenderId)
    ? searchParams.lenderId[0]
    : searchParams?.lenderId;

  return (
    <PageShell
      title="Borrower"
      highlight="Sign in"
      description="Sign in from your phone to submit a training job and follow its progress."
    >
      <LoginClient role="BORROWER" lenderId={lenderId} />
    </PageShell>
  );
}
