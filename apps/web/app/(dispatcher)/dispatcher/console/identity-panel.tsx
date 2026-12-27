"use client";

import { useCallback, useEffect, useState } from "react";
import {
  IDENTITY_REFUSAL_REASONS,
  hasFirstAndFamilyName,
  normalizePersonName,
} from "@protego/domain";
import { createClient } from "../../../../lib/supabase/client";

/**
 * "Identități": the identity check of a client (PRD §7). The client
 * sends, from the app, a photo of the identity card and a photo of
 * their face; a dispatcher looks at the two here and approves or
 * refuses (review_identity_verification on the server, which also
 * writes who decided and when). Nothing is compared by a program.
 *
 * The rules of this screen:
 *  - the photos are private. They are fetched only when the dispatcher
 *    asks for them, through links that stop working after two minutes,
 *    and they leave the screen once a decision is made;
 *  - approving needs a name on the account, the one on the card: the
 *    agent looks for the client by that name, and after the approval
 *    the client can no longer change it;
 *  - refusing needs a reason, and the client reads it in the app.
 */

/** How long a link to a photo works. */
const PHOTO_LINK_SECONDS = 120;
const OTHER_REASON = "other";
const OTHER_REASON_MIN = 10;

interface RequestRow {
  id: string;
  userId: string;
  idCardPath: string;
  selfiePath: string;
  status: "pending" | "approved" | "rejected";
  createdAt: string;
  reviewedAt: string | null;
  reviewerNote: string | null;
  clientName: string | null;
  reviewerName: string | null;
}

function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString("ro-RO", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    // Romania's hour, whatever the computer in the dispatch room is set to.
    timeZone: "Europe/Bucharest",
  });
}

/** A client with no name yet is still told apart from the next one. */
function clientLabel(row: RequestRow): string {
  return row.clientName?.trim() || `Client fără nume · ${row.userId.slice(0, 8)}`;
}

