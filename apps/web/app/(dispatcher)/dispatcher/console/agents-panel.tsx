"use client";

import { useEffect, useState } from "react";
import {
  CERTIFICATE_NUMBER_MAX,
  CERTIFICATE_SERIES_MAX,
  certificateEntryProblem,
  DRIVING_LICENCE_WARN_DAYS,
  drivingLicenceDaysLeft,
  drivingLicenceEntryProblem,
  drivingLicenceExpiresSoon,
  drivingLicenceState,
  formatWorkPhone,
  hasFirstAndFamilyName,
  isLicenceExpiredRefusal,
  normalizePersonName,
  normalizeWorkPhone,
  PERSON_NAME_MAX,
  workPhoneCallUrl,
  verifiedCertificate,
  type CertificateEntryProblem,
  type VerifiedCertificate,
} from "@protego/domain";
import { createClient } from "../../../../lib/supabase/client";
import { AgentRequest } from "./agent-request";
import { agentDisplayName } from "../../../../lib/labels";

/**
 * "Agenți": where the dispatcher records that the company has verified
 * an agent's professional certificate (atestat), with its series and
 * number as read on the original, and where the verification is
 * withdrawn. An agent without a verified certificate receives no
 * offers (20261211100001_agent_certificate.sql); the series and number
 * recorded here are what the client is shown about the agent who is
 * coming. The server stamps who verified and when, and keeps every
 * change in the audit log.
 */

interface AgentRecord {
  id: string;
  fullName: string | null;
  status: string;
  isAvailable: boolean;
  certificate: VerifiedCertificate | null;
  verifiedAt: string | null;
  verifiedBy: string | null;
  /** The driving licence the company has verified: the date until which
   * it is valid (YYYY-MM-DD), or null when none is on record. */
  licenceValidUntil: string | null;
  licenceVerifiedAt: string | null;
  licenceVerifiedBy: string | null;
  /** The number the company calls the agent on during missions (+40…); null when none is on record. */
  workPhone: string | null;
  /** The person's own request to work as an agent, when the row began as one. */
  appliedAt: string | null;
  applicationNote: string | null;
  declinedAt: string | null;
  declinedReason: string | null;
}

/** Today's date in Romania, YYYY-MM-DD: what a licence's date is compared with. */
/** Every hour on this tab is Romania's, whatever the computer in the dispatch room is set to. */
const DISPATCH_TIME_ZONE = "Europe/Bucharest";

/** "expiră azi", "expiră mâine", "expiră în 12 zile", "expiră în 23 de zile". */
function licenceDaysLeftText(days: number | null): string {
  if (days === null) return "";
  if (days === 0) return "expiră azi";
  if (days === 1) return "expiră mâine";
  // Romanian puts "de" between a number from 20 up and its noun.
  return days % 100 >= 20 || days % 100 === 0 ? `expiră în ${days} de zile` : `expiră în ${days} zile`;
}

function todayInRomania(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Bucharest" }).format(new Date());
}

function shortDate(day: string): string {
  const [year, month, date] = day.split("-");
  return `${date}.${month}.${year}`;
}

const ACCOUNT_STATUS_LABEL: Record<string, string> = {
  in_review: "în verificare",
  approved: "aprobat",
  active: "activ",
  blocked: "blocat",
};

const ENTRY_PROBLEM: Record<CertificateEntryProblem, string> = {
  series_missing: "Scrie seria atestatului.",
  number_missing: "Scrie numărul atestatului.",
  series_too_long: `Seria are cel mult ${CERTIFICATE_SERIES_MAX} de caractere.`,
  number_too_long: `Numărul are cel mult ${CERTIFICATE_NUMBER_MAX} de caractere.`,
};

type Form = { agentId: string; mode: "verify" | "withdraw" } | null;

