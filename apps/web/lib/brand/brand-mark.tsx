import { useId } from "react";

/**
 * The PROTEGO logo: the wolf and the wordmark, the same on every page of
 * this app (the console, the sign-in page, the public share pages) and
 * the same as on the site and in the mobile app.
 *
 * The wolf is the design system's own drawing (assets/wolf-gradient.svg):
 * gradient stroke, with the eye. The wordmark is "PROTEGO" in Cinzel 600
 * with .3em tracking (design `.pg-wordmark`); Cinzel is loaded in
 * globals.css and is used for nothing else here.
 *
 * The line is a little heavier at the small size, so the wolf reads as
 * full in a header as it does large.
 */
export function BrandMark({ size = "md" }: { size?: "sm" | "md" }) {
  const gradientId = useId();
  const wolf = size === "sm" ? 24 : 30;
  const stroke = size === "sm" ? 4.5 : 4;

  return (
    <span className="inline-flex items-center gap-[11px]" aria-label="PROTEGO" role="img">
      <svg
        width={wolf}
        height={wolf}
        viewBox="0 0 100 100"
        fill="none"
        strokeWidth={stroke}
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="100" y2="100">
            <stop offset="0" stopColor="var(--gold-pale)" />
            <stop offset=".5" stopColor="var(--gold-hi)" />
            <stop offset="1" stopColor="var(--gold)" />
          </linearGradient>
        </defs>
        <path
          d="M18 62 C14 46 22 30 38 24 C46 21 50 15 51 10 C55 16 54 21 52 24 C62 22 74 26 80 36 C84 43 84 50 82 55 L70 50 C72 46 70 41 65 39 C69 45 68 50 64 53 L50 46 C53 54 50 60 44 62 L34 56 C36 62 33 67 28 68 L18 62 Z"
          stroke={`url(#${gradientId})`}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <path
          d="M22 68 C34 78 56 80 70 72 C76 68 80 62 82 55"
          stroke={`url(#${gradientId})`}
          strokeLinecap="round"
        />
        <circle cx="42" cy="34" r="2.6" fill="var(--gold-hi)" />
      </svg>
      <span
        aria-hidden="true"
        className={
          size === "sm"
            ? "text-[14px] font-semibold tracking-[0.3em] text-[var(--gold-hi)]"
            : "text-[19px] font-semibold tracking-[0.3em] text-[var(--gold-hi)]"
        }
        style={{ fontFamily: "var(--font-display)" }}
      >
        PROTEGO
      </span>
    </span>
  );
}
