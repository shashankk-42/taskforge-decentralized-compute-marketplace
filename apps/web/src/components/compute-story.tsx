"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

const scenes = [
  { eyebrow: "COMPUTE, ON YOUR TERMS", title: <>Your next idea<br />needs a GPU.</>, copy: "On-demand compute from a network of independent GPU owners.", label: "01 / THE NETWORK" },
  { eyebrow: "PICK THE RIGHT MACHINE", title: <>Find the right<br />GPU for the job.</>, copy: "Compare available hardware, memory, and rates before you launch.", label: "02 / CHOOSE A GPU" },
  { eyebrow: "FROM UPLOAD TO EXECUTION", title: <>Your workload.<br />In motion.</>, copy: "Send a training archive or container, set your budget, and follow the run.", label: "03 / RUN THE WORKLOAD" },
  { eyebrow: "COMPUTE THAT KEEPS MOVING", title: <>Build more.<br />Wait less.</>, copy: "Start with a single job. Scale your compute as your work grows.", label: "04 / BACK TO BUILDING" },
];

export function ComputeStory() {
  const sectionRef = useRef<HTMLElement>(null);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const section = sectionRef.current;
        if (!section) return;
        const rect = section.getBoundingClientRect();
        const travel = section.offsetHeight - window.innerHeight;
        setProgress(Math.max(0, Math.min(1, -rect.top / travel)));
      });
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("scroll", update); window.removeEventListener("resize", update); };
  }, []);

  const sceneIndex = Math.min(scenes.length - 1, Math.floor(progress * scenes.length));
  const scene = scenes[sceneIndex];
  // Front-load a little camera movement so even a short wheel gesture moves the story.
  const motion = Math.pow(progress, 0.48);
  const zoom = 1.02 + motion * 0.6;
  const panX = motion * -12;
  const panY = motion * -3.2;

  return (
    <section ref={sectionRef} className="compute-story" aria-label="TaskForge compute network story">
      <div className="story-pin">
        <div className="story-photo" style={{ transform: `translate3d(${panX}%, ${panY}%, 0) scale(${zoom})` }} />
        <div className="story-vignette" />
        <div className="story-topline"><span className="story-pulse" /> INDEPENDENT GPU COMPUTE <span className="story-topline-right">BUILT FOR THE NEXT RUN</span></div>
        <div className="story-copy" key={sceneIndex}>
          <p className="story-eyebrow">{scene.eyebrow}</p>
          <h1>{scene.title}</h1>
          <p className="story-description">{scene.copy}</p>
          <div className="story-actions"><Link href="/marketplace" className="story-primary">Explore GPUs <span aria-hidden="true">↗</span></Link><Link href="/how-it-works" className="story-secondary">How it works <span aria-hidden="true">→</span></Link></div>
        </div>
        <div className="story-detail" key={`detail-${sceneIndex}`}><span className="detail-kicker">{scene.label}</span><span className="detail-title">A network of compute, ready when you are.</span><span className="detail-indicator"><i /><i /><i /><i /></span></div>
        <div className="story-bottom"><span>SCROLL TO EXPLORE <span aria-hidden="true">↓</span></span><span className="story-progress"><i style={{ transform: `scaleX(${progress})` }} /></span><span>0{sceneIndex + 1} — 04</span></div>
      </div>
    </section>
  );
}
