import Link from "next/link";

export function SiteFooter({ dashboard = false }: { dashboard?: boolean }) {
  return (
    <footer
      className={
        dashboard
          ? "border-t border-white/10 bg-[#171e20] px-4 py-10 text-center text-sm text-slate-300 sm:px-8"
          : "border-t border-cyan-500/30 bg-black px-4 py-10 text-center text-sm text-slate-300 sm:px-8"
      }
    >
      <div className="container-tf flex flex-col items-center gap-4">
        <p className="font-display text-lg text-accent">TaskForge</p>
        <p>Decentralized GPU marketplace for AI developers in India.</p>
        <div className="flex flex-wrap justify-center gap-4">
          <Link href="/marketplace" className="hover:text-accent">
            Marketplace
          </Link>
          <Link href="/pricing" className="hover:text-accent">
            Pricing
          </Link>
          <Link href="/for-lenders" className="hover:text-accent">
            For Lenders
          </Link>
          <Link href="/admin" className="hover:text-accent">
            Admin
          </Link>
        </div>
        <p className="text-slate-500">© {new Date().getFullYear()} TaskForge. All rights reserved.</p>
      </div>
    </footer>
  );
}
