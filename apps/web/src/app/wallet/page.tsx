import { PageShell } from "@/components/page-shell";
import { WalletClient } from "@/components/wallet-client";

export default function WalletPage() {
  return (
    <PageShell
      title="Wallet"
      highlight="& Credits"
      description="Off-chain credits (1 credit = ₹1). Top up, view escrow locks, and transaction history."
    >
      <WalletClient />
    </PageShell>
  );
}
