"use client";

import { useEffect, useState } from "react";
import { hasFirstAndFamilyName, normalizePersonName, PERSON_NAME_MAX } from "@protego/domain";
import { createClient } from "../../../../lib/supabase/client";

/**
 * "Echipă": the admin gives and withdraws the dispatcher role, each
 * dispatcher with their own account and their own name (founder's
 * decision, 2026-12-24: no shared accounts, so the log can say who did
 * what). Shown to an admin only; the server checks the same in every
 * function used here (staff_directory, account_lookup, set_person_name,
 * set_user_role).
 *
 * What this page never does: change the admin role, or touch the role
 * of the person who is signed in.
 */

interface Account {
  id: string;
  full_name: string | null;
  role: string;
  email: string | null;
  phone: string | null;
}

const ROLE_LABEL: Record<string, string> = {
  client: "client",
  agent: "agent",
  dispatcher: "dispecer",
  admin: "administrator",
};

/** What the account signs in with, as the admin recognises it. */
function signInWith(account: Account): string {
  return account.email?.trim() || account.phone?.trim() || "fără e-mail și fără telefon";
}

function nameProblem(typed: string): string | null {
  const name = normalizePersonName(typed);
  if (name === null) return "Scrie numele întreg, de exemplu Maria Popescu.";
  if (!hasFirstAndFamilyName(name)) return "Scrie prenumele și numele.";
  return null;
}

