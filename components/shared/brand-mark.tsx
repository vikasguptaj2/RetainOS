import Link from "next/link";
import { cn } from "@/lib/utils/cn";

export function BrandMark({
  href = "/",
  subtitle,
  className,
}: {
  href?: string;
  subtitle?: string;
  className?: string;
}) {
  return (
    <Link
      href={href}
      className={cn("inline-flex items-center gap-2.5 group", className)}
    >
      <svg
        width="28"
        height="28"
        viewBox="0 0 28 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          x="1"
          y="1"
          width="26"
          height="26"
          rx="6"
          className="fill-accent/10 stroke-accent"
          strokeWidth="1.5"
        />
        <path
          d="M9 11.5H16.5C18.1569 11.5 19.5 12.8431 19.5 14.5C19.5 16.1569 18.1569 17.5 16.5 17.5H11"
          className="stroke-accent"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
        <path
          d="M11.5 9L9 11.5L11.5 14"
          className="stroke-accent"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="19" cy="17.5" r="2" className="fill-accent" />
      </svg>
      <span className="flex flex-col leading-none">
        <span className="text-sm font-semibold tracking-tight text-foreground">
          RetainOS
        </span>
        {subtitle ? (
          <span className="text-[11px] font-medium text-muted-foreground">
            {subtitle}
          </span>
        ) : null}
      </span>
    </Link>
  );
}