export function IdentityTab({ onChanged }: { onChanged?: () => void }) {
  const [rows, setRows] = useState<RequestRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // The one request whose photos are on the screen.
  const [open, setOpen] = useState<{ id: string; idCard: string; selfie: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ id: string; text: string } | null>(null);
  const [nameDraft, setNameDraft] = useState<{ id: string; value: string } | null>(null);
  const [refusing, setRefusing] = useState<{ id: string; reason: string; other: string } | null>(
    null
  );

  const load = useCallback(async () => {
    const supabase = createClient();
    const columns =
      "id, user_id, id_card_path, selfie_path, status, created_at, reviewed_at, reviewer_note, reviewed_by";
    const [waiting, decided] = await Promise.all([
      supabase
        .from("identity_verifications")
        .select(columns)
        .eq("status", "pending")
        .order("created_at", { ascending: true }),
      supabase
        .from("identity_verifications")
        .select(columns)
        .neq("status", "pending")
        .order("reviewed_at", { ascending: false })
        .limit(20),
    ]);
    if (waiting.error || decided.error) {
      setLoadError("Lista nu a putut fi citită. Verifică internetul și reîncarcă pagina.");
      return;
    }
    const all = [...(waiting.data ?? []), ...(decided.data ?? [])];
    const ids = Array.from(
      new Set(all.flatMap((r) => [r.user_id, r.reviewed_by]).filter((v): v is string => Boolean(v)))
    );
    const names = new Map<string, string | null>();
    if (ids.length > 0) {
      const { data: people } = await supabase
        .from("profiles")
        .select("id, full_name")
        .in("id", ids);
      for (const person of people ?? []) names.set(person.id, person.full_name);
    }
    setLoadError(null);
    setRows(
      all.map((r) => ({
        id: r.id,
        userId: r.user_id,
        idCardPath: r.id_card_path,
        selfiePath: r.selfie_path,
        status: r.status,
        createdAt: r.created_at,
        reviewedAt: r.reviewed_at,
        reviewerNote: r.reviewer_note,
        clientName: names.get(r.user_id) ?? null,
        reviewerName: r.reviewed_by ? (names.get(r.reviewed_by) ?? null) : null,
      }))
    );
  }, []);

  useEffect(() => {
    const first = setTimeout(load, 0);
    const interval = setInterval(load, 30000);
    return () => {
      clearTimeout(first);
      clearInterval(interval);
    };
  }, [load]);

  async function showPhotos(row: RequestRow) {
    setRowError(null);
    setBusyId(row.id);
    const { data, error } = await createClient()
      .storage.from("identity-documents")
      .createSignedUrls([row.idCardPath, row.selfiePath], PHOTO_LINK_SECONDS);
    setBusyId(null);
    const idCard = data?.find((entry) => entry.path === row.idCardPath)?.signedUrl;
    const selfie = data?.find((entry) => entry.path === row.selfiePath)?.signedUrl;
    if (error || !idCard || !selfie) {
      setRowError({ id: row.id, text: "Fotografiile nu au putut fi deschise. Încearcă din nou." });
      return;
    }
    setOpen({ id: row.id, idCard, selfie });
  }

  async function saveName(row: RequestRow) {
    if (!nameDraft || nameDraft.id !== row.id) return;
    const name = normalizePersonName(nameDraft.value);
    if (!name || !hasFirstAndFamilyName(name)) {
      setRowError({
        id: row.id,
        text: "Scrie prenumele și numele de pe act, de exemplu Ana Popescu.",
      });
      return;
    }
    setRowError(null);
    setBusyId(row.id);
    const { error } = await createClient().rpc("set_person_name", {
      p_user_id: row.userId,
      p_full_name: name,
    });
    setBusyId(null);
    if (error) {
      setRowError({ id: row.id, text: "Numele nu a putut fi salvat. Încearcă din nou." });
      return;
    }
    setNameDraft(null);
    await load();
  }

  async function decide(row: RequestRow, decision: "approved" | "rejected", note: string | null) {
    setRowError(null);
    setBusyId(row.id);
    const { error } = await createClient().rpc("review_identity_verification", {
      p_verification_id: row.id,
      p_decision: decision,
      ...(note ? { p_note: note } : {}),
    });
    setBusyId(null);
    if (error) {
      setRowError({ id: row.id, text: "Hotărârea nu a putut fi salvată. Încearcă din nou." });
      return;
    }
    // The photos leave the screen with the decision.
    setOpen(null);
    setRefusing(null);
    setNotice(
      decision === "approved"
        ? `Identitate aprobată: ${clientLabel(row)}. Clientul poate rezerva.`
        : `Fotografii refuzate: ${clientLabel(row)}. Clientul vede motivul în aplicație și le poate face din nou.`
    );
    await load();
    onChanged?.();
  }

  if (loadError) {
    return (
      <p role="alert" className="text-sm text-[var(--danger)]">
        {loadError}
      </p>
    );
  }
  if (rows === null) return <p className="text-sm text-[var(--text-secondary)]">Se încarcă…</p>;

  const waiting = rows.filter((row) => row.status === "pending");
  const decided = rows.filter((row) => row.status !== "pending");

  return (
    <div className="flex flex-col gap-8">
      {notice ? (
        <p role="status" className="text-sm text-[var(--gold)]">
          {notice}
        </p>
      ) : null}

      <section aria-label="Identități de verificat" className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">De verificat</h2>
        {waiting.length === 0 ? (
          <p className="text-sm text-[var(--text-secondary)]">Nicio identitate nu așteaptă acum.</p>
        ) : (
          <ul className="flex flex-col gap-4">
            {waiting.map((row) => {
              const shown = open?.id === row.id ? open : null;
              const typedName = row.clientName?.trim() ?? "";
              // The name on the card: a first name and a family name.
              const hasName = hasFirstAndFamilyName(typedName);
              const busy = busyId === row.id;
              const draft = nameDraft?.id === row.id ? nameDraft : null;
              const refusal = refusing?.id === row.id ? refusing : null;
              const refusalNote = refusal
                ? refusal.reason === OTHER_REASON
                  ? refusal.other.trim()
                  : refusal.reason
                : "";
              const refusalReady =
                refusal !== null &&
                (refusal.reason === OTHER_REASON
                  ? refusalNote.length >= OTHER_REASON_MIN
                  : refusalNote.length > 0);
              return (
                <li
                  key={row.id}
                  className="flex flex-col gap-3 rounded-md border border-[var(--border)] p-4"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="font-semibold">{clientLabel(row)}</p>
                    <p className="text-sm text-[var(--text-secondary)]">
                      trimise la {formatWhen(row.createdAt)}
                    </p>
                  </div>

                  {shown ? (
                    <>
                      <div className="grid gap-3 md:grid-cols-2">
                        <figure className="flex flex-col gap-1">
                          <figcaption className="text-sm text-[var(--text-secondary)]">
                            Actul de identitate
                          </figcaption>
                          {/* A private photo behind a link that expires: not something to hand to an image optimiser. */}
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={shown.idCard}
                            alt={`Actul de identitate trimis de ${clientLabel(row)}`}
                            referrerPolicy="no-referrer"
                            className="max-h-[420px] w-full rounded-md border border-[var(--border)] object-contain"
                          />
                        </figure>
                        <figure className="flex flex-col gap-1">
                          <figcaption className="text-sm text-[var(--text-secondary)]">
                            Fotografia clientului
                          </figcaption>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={shown.selfie}
                            alt={`Fotografia trimisă de ${clientLabel(row)}`}
                            referrerPolicy="no-referrer"
                            className="max-h-[420px] w-full rounded-md border border-[var(--border)] object-contain"
                          />
                        </figure>
                      </div>
                      <p className="text-sm text-[var(--text-secondary)]">
                        Uită-te dacă actul se vede întreg și clar, dacă e în termen și dacă persoana
                        din fotografie e cea din act. Nu copia și nu trimite mai departe
                        fotografiile.
                      </p>

                      <div className="flex flex-col gap-2">
                        <p className="text-sm">
                          Nume în cont:{" "}
                          <span className="font-semibold">{typedName || "nu are nume trecut"}</span>
                        </p>
                        {draft ? (
                          <div className="flex flex-wrap items-end gap-2">
                            <label className="flex flex-col gap-1 text-sm">
                              Numele de pe act
                              <input
                                value={draft.value}
                                onChange={(event) =>
                                  setNameDraft({ id: row.id, value: event.target.value })
                                }
                                maxLength={80}
                                className="w-72 rounded border border-[var(--border)] bg-[var(--surface-card)] px-2 py-1"
                              />
                            </label>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => saveName(row)}
                              className="rounded-md border border-[var(--border)] px-2 py-1 text-sm"
                            >
                              Salvează numele
                            </button>
                            <button
                              type="button"
                              onClick={() => setNameDraft(null)}
                              className="px-2 py-1 text-sm text-[var(--text-secondary)]"
                            >
                              Renunță
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              setNameDraft({ id: row.id, value: row.clientName ?? "" })
                            }
                            aria-label={`${typedName ? "Corectează numele" : "Scrie numele"}: ${clientLabel(row)}`}
                            className="self-start rounded-md border border-[var(--border)] px-2 py-1 text-sm"
                          >
                            {typedName ? "Corectează numele după act" : "Scrie numele de pe act"}
                          </button>
                        )}
                        {hasName ? null : (
                          <p className="text-sm text-[var(--text-secondary)]">
                            Fără prenume și nume nu se poate aproba: agentul îl caută pe client după
                            nume.
                          </p>
                        )}
                      </div>

                      {refusal ? (
                        <fieldset className="flex flex-col gap-2 rounded-md border border-[var(--border)] p-3">
                          <legend className="px-1 text-sm font-semibold">
                            De ce refuzi? Clientul citește motivul.
                          </legend>
                          {[...IDENTITY_REFUSAL_REASONS, OTHER_REASON].map((reason) => (
                            <label key={reason} className="flex items-center gap-2 text-sm">
                              <input
                                type="radio"
                                name={`refusal-${row.id}`}
                                checked={refusal.reason === reason}
                                onChange={() => setRefusing({ ...refusal, reason })}
                              />
                              {reason === OTHER_REASON ? "Alt motiv" : reason}
                            </label>
                          ))}
                          {refusal.reason === OTHER_REASON ? (
                            <label className="flex flex-col gap-1 text-sm">
                              Scrie motivul, pe înțelesul clientului
                              <textarea
                                value={refusal.other}
                                onChange={(event) =>
                                  setRefusing({ ...refusal, other: event.target.value })
                                }
                                maxLength={200}
                                rows={2}
                                className="w-full rounded border border-[var(--border)] bg-[var(--surface-card)] px-2 py-1 text-sm"
                              />
                            </label>
                          ) : null}
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={busy || !refusalReady}
                              onClick={() => decide(row, "rejected", refusalNote)}
                              className="rounded-md border border-[var(--danger)] px-3 py-1 text-sm font-semibold disabled:opacity-40"
                            >
                              Refuză fotografiile
                            </button>
                            <button
                              type="button"
                              onClick={() => setRefusing(null)}
                              className="px-2 py-1 text-sm text-[var(--text-secondary)]"
                            >
                              Renunță
                            </button>
                          </div>
                        </fieldset>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={busy || !hasName}
                            onClick={() => decide(row, "approved", null)}
                            aria-label={`Aprobă identitatea: ${clientLabel(row)}`}
                            className="rounded-md bg-[var(--gold)] px-3 py-1 text-sm font-semibold text-[var(--text-on-gold)] disabled:opacity-40"
                          >
                            Aprobă identitatea
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setRefusing({ id: row.id, reason: "", other: "" })}
                            aria-label={`Refuză fotografiile: ${clientLabel(row)}`}
                            className="rounded-md border border-[var(--border)] px-3 py-1 text-sm"
                          >
                            Refuză…
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setOpen(null);
                              setRefusing(null);
                              setNameDraft(null);
                            }}
                            className="px-2 py-1 text-sm text-[var(--text-secondary)]"
                          >
                            Ascunde fotografiile
                          </button>
                        </div>
                      )}
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => showPhotos(row)}
                      aria-label={`Arată fotografiile: ${clientLabel(row)}`}
                      className="self-start rounded-md border border-[var(--border)] px-3 py-1 text-sm font-semibold"
                    >
                      Arată fotografiile
                    </button>
                  )}

                  {rowError?.id === row.id ? (
                    <p role="alert" className="text-sm text-[var(--danger)]">
                      {rowError.text}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-label="Hotărâri recente" className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Hotărâri recente</h2>
        {decided.length === 0 ? (
          <p className="text-sm text-[var(--text-secondary)]">Încă nu s-a hotărât nimic.</p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {decided.map((row) => (
              <li key={row.id} className="border-b border-[var(--border)] py-2">
                <span className="font-semibold">{clientLabel(row)}</span>
                {" · "}
                {row.status === "approved" ? "aprobată" : "refuzată"}
                {row.reviewedAt ? ` la ${formatWhen(row.reviewedAt)}` : ""}
                {` de ${row.reviewerName?.trim() || "un dispecer"}`}
                {row.status === "rejected" && row.reviewerNote ? (
                  <span className="text-[var(--text-secondary)]"> · motiv: {row.reviewerNote}</span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
