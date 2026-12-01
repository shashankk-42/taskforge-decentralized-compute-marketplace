import { PageShell } from "@/components/page-shell";
import { MarketplaceClient } from "@/components/marketplace-client";

export default function MarketplacePage() {
  return (
    <PageShell
      title="GPU"
      highlight="Marketplace"
      description="Browse community GPUs by model, VRAM, RAM, OS, and availability."
    >
      <MarketplaceClient />
    </PageShell>
  );
}