export function AgentsTab({ isAdmin = false }: { isAdmin?: boolean } = {}) {
  const supabase = createClient();
  const [agents, setAgents] = useState<AgentRecord[] | null>(null);
  const [verifierNames, setVerifierNames] = useState<Record<string, string>>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState<Form>(null);
  const [series, setSeries] = useState("");
  const [number, setNumber] = useState("");
  const [sawOriginal, setSawOriginal] = useState(false);
  const [reason, setReason] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function load() {
    const { data, error } = await supabase
      .from("agents")
      .select(
        "id, status, is_available, applied_at, application_note, declined_at, declined_reason, certificate_series, certificate_number, certificate_verified_at, certificate_verified_by, driving_licence_valid_until, driving_licence_verified_at, driving_licence_verified_by, profiles(full_name), work_phone"
      )
      .order("created_at", { ascending: true });
    if (error || !data) {
      setLoadError(`Nu am putut citi agenții: ${error?.message ?? "eroare necunoscută"}`);
      return;
    }
    setLoadError(null);
    const records = data.map((row) => ({
      id: row.id,
      fullName: (row as unknown as { profiles: { full_name: string | null } | null }).profiles?.full_name ?? null,
      status: row.status,
      isAvailable: row.is_available,
      certificate: row.certificate_verified_at
        ? verifiedCertificate(row.certificate_series, row.certificate_number)
        : null,
      verifiedAt: row.certificate_verified_at,
      verifiedBy: row.certificate_verified_by,
      licenceValidUntil: row.driving_licence_verified_at ? row.driving_licence_valid_until : null,
      licenceVerifiedAt: row.driving_licence_verified_at,
      licenceVerifiedBy: row.driving_licence_verified_by,
      workPhone: row.work_phone ?? null,
      appliedAt: row.applied_at ?? null,
      applicationNote: row.application_note ?? null,
      declinedAt: row.declined_at ?? null,
      declinedReason: row.declined_reason ?? null,
    }));
    setAgents(records);

    const verifierIds = [
      ...new Set(
        records.flatMap((record) => [record.verifiedBy, record.licenceVerifiedBy]).filter((id): id is string => !!id)
      ),
    ];
    if (verifierIds.length === 0) return;
    const { data: verifiers } = await supabase.from("profiles").select("id, full_name").in("id", verifierIds);
    setVerifierNames(
      Object.fromEntries((verifiers ?? []).filter((row) => row.full_name).map((row) => [row.id, row.full_name as string]))
    );
  }

  useEffect(() => {
    // Read once on opening the tab and again after each change made
    // here; nothing on this list moves by itself in the meantime.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function open(agent: AgentRecord, mode: "verify" | "withdraw") {
    setForm({ agentId: agent.id, mode });
    setSeries(agent.certificate?.series ?? "");
    setNumber(agent.certificate?.number ?? "");
    setSawOriginal(false);
    setReason("");
    setFormError(null);
    setMessage(null);
  }

  function close() {
    setForm(null);
    setFormError(null);
  }

  async function verify(agent: AgentRecord) {
    const problem = certificateEntryProblem(series, number);
    if (problem) {
      setFormError(ENTRY_PROBLEM[problem]);
      return;
    }
    if (!sawOriginal) {
      setFormError("Bifează că ai văzut originalul. Fără el, atestatul nu se înregistrează ca verificat.");
      return;
    }
    setBusy(true);
    const { error } = await supabase.rpc("verify_agent_certificate", {
      p_agent_id: agent.id,
      p_series: series,
      p_number: number,
    });
    setBusy(false);
    if (error) {
      setFormError(`Nu s-a înregistrat: ${error.message}`);
      return;
    }
    close();
    setMessage(
      `Atestatul lui ${agentDisplayName(agent.fullName, agent.id)} este înregistrat ca verificat. De acum poate primi oferte.`
    );
    await load();
  }

  async function withdraw(agent: AgentRecord) {
    if (reason.trim() === "") {
      setFormError("Scrie motivul. Rămâne în jurnal lângă numele tău.");
      return;
    }
    setBusy(true);
    const { data: inProgress, error } = await supabase.rpc("clear_agent_certificate", {
      p_agent_id: agent.id,
      p_reason: reason,
    });
    setBusy(false);
    if (error) {
      setFormError(`Nu s-a retras: ${error.message}`);
      return;
    }
    close();
    const name = agentDisplayName(agent.fullName, agent.id);
    const held = Number(inProgress ?? 0);
    setMessage(
      held > 0
        ? `Verificarea atestatului lui ${name} a fost retrasă. Nu mai primește oferte și nu mai poate începe protecția. Are ${
            held === 1 ? "o misiune acceptată și neîncheiată" : `${held} misiuni acceptate și neîncheiate`
          }: hotărăște acum ce faci cu ${held === 1 ? "ea" : "ele"}, din „Misiuni”.`
        : `Verificarea atestatului lui ${name} a fost retrasă. Nu mai primește oferte, iar ofertele la care nu răspunsese au fost retrase.`
    );
    await load();
  }

  if (loadError) return <p className="text-sm text-[var(--danger)]">{loadError}</p>;
  if (!agents) return <p className="text-sm text-[var(--text-secondary)]">Se încarcă agenții…</p>;

  const unverified = agents.filter((agent) => !agent.certificate).length;
  // Licences in their last thirty days, the nearest first: said at the
  // top of the tab, before the day an agent can no longer be sent to drive.
  const todayForLicences = todayInRomania();
  const expiringSoon = agents
    .filter((agent) => drivingLicenceExpiresSoon(agent.licenceValidUntil, todayForLicences))
    .sort((a, b) => (a.licenceValidUntil ?? "").localeCompare(b.licenceValidUntil ?? ""));

  // An agent with no name on the account: the client has nothing to
  // recognise them by. Said at the top, with what to do.
  const nameless = agents.filter((agent) => !agent.fullName?.trim()).length;

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-[var(--text-secondary)]">
        {agents.length === 0
          ? "Nu există încă niciun agent."
          : unverified === 0
            ? "Toți agenții au atestatul verificat."
            : unverified === 1
              ? "Un agent nu are atestatul verificat și nu primește oferte."
              : `${unverified} agenți nu au atestatul verificat și nu primesc oferte.`}
      </p>

      {nameless > 0 ? (
        <p role="status" className="rounded-md border border-[var(--warn)] px-3 py-2 text-sm text-[var(--warn)]">
          {nameless === 1 ? "Un agent nu are nume trecut" : `${nameless} agenți nu au nume trecut`}: clientul nu are
          după ce să-l recunoască pe cel care vine. Scrie numele de pe atestat, cu „Scrie numele”.
        </p>
      ) : null}

      {expiringSoon.length > 0 ? (
        <p role="status" className="rounded-md border border-[var(--warn)] px-3 py-2 text-sm text-[var(--warn)]">
          {expiringSoon.length === 1 ? "Un permis expiră" : `${expiringSoon.length} permise expiră`} în următoarele{" "}
          {DRIVING_LICENCE_WARN_DAYS} de zile:{" "}
          {expiringSoon
            .map(
              (agent) =>
                `${agentDisplayName(agent.fullName, agent.id)} (${licenceDaysLeftText(
                  drivingLicenceDaysLeft(agent.licenceValidUntil, todayForLicences)
                )})`
            )
            .join(", ")}
          . După ultima zi, agentul nu mai primește misiuni la care conduce. Cere-i permisul nou și schimbă data.
        </p>
      ) : null}

      {message ? <p className="text-sm text-[var(--gold)]">{message}</p> : null}

      {agents.length > 0 ? (
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-[var(--border)] text-left">
              <th className="py-2">Agent</th>
              <th className="py-2">Cont</th>
              <th className="py-2">Atestat profesional</th>
              <th className="py-2"></th>
              <th className="py-2">Permis de conducere</th>
            </tr>
          </thead>
          <tbody>
            {agents.map((agent) => {
              const open_ = form?.agentId === agent.id ? form.mode : null;
              const verifier = agent.verifiedBy ? verifierNames[agent.verifiedBy] : undefined;
              return (
                <tr key={agent.id} className="border-b border-[var(--border)] align-top">
                  <td className="py-3 pr-4">
                    <AgentNameCell
                      agent={agent}
                      onChanged={async (text) => {
                        setMessage(text);
                        await load();
                      }}
                    />
                    <WorkPhoneCell
                      agent={agent}
                      onChanged={async (text) => {
                        setMessage(text);
                        await load();
                      }}
                    />
                  </td>
                  <td className="py-3 pr-4 text-xs text-[var(--text-secondary)]">
                    {ACCOUNT_STATUS_LABEL[agent.status] ?? agent.status}
                    {agent.appliedAt && agent.status === "in_review" ? (
                      <AgentRequest
                        request={{
                          id: agent.id,
                          label: agentDisplayName(agent.fullName, agent.id),
                          appliedAt: agent.appliedAt,
                          note: agent.applicationNote,
                          declinedAt: agent.declinedAt,
                          declinedReason: agent.declinedReason,
                          hasName: Boolean(agent.fullName?.trim()),
                          certificateVerified: agent.certificate !== null,
                          hasPhone: Boolean(agent.workPhone),
                        }}
                        isAdmin={isAdmin}
                        onChanged={load}
                      />
                    ) : null}
                    {agent.status === "active" ? ` · ${agent.isAvailable ? "disponibil" : "indisponibil"}` : ""}
                  </td>
                  <td className="py-3 pr-4">
                    {agent.certificate ? (
                      <>
                        <p>
                          seria {agent.certificate.series} nr. {agent.certificate.number}
                        </p>
                        <p className="text-xs text-[var(--text-secondary)]">
                          verificat
                          {agent.verifiedAt
                            ? ` la ${new Date(agent.verifiedAt).toLocaleString("ro-RO", {
                                dateStyle: "short",
                                timeStyle: "short",
                                timeZone: DISPATCH_TIME_ZONE,
                              })}`
                            : ""}
                          {verifier ? ` de ${verifier}` : ""}
                        </p>
                      </>
                    ) : (
                      <span className="rounded-full bg-[var(--danger)] px-3 py-1 text-xs font-semibold text-white">
                        neverificat · nu primește oferte
                      </span>
                    )}

                    {open_ === "verify" ? (
                      <div className="mt-3 flex max-w-md flex-col gap-2 rounded-md border border-[var(--border)] p-3">
                        <p className="text-xs text-[var(--text-secondary)]">
                          Scrie seria și numărul exact cum apar pe atestatul original. Clientul le vede când agentul
                          vine la el.
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <label className="flex flex-col gap-1 text-xs">
                            Seria
                            <input
                              className="w-28 rounded border border-[var(--border)] bg-[var(--surface-card)] px-2 py-1 text-sm"
                              value={series}
                              maxLength={CERTIFICATE_SERIES_MAX}
                              onChange={(e) => setSeries(e.target.value)}
                            />
                          </label>
                          <label className="flex flex-col gap-1 text-xs">
                            Numărul
                            <input
                              className="w-44 rounded border border-[var(--border)] bg-[var(--surface-card)] px-2 py-1 text-sm"
                              value={number}
                              maxLength={CERTIFICATE_NUMBER_MAX}
                              onChange={(e) => setNumber(e.target.value)}
                            />
                          </label>
                        </div>
                        <label className="flex items-start gap-2 text-xs">
                          <input
                            type="checkbox"
                            className="mt-0.5"
                            checked={sawOriginal}
                            onChange={(e) => setSawOriginal(e.target.checked)}
                          />
                          <span>Am văzut atestatul original și este al acestui agent.</span>
                        </label>
                        {formError ? <p className="text-xs text-[var(--danger)]">{formError}</p> : null}
                        <div className="flex gap-2">
                          <button
                            onClick={() => verify(agent)}
                            disabled={busy}
                            className="rounded-md bg-[var(--gold)] px-3 py-1 text-xs font-semibold text-[var(--text-on-gold)] disabled:opacity-50"
                          >
                            {busy ? "Se înregistrează…" : "Înregistrează ca verificat"}
                          </button>
                          <button onClick={close} disabled={busy} className="rounded-md border border-[var(--border)] px-3 py-1 text-xs">
                            Renunț
                          </button>
                        </div>
                      </div>
                    ) : null}

                    {open_ === "withdraw" ? (
                      <div className="mt-3 flex max-w-md flex-col gap-2 rounded-md border border-[var(--border)] p-3">
                        <p className="text-xs text-[var(--text-secondary)]">
                          După retragere agentul nu mai primește oferte și nu mai poate începe protecția, până când
                          atestatul e verificat din nou.
                        </p>
                        <textarea
                          className="min-h-16 rounded border border-[var(--border)] bg-[var(--surface-card)] p-2 text-sm"
                          placeholder="Motivul retragerii"
                          value={reason}
                          maxLength={500}
                          onChange={(e) => setReason(e.target.value)}
                        />
                        {formError ? <p className="text-xs text-[var(--danger)]">{formError}</p> : null}
                        <div className="flex gap-2">
                          <button
                            onClick={() => withdraw(agent)}
                            disabled={busy}
                            className="rounded-md bg-[var(--danger)] px-3 py-1 text-xs font-semibold text-white disabled:opacity-50"
                          >
                            {busy ? "Se retrage…" : "Retrage verificarea"}
                          </button>
                          <button onClick={close} disabled={busy} className="rounded-md border border-[var(--border)] px-3 py-1 text-xs">
                            Renunț
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </td>
                  <td className="py-3">
                    {open_ === null ? (
                      <div className="flex flex-col items-start gap-1">
                        <button
                          onClick={() => open(agent, "verify")}
                          className="rounded-md border border-[var(--border)] px-3 py-1 text-xs"
                        >
                          {agent.certificate ? "Corectează seria sau numărul" : "Înregistrează atestatul"}
                        </button>
                        {agent.certificate ? (
                          <button
                            onClick={() => open(agent, "withdraw")}
                            className="rounded-md border border-[var(--border)] px-3 py-1 text-xs"
                          >
                            Retrage verificarea
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </td>
                  <td className="py-3 pl-4">
                    <DrivingLicenceCell
                      agent={agent}
                      verifier={agent.licenceVerifiedBy ? verifierNames[agent.licenceVerifiedBy] : undefined}
                      onChanged={async (text) => {
                        setMessage(text);
                        await load();
                      }}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}

/**
 * The agent's driving licence, as the company has verified it. A mission
 * on which the agent drives (a PROTEGO vehicle, or the client's car with
 * the agent at the wheel) goes only to an agent with a verified licence
 * that has not expired; without one the agent still gets missions on
 * foot, missions where the client drives, and a place on a team
 * (founder, 2026-12-23; 20261223100001_agents_who_drive.sql). Only the
 * date is kept, not the licence number: the company needs to know it saw
 * a valid licence, nothing more.
 */
/**
 * The number the company calls the agent on during missions. The console
 * tells the dispatcher "sună agentul" (a mission past its time, an agent
 * who is late) and until 2026-12-24 had no number to show. Written here
 * once, by a dispatcher; an agent cannot change it and a client never
 * sees it. The server keeps who changed it and when.
 */
/**
 * The agent's name, written by the office from the certificate. The
 * agent cannot change it (the server refuses): the client recognises
 * who comes by this name.
 */
function AgentNameCell({
  agent,
  onChanged,
}: {
  agent: AgentRecord;
  onChanged: (message: string) => Promise<void>;
}) {
  const supabase = createClient();
  const [editing, setEditing] = useState(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const hasName = Boolean(agent.fullName?.trim());

  function open() {
    setEditing(true);
    setTyped(agent.fullName?.trim() ?? "");
    setError(null);
  }

  async function save() {
    const name = normalizePersonName(typed);
    if (name === null) {
      setError("Scrie numele întreg, de exemplu Bogdan Popescu.");
      return;
    }
    if (!hasFirstAndFamilyName(name)) {
      setError("Scrie prenumele și numele, ca pe atestat.");
      return;
    }
    setBusy(true);
    const { data: kept, error: writeError } = await supabase.rpc("set_person_name", {
      p_user_id: agent.id,
      p_full_name: name,
    });
    setBusy(false);
    if (writeError) {
      setError(
        writeError.code === "42501" ? "Nu ai dreptul să scrii acest nume." : `Nu s-a salvat: ${writeError.message}`
      );
      return;
    }
    setEditing(false);
    await onChanged(`Numele agentului este ${kept ?? name}. Așa îl vede clientul.`);
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <p>{agentDisplayName(agent.fullName, agent.id)}</p>
      {!editing ? (
        <button onClick={open} className="rounded-md border border-[var(--border)] px-2 py-0.5 text-xs">
          {hasName ? "Schimbă numele" : "Scrie numele"}
        </button>
      ) : (
        <div className="flex max-w-[15rem] flex-col gap-2 rounded-md border border-[var(--border)] p-2 text-xs">
          <label className="flex flex-col gap-1">
            Numele de pe atestat
            <input
              type="text"
              autoComplete="off"
              className="w-full rounded border border-[var(--border)] bg-[var(--surface-card)] px-2 py-1 text-sm"
              value={typed}
              placeholder="Prenume Nume"
              maxLength={PERSON_NAME_MAX}
              onChange={(e) => {
                setTyped(e.target.value);
                setError(null);
              }}
            />
          </label>
          <p className="text-[var(--text-secondary)]">
            Așa îl vede clientul când vine agentul. Agentul nu și-l poate schimba singur.
          </p>
          {error ? (
            <p role="alert" className="text-[var(--danger)]">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button
              onClick={save}
              disabled={busy}
              className="rounded-md bg-[var(--gold)] px-2 py-1 font-semibold text-black disabled:opacity-60"
            >
              Salvează numele
            </button>
            <button onClick={() => setEditing(false)} disabled={busy} className="rounded-md border border-[var(--border)] px-2 py-1">
              Renunță
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function WorkPhoneCell({
  agent,
  onChanged,
}: {
  agent: AgentRecord;
  onChanged: (message: string) => Promise<void>;
}) {
  const supabase = createClient();
  const [editing, setEditing] = useState(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const name = agentDisplayName(agent.fullName, agent.id);
  const shown = formatWorkPhone(agent.workPhone);
  const callUrl = workPhoneCallUrl(agent.workPhone);

  function open() {
    setEditing(true);
    setTyped(shown ?? "");
    setError(null);
  }

  async function write(phone: string | null) {
    setBusy(true);
    const { error: writeError } = await supabase.from("agents").update({ work_phone: phone }).eq("id", agent.id);
    setBusy(false);
    if (writeError) {
      setError(`Nu s-a salvat: ${writeError.message}`);
      return;
    }
    setEditing(false);
    await onChanged(
      phone
        ? `Telefonul lui ${name} este ${formatWorkPhone(phone) ?? phone}. Îl vezi în „Misiuni”, lângă misiunea lui.`
        : `Telefonul lui ${name} a fost șters.`
    );
  }

  async function save() {
    const phone = normalizeWorkPhone(typed);
    if (phone === null) {
      setError("Scrie numărul întreg, de exemplu 0712 345 678.");
      return;
    }
    await write(phone);
  }

  return (
    <div className="mt-1 flex flex-col items-start gap-1 text-xs">
      {shown && callUrl ? (
        <a href={callUrl} className="text-[var(--gold)] underline" aria-label={`Sună-l pe ${name}: ${shown}`}>
          {shown}
        </a>
      ) : (
        <span className="text-[var(--text-secondary)]">fără telefon</span>
      )}
      {!editing ? (
        <button onClick={open} className="rounded-md border border-[var(--border)] px-2 py-0.5">
          {shown ? "Schimbă telefonul" : "Trece telefonul"}
        </button>
      ) : (
        <div className="flex max-w-[15rem] flex-col gap-2 rounded-md border border-[var(--border)] p-2">
          <label className="flex flex-col gap-1">
            Telefonul pe care îl suni în misiune
            <input
              type="tel"
              inputMode="tel"
              autoComplete="off"
              className="w-full rounded border border-[var(--border)] bg-[var(--surface-card)] px-2 py-1 text-sm"
              value={typed}
              placeholder="0712 345 678"
              maxLength={24}
              onChange={(e) => {
                setTyped(e.target.value);
                setError(null);
              }}
            />
          </label>
          <p className="text-[var(--text-secondary)]">Îl vezi doar tu și administratorul. Clientul nu îl vede.</p>
          {error ? (
            <p role="alert" className="text-[var(--danger)]">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button
              onClick={save}
              disabled={busy}
              className="rounded-md bg-[var(--gold)] px-2 py-1 font-semibold text-black disabled:opacity-60"
            >
              Salvează telefonul
            </button>
            <button onClick={() => setEditing(false)} disabled={busy} className="rounded-md border border-[var(--border)] px-2 py-1">
              Renunță
            </button>
            {agent.workPhone ? (
              <button
                onClick={() => write(null)}
                disabled={busy}
                className="rounded-md border border-[var(--border)] px-2 py-1 text-[var(--text-secondary)]"
              >
                Șterge numărul
              </button>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

function DrivingLicenceCell({
  agent,
  verifier,
  onChanged,
}: {
  agent: AgentRecord;
  verifier: string | undefined;
  onChanged: (message: string) => Promise<void>;
}) {
  const supabase = createClient();
  const [mode, setMode] = useState<"verify" | "withdraw" | null>(null);
  const [validUntil, setValidUntil] = useState("");
  const [sawOriginal, setSawOriginal] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const today = todayInRomania();
  const state = drivingLicenceState(agent.licenceValidUntil, today);
  const name = agentDisplayName(agent.fullName, agent.id);

  function open(next: "verify" | "withdraw") {
    setMode(next);
    setValidUntil(agent.licenceValidUntil ?? "");
    setSawOriginal(false);
    setReason("");
    setError(null);
  }

  async function verify() {
    const problem = drivingLicenceEntryProblem(validUntil, today);
    if (problem === "missing") {
      setError("Alege data până la care e valabil permisul, cum scrie pe el.");
      return;
    }
    if (problem === "expired") {
      setError("Permisul a expirat. Un permis expirat nu se înregistrează.");
      return;
    }
    if (!sawOriginal) {
      setError("Bifează că ai văzut originalul. Fără el, permisul nu se înregistrează ca verificat.");
      return;
    }
    setBusy(true);
    const { error: rpcError } = await supabase.rpc("verify_agent_driving_licence", {
      p_agent_id: agent.id,
      p_valid_until: validUntil.trim(),
    });
    setBusy(false);
    if (rpcError) {
      setError(
        isLicenceExpiredRefusal(rpcError)
          ? "Permisul a expirat. Un permis expirat nu se înregistrează."
          : `Nu s-a înregistrat: ${rpcError.message}`
      );
      return;
    }
    setMode(null);
    await onChanged(
      `Permisul lui ${name} este înregistrat ca verificat, valabil până la ${shortDate(validUntil.trim())}. De acum poate primi misiuni la care conduce agentul.`
    );
  }

  async function withdraw() {
    if (reason.trim() === "") {
      setError("Scrie motivul. Rămâne în jurnal lângă numele tău.");
      return;
    }
    setBusy(true);
    const { data: inProgress, error: rpcError } = await supabase.rpc("clear_agent_driving_licence", {
      p_agent_id: agent.id,
      p_reason: reason,
    });
    setBusy(false);
    if (rpcError) {
      setError(`Nu s-a retras: ${rpcError.message}`);
      return;
    }
    setMode(null);
    const held = Number(inProgress ?? 0);
    await onChanged(
      held > 0
        ? `Verificarea permisului lui ${name} a fost retrasă. Nu mai primește misiuni la care conduce agentul. Are ${
            held === 1 ? "o misiune cu mașina acceptată și neîncheiată" : `${held} misiuni cu mașina acceptate și neîncheiate`
          }: hotărăște acum ce faci cu ${held === 1 ? "ea" : "ele"}, din „Misiuni”.`
        : `Verificarea permisului lui ${name} a fost retrasă. Nu mai primește misiuni la care conduce agentul; primește în continuare misiuni pe jos, cu clientul la volan sau în echipă.`
    );
  }

  return (
    <div className="flex flex-col items-start gap-1">
      {state === "valid" && agent.licenceValidUntil ? (
        <>
          <p>valabil până la {shortDate(agent.licenceValidUntil)}</p>
          {drivingLicenceExpiresSoon(agent.licenceValidUntil, today) ? (
            <span className="rounded-full border border-[var(--warn)] px-3 py-1 text-xs text-[var(--warn)]">
              {licenceDaysLeftText(drivingLicenceDaysLeft(agent.licenceValidUntil, today))}
            </span>
          ) : null}
          <p className="text-xs text-[var(--text-secondary)]">
            verificat
            {agent.licenceVerifiedAt
              ? ` la ${new Date(agent.licenceVerifiedAt).toLocaleString("ro-RO", { dateStyle: "short", timeStyle: "short", timeZone: DISPATCH_TIME_ZONE })}`
              : ""}
            {verifier ? ` de ${verifier}` : ""}
          </p>
        </>
      ) : state === "expired" && agent.licenceValidUntil ? (
        <span className="rounded-full bg-[var(--danger)] px-3 py-1 text-xs font-semibold text-white">
          expirat la {shortDate(agent.licenceValidUntil)} · nu mai conduce
        </span>
      ) : (
        <span className="rounded-full border border-[var(--warn)] px-3 py-1 text-xs text-[var(--warn)]">
          fără permis verificat · nu conduce
        </span>
      )}
      {/* Said only of an agent who gets offers at all: without a verified
          certificate there are none, with or without a licence. */}
      {state !== "valid" && agent.certificate ? (
        <p className="max-w-xs text-xs text-[var(--text-secondary)]">
          Primește misiuni pe jos, cu clientul la volan sau un loc în echipă.
        </p>
      ) : null}

      {mode === null ? (
        <div className="mt-1 flex flex-col items-start gap-1">
          <button onClick={() => open("verify")} className="rounded-md border border-[var(--border)] px-3 py-1 text-xs">
            {state === "none" ? "Înregistrează permisul" : "Schimbă data permisului"}
          </button>
          {state !== "none" ? (
            <button onClick={() => open("withdraw")} className="rounded-md border border-[var(--border)] px-3 py-1 text-xs">
              Retrage permisul
            </button>
          ) : null}
        </div>
      ) : null}

      {mode === "verify" ? (
        <div className="mt-2 flex max-w-xs flex-col gap-2 rounded-md border border-[var(--border)] p-3">
          <label className="flex flex-col gap-1 text-xs">
            Valabil până la (cum scrie pe permis)
            <input
              type="date"
              aria-label={`Permisul lui ${name}: valabil până la`}
              className="w-44 rounded border border-[var(--border)] bg-[var(--surface-card)] px-2 py-1 text-sm"
              value={validUntil}
              min={today}
              onChange={(e) => setValidUntil(e.target.value)}
            />
          </label>
          <label className="flex items-start gap-2 text-xs">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={sawOriginal}
              onChange={(e) => setSawOriginal(e.target.checked)}
            />
            <span>Am văzut permisul original, categoria B, și este al acestui agent.</span>
          </label>
          <p className="text-xs text-[var(--text-secondary)]">Numărul permisului nu se păstrează, doar data.</p>
          {error ? <p className="text-xs text-[var(--danger)]">{error}</p> : null}
          <div className="flex gap-2">
            <button
              onClick={verify}
              disabled={busy}
              className="rounded-md bg-[var(--gold)] px-3 py-1 text-xs font-semibold text-[var(--text-on-gold)] disabled:opacity-50"
            >
              {busy ? "Se înregistrează…" : "Înregistrează permisul"}
            </button>
            <button onClick={() => setMode(null)} disabled={busy} className="rounded-md border border-[var(--border)] px-3 py-1 text-xs">
              Renunț
            </button>
          </div>
        </div>
      ) : null}

      {mode === "withdraw" ? (
        <div className="mt-2 flex max-w-xs flex-col gap-2 rounded-md border border-[var(--border)] p-3">
          <p className="text-xs text-[var(--text-secondary)]">
            După retragere agentul nu mai primește misiuni la care conduce, până când permisul e verificat din nou.
          </p>
          <textarea
            aria-label={`Motivul retragerii permisului lui ${name}`}
            className="min-h-16 rounded border border-[var(--border)] bg-[var(--surface-card)] p-2 text-sm"
            placeholder="Motivul retragerii"
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
          />
          {error ? <p className="text-xs text-[var(--danger)]">{error}</p> : null}
          <div className="flex gap-2">
            <button
              onClick={withdraw}
              disabled={busy}
              className="rounded-md bg-[var(--danger)] px-3 py-1 text-xs font-semibold text-white disabled:opacity-50"
            >
              {busy ? "Se retrage…" : "Retrage permisul"}
            </button>
            <button onClick={() => setMode(null)} disabled={busy} className="rounded-md border border-[var(--border)] px-3 py-1 text-xs">
              Renunț
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
