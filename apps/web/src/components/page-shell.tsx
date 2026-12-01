import { PageHero } from "@/components/page-hero";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";

type PageShellProps = {
  title: string;
  highlight?: string;
  description: string;
  eyebrow?: string;
  imageSrc?: string;
  imageAlt?: string;
  children: React.ReactNode;
};

export function PageShell({
  title,
  highlight,
  description,
  eyebrow,
  imageSrc,
  imageAlt,
  children
}: PageShellProps) {
  const isDashboard = Boolean(imageSrc);

  return (
    <div className={isDashboard ? "dashboard-page tf-app-page" : "tf-app-page"}>
      <SiteHeader />
      <PageHero
        title={title}
        highlight={highlight}
        description={description}
        eyebrow={eyebrow}
        imageSrc={imageSrc}
        imageAlt={imageAlt}
      />
      <main className={isDashboard ? "container-tf py-7 sm:py-9" : "container-tf py-12"}>
        {children}
      </main>
      <SiteFooter dashboard={isDashboard} />
    </div>
  );
}
