import Image from "next/image";
import { cn } from "@/lib/utils";

type PageHeroProps = {
  title: string;
  highlight?: string;
  description: string;
  eyebrow?: string;
  imageSrc?: string;
  imageAlt?: string;
  className?: string;
  children?: React.ReactNode;
};

export function PageHero({
  title,
  highlight,
  description,
  eyebrow,
  imageSrc,
  imageAlt,
  className,
  children
}: PageHeroProps) {
  if (imageSrc) {
    return (
      <header className={cn("pb-3 pt-6 sm:pt-8", className)}>
        <div className="container-tf">
          <div className="grid items-center gap-6 rounded-[1.75rem] border border-border bg-card p-5 shadow-sm md:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] md:p-8 lg:gap-10">
            <div className="max-w-2xl">
              {eyebrow && (
                <p className="text-xs font-bold uppercase tracking-[0.16em] text-accent">
                  {eyebrow}
                </p>
              )}
              <h1 className="mt-3 text-3xl font-bold leading-tight tracking-tight text-foreground sm:text-4xl lg:text-[2.75rem]">
                {title}{" "}
                {highlight && <span className="text-accent">{highlight}</span>}
              </h1>
              <p className="mt-3 max-w-xl text-base leading-7 text-slate-600 sm:text-lg">
                {description}
              </p>
              {children && <div className="mt-6 flex flex-wrap gap-3">{children}</div>}
            </div>
            <div className="relative aspect-[3/2] overflow-hidden rounded-2xl bg-slate-900">
              <Image
                src={imageSrc}
                alt={imageAlt || ""}
                fill
                priority
                sizes="(min-width: 768px) 42vw, 100vw"
                className="object-cover"
              />
            </div>
          </div>
        </div>
      </header>
    );
  }

  return (
    <header
      className={cn(
        "flex min-h-[40vh] flex-col items-center justify-center border-b border-cyan-500/20 bg-background px-4 pb-16 pt-28 text-center",
        className
      )}
    >
      <h1 className="font-display text-4xl font-extrabold tracking-tight text-foreground sm:text-5xl lg:text-6xl">
        {title}
        {highlight ? (
          <span className="mt-2 block text-accent" style={{ textShadow: "0 0 15px rgba(6,182,212,0.4)" }}>
            {highlight}
          </span>
        ) : null}
      </h1>
      <p className="mt-4 max-w-2xl text-lg text-slate-600">{description}</p>
      {children ? <div className="mt-8 flex flex-wrap justify-center gap-4">{children}</div> : null}
    </header>
  );
}
