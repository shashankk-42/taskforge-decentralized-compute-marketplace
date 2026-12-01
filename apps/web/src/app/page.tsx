import Link from "next/link";
import Image from "next/image";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { ComputeStory } from "@/components/compute-story";

const steps = [
  ["01", "Choose a machine", "Compare community GPUs by VRAM, availability, and hourly rate."],
  ["02", "Send your workload", "Bring a training archive or container and set a clear budget."],
  ["03", "Track the run", "Follow job status and spend while your workload runs."],
];

export default function LandingPage() {
  return (
    <main className="tf-home">
      <SiteHeader />
      <ComputeStory />

      <section className="home-intro" id="network">
        <div className="home-wrap intro-grid">
          <div>
            <p className="eyebrow"><span className="eyebrow-dot" /> COMPUTE, WITHOUT THE CLOUD BILL</p>
            <h2>Serious GPU power.<br /><span>Shared by real people.</span></h2>
          </div>
          <p className="intro-copy">TaskForge connects people who need GPU time with people who have it to share. Browse the network, choose the machine that fits, and keep your workload moving.</p>
        </div>
        <div className="home-wrap image-feature">
          <Image src="/images/lender-gpu-workstation.png" alt="A GPU workstation available to the TaskForge network" fill sizes="(max-width: 900px) 100vw, 1200px" className="feature-image" />
          <div className="feature-shade" />
          <div className="feature-caption"><span>THE OTHER SIDE OF THE NETWORK</span><strong>Turn idle GPUs into useful compute.</strong></div>
          <Link href="/for-lenders" className="feature-link">Explore lending <span aria-hidden="true">↗</span></Link>
        </div>
      </section>

      <section className="home-process" id="how-it-works">
        <div className="home-wrap">
          <div className="process-heading"><p className="eyebrow">A CLEAR PATH FROM IDEA TO GPU</p><h2>Bring the workload.<br /><span>We’ll find it a machine.</span></h2><Link href="/how-it-works" className="text-link">See how it works <span aria-hidden="true">↗</span></Link></div>
          <ol className="process-list">
            {steps.map(([number, title, body]) => <li key={number}><span className="step-number">{number}</span><div><h3>{title}</h3><p>{body}</p></div><span className="step-arrow" aria-hidden="true">↗</span></li>)}
          </ol>
        </div>
      </section>

      <section className="home-cta">
        <div className="home-wrap cta-panel"><div><p className="eyebrow">YOUR NEXT RUN STARTS HERE</p><h2>Put your workload<br />on the network.</h2></div><Link href="/marketplace" className="cta-button">Browse GPUs <span aria-hidden="true">↗</span></Link><span className="cta-mark" aria-hidden="true">TF</span></div>
      </section>
      <SiteFooter />
    </main>
  );
}
