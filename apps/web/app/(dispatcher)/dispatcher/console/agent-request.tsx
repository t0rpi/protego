"use client";

import { useState } from "react";
import { agentApprovalMissing } from "@protego/domain";
import { createClient } from "../../../../lib/supabase/client";

/**
 * A person's request to work as an agent, on that person's row in
 * "Agenți" (apply_as_agent / review_agent_application on the server).
 *
 * Every dispatcher sees the request and does what the office does for
 * any agent: the certificate from the original, the name, the phone
 * (the other columns of the row). Only an admin approves or declines:
 * an agent is a contracted collaborator of the licensed company, and
 * who works for the company is the company's decision. Approving is
 * offered once the name, the verified certificate and the phone are on
 * record; declining needs a reason, which the person reads in the app.
 */

export interface AgentRequestInfo {
  id: string;
  label: string;
  appliedAt: string;
  note: string | null;
  declinedAt: string | null;
  declinedReason: string | null;
  hasName: boolean;
  certificateVerified: boolean;
  hasPhone: boolean;
}

const REASON_MIN = 10;

const MISSING_WORDS = {
  name: "numele",
  certificate: "atestatul verificat după original",
  phone: "telefonul",
} as const;

const REFUSAL_WORDS: Record<string, string> = {
  no_certificate: "Atestatul nu e încă verificat. Verifică-l după original, apoi aprobă.",
  no_name: "Agentul nu are nume trecut. Scrie-l după atestat, apoi aprobă.",
  no_phone: "Agentul nu are telefon trecut. Trece-l, apoi aprobă.",
  no_request: "Cererea nu mai așteaptă: a fost deja hotărâtă. Reîncarcă pagina.",
  no_reason: "Scrie un motiv pe care persoana îl poate citi.",
};

function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString("ro-RO", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Bucharest",
  });
}

export function AgentRequest({
  request,
  isAdmin,
  onChanged,
}: {
  request: AgentRequestInfo;
  isAdmin: boolean;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  async function decide(approve: boolean) {
    setProblem(null);
    setBusy(true);
    const { error } = await createClient().rpc("review_agent_application", {
      p_agent_id: request.id,
      p_approve: approve,
      ...(approve ? {} : { p_reason: reason.trim() }),
    });
    setBusy(false);
    if (error) {
      setProblem(
        error.code === "42501"
          ? "Doar administratorul hotărăște cine lucrează ca agent."
          : (REFUSAL_WORDS[error.details ?? ""] ??
              "Hotărârea nu a putut fi salvată. Încearcă din nou.")
      );
      return;
    }
    setDeclining(false);
    setReason("");
    onChanged();
  }

  const missing = agentApprovalMissing(request);

  return (
    <div className="mt-2 flex max-w-sm flex-col gap-2 rounded-md border border-[var(--gold)] p-2 text-xs text-[var(--text-primary)]">
      <p className="font-semibold">Cerere de agent · trimisă la {formatWhen(request.appliedAt)}</p>
      {request.note ? <p className="text-[var(--text-secondary)]">„{request.note}”</p> : null}

      {request.declinedAt ? (
        <p className="text-[var(--text-secondary)]">
          Respinsă la {formatWhen(request.declinedAt)}
          {request.declinedReason ? `: ${request.declinedReason}` : ""} Persoana poate trimite
          cererea din nou.
        </p>
      ) : (
        <>
          <p className="text-[var(--text-secondary)]">
            {missing.length > 0
              ? `Înainte de aprobare mai trebuie: ${missing.map((item) => MISSING_WORDS[item]).join(", ")}.`
              : "Numele, atestatul și telefonul sunt trecute."}{" "}
            Contractul cu firma se semnează înainte de aprobare.
          </p>
          {isAdmin ? (
            declining ? (
              <div className="flex flex-col gap-2">
                <label className="flex flex-col gap-1">
                  De ce respingi? Persoana citește motivul.
                  <textarea
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    maxLength={300}
                    rows={2}
                    className="w-full rounded border border-[var(--border)] bg-[var(--surface-card)] px-2 py-1"
                  />
                </label>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy || reason.trim().length < REASON_MIN}
                    onClick={() => decide(false)}
                    className="rounded-md border border-[var(--danger)] px-2 py-1 font-semibold disabled:opacity-40"
                  >
                    Respinge cererea
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDeclining(false);
                      setProblem(null);
                    }}
                    className="px-2 py-1 text-[var(--text-secondary)]"
                  >
                    Renunță
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy || missing.length > 0}
                  onClick={() => decide(true)}
                  aria-label={`Aprobă ca agent: ${request.label}`}
                  className="rounded-md bg-[var(--gold)] px-2 py-1 font-semibold text-[var(--text-on-gold)] disabled:opacity-40"
                >
                  Aprobă ca agent
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setDeclining(true)}
                  aria-label={`Respinge cererea: ${request.label}`}
                  className="rounded-md border border-[var(--border)] px-2 py-1"
                >
                  Respinge…
                </button>
              </div>
            )
          ) : (
            <p className="text-[var(--text-secondary)]">Aprobarea o dă administratorul.</p>
          )}
        </>
      )}

      {problem ? (
        <p role="alert" className="text-[var(--danger)]">
          {problem}
        </p>
      ) : null}
    </div>
  );
}
