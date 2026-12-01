import { PageShell } from "@/components/page-shell";

export default function PricingPage() {
  return (
    <PageShell
      title="Transparent"
      highlight="Pricing"
      description="Community-set per-minute rates — typically 3–10× cheaper than hyperscaler GPU clouds."
    >
      <div className="overflow-x-auto">
        <table className="pricing-table">
          <thead>
            <tr>
              <th>Tier</th>
              <th>Example GPU</th>
              <th>TaskForge (P2P)</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Budget</td>
              <td>RTX 2060</td>
              <td>₹10–20 / hr</td>
            </tr>
            <tr>
              <td>Mid</td>
              <td>RTX 3090</td>
              <td>₹30–60 / hr</td>
            </tr>
            <tr>
              <td>High</td>
              <td>RTX 4090</td>
              <td>₹49–99 / hr</td>
            </tr>
          </tbody>
        </table>
      </div>
    </PageShell>
  );
}
