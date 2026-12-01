import { PageShell } from "@/components/page-shell";
import { BorrowerClient } from "@/components/borrower-client";

export default function BorrowerDashboard() {
  return (
    <PageShell
      title="Submit"
      highlight="Training Job"
      eyebrow="Borrower workspace"
      description="Upload your ML workload, lock credits in escrow, and track job status in real time."
      imageSrc="/images/borrower-compute-workload.png"
      imageAlt="GPU server racks in a quiet compute room"
    >
      <BorrowerClient />
    </PageShell>
  );
}
