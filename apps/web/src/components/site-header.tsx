"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";

const links = [
  { href: "/marketplace", label: "Marketplace" },
  { href: "/how-it-works", label: "How it works" },
  { href: "/for-lenders", label: "For lenders" },
] as const;

export function SiteHeader() {
  const pathname = usePathname();
  return (
    <nav className="tf-nav">
      <div className="tf-nav-inner">
        <Link href="/" aria-label="TaskForge home" className="tf-brand"><Image src="/images/taskforge-logo-light-transparent.png" alt="TaskForge" width={220} height={56} priority /></Link>
        <div className="tf-nav-links">{links.map(link => <Link key={link.href} href={link.href} aria-current={pathname === link.href ? "page" : undefined}>{link.label}</Link>)}</div>
        <div className="tf-nav-actions"><Link href="/login/borrower" className="nav-signin">Sign in</Link><Link href="/marketplace" className="nav-cta">Find a GPU <span aria-hidden="true">↗</span></Link></div>
      </div>
    </nav>
  );
}
