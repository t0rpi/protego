import type { ReactNode } from "react";
import { SHARE_TEXT } from "./share-labels";

export interface SharedPosition {
  lat: number;
  lng: number;
  recorded_at: string;
}

/** A position older than this is said to be old, in words. */
const STALE_AFTER_MINUTES = 2;

export function ShareShell({ children, failed = false }: { children: ReactNode; failed?: boolean }) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-col gap-5 px-5 py-10">
      <p className="text-base font-bold tracking-[0.25em] text-[var(--gold)]">PROTEGO</p>
      {children}
      {failed ? <p className="text-xs text-[var(--warn)]">{SHARE_TEXT.loadFailed}</p> : null}
      <p className="mt-4 border-t border-[var(--border)] pt-4 text-xs text-[var(--text-secondary)]">
        {SHARE_TEXT.disclaimer}
      </p>
    </main>
  );
}

/** Loading, invalid link, ended share: one sentence, nothing else to show. */
export function ShareMessage({ text, failed = false }: { text: string; failed?: boolean }) {
  return (
    <ShareShell failed={failed}>
      <p className="text-sm text-[var(--text-secondary)]">{text}</p>
    </ShareShell>
  );
}

export function ShareHeading({ eyebrow, name }: { eyebrow: string; name: string }) {
  return (
    <header>
      <h1 className="text-2xl font-bold text-[var(--text-primary)]">{name}</h1>
      <p className="mt-1 text-sm text-[var(--text-secondary)]">{eyebrow}</p>
    </header>
  );
}

export function ShareCard({
  tone = "plain",
  title,
  children,
}: {
  tone?: "plain" | "gold" | "ok" | "warn" | "danger";
  title: string;
  children?: ReactNode;
}) {
  const border =
    tone === "danger"
      ? "border-[var(--danger)]"
      : tone === "warn"
        ? "border-[var(--warn)]"
        : tone === "gold"
          ? "border-[var(--border-gold)]"
          : tone === "ok"
            ? "border-[var(--ok)]"
            : "border-[var(--border)]";
  const titleColor =
    tone === "danger"
      ? "text-[var(--danger)]"
      : tone === "warn"
        ? "text-[var(--warn)]"
        : tone === "gold"
          ? "text-[var(--gold)]"
          : tone === "ok"
            ? "text-[var(--ok)]"
            : "text-[var(--text-primary)]";
  return (
    <section className={`rounded-lg border ${border} bg-[var(--surface-card)] p-4`}>
      <h2 className={`text-base font-bold ${titleColor}`}>{title}</h2>
      {children ? <div className="mt-1 text-sm text-[var(--text-secondary)]">{children}</div> : null}
    </section>
  );
}

/**
 * The last position the server holds, with its time and a link that
 * opens it on a real map. The link carries `noreferrer`, so the map
 * site is not told the address of this page (which contains the token).
 */
export function SharePosition({
  label,
  emptyText,
  position,
  now = new Date(),
}: {
  label: string;
  emptyText: string;
  position: SharedPosition | null | undefined;
  now?: Date;
}) {
  if (!position) {
    return (
      <section className="rounded-lg border border-[var(--border)] bg-[var(--surface-card)] p-4">
        <p className="text-xs font-bold uppercase tracking-wide text-[var(--text-secondary)]">{label}</p>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">{emptyText}</p>
      </section>
    );
  }

  const recordedAt = new Date(position.recorded_at);
  const time = recordedAt.toLocaleTimeString("ro-RO", { hour: "2-digit", minute: "2-digit" });
  const minutesOld = Math.max(0, Math.floor((now.getTime() - recordedAt.getTime()) / 60000));
  const mapUrl = `https://www.google.com/maps?q=${position.lat},${position.lng}`;

  return (
    <section className="rounded-lg border border-[var(--border)] bg-[var(--surface-card)] p-4">
      <p className="text-xs font-bold uppercase tracking-wide text-[var(--text-secondary)]">{label}</p>
      <p className="mt-1 text-sm text-[var(--text-primary)]">{SHARE_TEXT.positionAt(time)}</p>
      {minutesOld >= STALE_AFTER_MINUTES ? (
        <p className="mt-1 text-sm text-[var(--warn)]">{SHARE_TEXT.positionStale(minutesOld)}</p>
      ) : null}
      <a
        href={mapUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-3 inline-block rounded-md bg-[var(--gold)] px-4 py-2 text-sm font-bold text-[#161307]"
      >
        {SHARE_TEXT.openMap}
      </a>
      <p className="mt-3 text-xs text-[var(--text-tertiary)]">
        {position.lat.toFixed(5)}, {position.lng.toFixed(5)} · {SHARE_TEXT.refreshNote}
      </p>
    </section>
  );
}