export function TeamTab({ ownId }: { ownId: string | null }) {
  const supabase = createClient();
  const [staff, setStaff] = useState<Account[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Adding a dispatcher: look the account up, then name it and give the role.
  const [contact, setContact] = useState("");
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [found, setFound] = useState<Account | null>(null);
  const [searched, setSearched] = useState(false);
  const [newName, setNewName] = useState("");
  const [grantError, setGrantError] = useState<string | null>(null);

  // One row at a time: its name being changed, or its role being withdrawn.
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameTyped, setRenameTyped] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);
  const [withdrawing, setWithdrawing] = useState<string | null>(null);

  async function load() {
    const { data, error } = await supabase.rpc("staff_directory");
    if (error || !data) {
      setLoadFailed(true);
      return;
    }
    setLoadFailed(false);
    setStaff(data as Account[]);
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function lookUp() {
    setMessage(null);
    setGrantError(null);
    setFound(null);
    setSearched(false);
    const typed = contact.trim();
    if (typed.length < 5) {
      setLookupError("Scrie e-mailul întreg sau telefonul întreg cu care omul intră în cont.");
      return;
    }
    setBusy(true);
    const { data, error } = await supabase.rpc("account_lookup", { p_contact: typed });
    setBusy(false);
    if (error) {
      setLookupError(`Căutarea nu a mers: ${error.message}`);
      return;
    }
    setLookupError(null);
    setSearched(true);
    const account = ((data as Account[] | null) ?? [])[0] ?? null;
    setFound(account);
    setNewName(account?.full_name?.trim() ?? "");
  }

  async function grant() {
    if (!found) return;
    const problem = nameProblem(newName);
    if (problem) {
      setGrantError(problem);
      return;
    }
    setBusy(true);
    // The name first: a dispatcher without a name would sign the log as nobody.
    const { data: kept, error: nameError } = await supabase.rpc("set_person_name", {
      p_user_id: found.id,
      p_full_name: normalizePersonName(newName) ?? newName,
    });
    if (nameError) {
      setBusy(false);
      setGrantError(`Numele nu s-a salvat: ${nameError.message}`);
      return;
    }
    const { error: roleError } = await supabase.rpc("set_user_role", {
      p_user_id: found.id,
      p_new_role: "dispatcher",
    });
    setBusy(false);
    if (roleError) {
      setGrantError(`Numele s-a salvat, dar rolul nu s-a dat: ${roleError.message}`);
      return;
    }
    setMessage(
      `${kept ?? newName} este acum dispecer. Intră în consolă cu contul lui: ${signInWith(found)}.`
    );
    setFound(null);
    setSearched(false);
    setContact("");
    setNewName("");
    setGrantError(null);
    await load();
  }

  async function rename(account: Account) {
    const problem = nameProblem(renameTyped);
    if (problem) {
      setRenameError(problem);
      return;
    }
    setBusy(true);
    const { data: kept, error } = await supabase.rpc("set_person_name", {
      p_user_id: account.id,
      p_full_name: normalizePersonName(renameTyped) ?? renameTyped,
    });
    setBusy(false);
    if (error) {
      setRenameError(`Nu s-a salvat: ${error.message}`);
      return;
    }
    setRenaming(null);
    setMessage(`Numele din cont este acum ${kept ?? renameTyped}.`);
    await load();
  }

  async function withdraw(account: Account) {
    setBusy(true);
    const { error } = await supabase.rpc("set_user_role", {
      p_user_id: account.id,
      p_new_role: "client",
    });
    setBusy(false);
    setWithdrawing(null);
    if (error) {
      setMessage(`Rolul nu s-a retras: ${error.message}`);
      return;
    }
    setMessage(
      `${account.full_name?.trim() || signInWith(account)} nu mai are rolul de dispecer. Nu mai poate deschide consola.`
    );
    await load();
  }

  const nameless = (staff ?? []).filter((account) => !account.full_name?.trim()).length;

  return (
    <div className="flex flex-col gap-6">
      {message ? (
        <p role="status" className="text-sm text-[var(--gold)]">
          {message}
        </p>
      ) : null}

      <section aria-label="Conturile dispeceratului" className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">
          Conturile dispeceratului{staff ? ` · ${staff.length}` : ""}
        </h2>
        {loadFailed ? (
          <p role="alert" className="text-sm text-[var(--danger)]">
            Lista nu s-a putut citi. Reîncarcă pagina.
          </p>
        ) : staff === null ? (
          <p className="text-sm text-[var(--text-secondary)]">Se citește lista…</p>
        ) : (
          <>
            {nameless > 0 ? (
              <p
                role="status"
                className="rounded-md border border-[var(--warn)] px-3 py-2 text-sm text-[var(--warn)]"
              >
                {nameless === 1 ? "Un cont nu are nume" : `${nameless} conturi nu au nume`}: ce face
                omul acela apare în jurnal fără nume. Scrie-i numele cu „Scrie numele”.
              </p>
            ) : null}
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--border)]">
                  <th className="py-2 pr-4">Nume</th>
                  <th className="py-2 pr-4">Rol</th>
                  <th className="py-2 pr-4">Intră în cont cu</th>
                  <th className="py-2">Ce poți face</th>
                </tr>
              </thead>
              <tbody>
                {staff.map((account) => {
                  const own = account.id === ownId;
                  const hasName = Boolean(account.full_name?.trim());
                  const shownName = hasName ? account.full_name : "fără nume";
                  return (
                    <tr key={account.id} className="border-b border-[var(--border)] align-top">
                      <td className="py-3 pr-4">
                        {shownName}
                        {own ? <span className="text-[var(--text-secondary)]"> · tu</span> : null}
                      </td>
                      <td className="py-3 pr-4">{ROLE_LABEL[account.role] ?? account.role}</td>
                      <td className="py-3 pr-4 text-[var(--text-secondary)]">
                        {signInWith(account)}
                      </td>
                      <td className="py-3">
                        <div className="flex flex-col items-start gap-2 text-xs">
                          {renaming === account.id ? (
                            <div className="flex max-w-[16rem] flex-col gap-2 rounded-md border border-[var(--border)] p-2">
                              <label className="flex flex-col gap-1">
                                Numele din cont
                                <input
                                  type="text"
                                  autoComplete="off"
                                  className="w-full rounded border border-[var(--border)] bg-[var(--surface-card)] px-2 py-1 text-sm"
                                  value={renameTyped}
                                  placeholder="Prenume Nume"
                                  maxLength={PERSON_NAME_MAX}
                                  onChange={(e) => {
                                    setRenameTyped(e.target.value);
                                    setRenameError(null);
                                  }}
                                />
                              </label>
                              {renameError ? (
                                <p role="alert" className="text-[var(--danger)]">
                                  {renameError}
                                </p>
                              ) : null}
                              <div className="flex flex-wrap gap-2">
                                <button
                                  onClick={() => rename(account)}
                                  disabled={busy}
                                  className="rounded-md bg-[var(--gold)] px-2 py-1 font-semibold text-black disabled:opacity-60"
                                >
                                  Salvează numele
                                </button>
                                <button
                                  onClick={() => setRenaming(null)}
                                  disabled={busy}
                                  className="rounded-md border border-[var(--border)] px-2 py-1"
                                >
                                  Renunță
                                </button>
                              </div>
                            </div>
                          ) : (
                            <button
                              onClick={() => {
                                setRenaming(account.id);
                                setRenameTyped(account.full_name?.trim() ?? "");
                                setRenameError(null);
                                setWithdrawing(null);
                                setMessage(null);
                              }}
                              aria-label={`${hasName ? "Schimbă numele" : "Scrie numele"}: ${hasName ? account.full_name : signInWith(account)}`}
                              className="rounded-md border border-[var(--border)] px-2 py-0.5"
                            >
                              {hasName ? "Schimbă numele" : "Scrie numele"}
                            </button>
                          )}
                          {/* The role: only a dispatcher's, never one's own, never an admin's. */}
                          {account.role === "dispatcher" && !own ? (
                            withdrawing === account.id ? (
                              <div className="flex max-w-[16rem] flex-col gap-2 rounded-md border border-[var(--danger)] p-2">
                                <p>
                                  Retragi rolul de dispecer? {hasName ? account.full_name : "Omul"}{" "}
                                  nu va mai putea deschide consola. Ce a făcut până acum rămâne în
                                  jurnal.
                                </p>
                                <div className="flex flex-wrap gap-2">
                                  <button
                                    onClick={() => withdraw(account)}
                                    disabled={busy}
                                    className="rounded-md border border-[var(--danger)] px-2 py-1 font-semibold text-[var(--danger)] disabled:opacity-60"
                                  >
                                    Da, retrage rolul
                                  </button>
                                  <button
                                    onClick={() => setWithdrawing(null)}
                                    disabled={busy}
                                    className="rounded-md border border-[var(--border)] px-2 py-1"
                                  >
                                    Renunță
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <button
                                onClick={() => {
                                  setWithdrawing(account.id);
                                  setRenaming(null);
                                  setMessage(null);
                                }}
                                aria-label={`Retrage rolul: ${hasName ? account.full_name : signInWith(account)}`}
                                className="rounded-md border border-[var(--border)] px-2 py-0.5 text-[var(--text-secondary)]"
                              >
                                Retrage rolul
                              </button>
                            )
                          ) : null}
                          {account.role === "admin" ? (
                            <span className="text-[var(--text-secondary)]">
                              Rolul de administrator nu se schimbă de aici.
                            </span>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </>
        )}
      </section>

      <section aria-label="Adaugă un dispecer" className="flex max-w-xl flex-col gap-3">
        <h2 className="text-lg font-semibold">Adaugă un dispecer</h2>
        <p className="text-sm text-[var(--text-secondary)]">
          Omul trebuie să aibă deja un cont. Scrie e-mailul sau telefonul cu care intră în cont,
          întreg; o bucată nu găsește nimic.
        </p>
        <label className="flex flex-col gap-1 text-sm">
          E-mailul sau telefonul contului
          <input
            type="text"
            autoComplete="off"
            className="rounded border border-[var(--border)] bg-[var(--surface-card)] px-2 py-1"
            value={contact}
            placeholder="nume@firma.ro sau 0712 345 678"
            maxLength={120}
            onChange={(e) => {
              setContact(e.target.value);
              setLookupError(null);
              setSearched(false);
              setFound(null);
            }}
          />
        </label>
        {lookupError ? (
          <p role="alert" className="text-sm text-[var(--danger)]">
            {lookupError}
          </p>
        ) : null}
        <div>
          <button
            onClick={lookUp}
            disabled={busy}
            className="rounded-md border border-[var(--border)] px-3 py-1 text-sm font-semibold disabled:opacity-60"
          >
            Caută contul
          </button>
        </div>

        {searched && !found ? (
          <p role="status" className="text-sm">
            Niciun cont nu intră cu acest e-mail sau telefon. Verifică dacă l-ai scris întreg; dacă
            omul nu are încă un cont, i se face întâi contul.
          </p>
        ) : null}

        {found ? (
          <div className="flex flex-col gap-3 rounded-md border border-[var(--border)] p-3 text-sm">
            <p>
              Cont găsit: <span className="font-semibold">{signInWith(found)}</span> · acum:{" "}
              {ROLE_LABEL[found.role] ?? found.role} · nume:{" "}
              {found.full_name?.trim() || "fără nume"}
            </p>
            {found.role === "dispatcher" || found.role === "admin" ? (
              <p>Contul are deja rolul de {ROLE_LABEL[found.role]}. Îl vezi în lista de mai sus.</p>
            ) : found.role === "agent" ? (
              <p>
                Contul e al unui agent. Un agent nu primește rolul de dispecer pe același cont: ar
                înceta să mai fie agent. Pentru dispecerat îi trebuie un cont separat.
              </p>
            ) : (
              <>
                <label className="flex flex-col gap-1">
                  Numele dispecerului
                  <input
                    type="text"
                    autoComplete="off"
                    className="rounded border border-[var(--border)] bg-[var(--surface-card)] px-2 py-1"
                    value={newName}
                    placeholder="Prenume Nume"
                    maxLength={PERSON_NAME_MAX}
                    onChange={(e) => {
                      setNewName(e.target.value);
                      setGrantError(null);
                    }}
                  />
                </label>
                <p className="text-[var(--text-secondary)]">
                  Cu acest nume apare în jurnal tot ce face: apeluri, verificări, predări de tură.
                </p>
                {grantError ? (
                  <p role="alert" className="text-[var(--danger)]">
                    {grantError}
                  </p>
                ) : null}
                <div>
                  <button
                    onClick={grant}
                    disabled={busy}
                    className="rounded-md bg-[var(--gold)] px-3 py-1 font-semibold text-black disabled:opacity-60"
                  >
                    Dă rolul de dispecer
                  </button>
                </div>
              </>
            )}
          </div>
        ) : null}
      </section>
    </div>
  );
}
