import { PageShell } from "@/components/page-shell";
import { PendingJobsClient } from "@/components/pending-jobs-client";

export default function PendingJobsPage() {
  return (
    <PageShell
      title="Lender"
      highlight="Operations Dashboard"
      eyebrow="Lender operations"
      description="Monitor your TaskForge agent and manage pending, active, and completed GPU jobs."
      imageSrc="/images/lender-gpu-workstation.png"
      imageAlt="High-performance GPU workstation in a developer studio"
    >
      <PendingJobsClient />
    </PageShell>
  );
}
