"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "../../../../lib/supabase/client";
import { agentDisplayName, missionStatusLabel, serviceLabel } from "../../../../lib/labels";

/**
 * "Mesaje clienți": what clients write to dispatch about a mission that
 * is over ("Ceva n-a fost în regulă?" on the client's end screen;
 * 20261222100001_mission_feedback.sql). Not a chat and not an alarm.
 * The dispatcher reads the message with the mission next to it, does
 * what it calls for, and marks it as taken up; who took it up and when
 * stay on record, and the first one stands.
 */

interface FeedbackRow {
  id: string;
  missionId: string;
  body: string;
  createdAt: string;
  handledAt: string | null;
  handledBy: string | null;
  clientName: string | null;
  handlerName: string | null;
  mission: {
    status: string;
    serviceKey: string | null;
    pickup: string | null;
    destination: string | null;
    createdAt: string;
  } | null;
  agents: string[];
  stars: number | null;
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

export function FeedbackTab({ onChanged }: { onChanged?: () => void }) {
  const [rows, setRows] = useState<FeedbackRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const supabase = createClient();
    const { data: messages, error } = await supabase
      .from("mission_feedback")
      .select("id, mission_id, client_id, body, created_at, handled_at, handled_by")
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) {
      setLoadError(error.message);
      setRows([]);
      return;
    }
    setLoadError(null);
    const list = messages ?? [];
    const missionIds = Array.from(new Set(list.map((row) => row.mission_id)));
    const personIds = Array.from(
      new Set(list.flatMap((row) => [row.client_id, row.handled_by]).filter((id): id is string => Boolean(id)))
    );
    if (missionIds.length === 0) {
      setRows([]);
      return;
    }

    const [{ data: missions }, { data: offers }, { data: ratings }] = await Promise.all([
      supabase
        .from("missions")
        .select("id, status, pickup_address, destination_address, created_at, services(key)")
        .in("id", missionIds),
      supabase.from("mission_offers").select("mission_id, agent_id").in("mission_id", missionIds).eq("status", "accepted"),
      supabase.from("mission_ratings").select("mission_id, stars").in("mission_id", missionIds),
    ]);
    const agentIds = Array.from(new Set((offers ?? []).map((offer) => offer.agent_id)));
    const { data: people } = await supabase
      .from("profiles")
      .select("id, full_name")
      .in("id", Array.from(new Set([...personIds, ...agentIds])));
    const nameOf = new Map((people ?? []).map((person) => [person.id, person.full_name]));

    setRows(
      list.map((row) => {
        const mission = (missions ?? []).find((candidate) => candidate.id === row.mission_id) ?? null;
        return {
          id: row.id,
          missionId: row.mission_id,
          body: row.body,
          createdAt: row.created_at,
          handledAt: row.handled_at,
          handledBy: row.handled_by,
          clientName: nameOf.get(row.client_id) ?? null,
          handlerName: row.handled_by ? (nameOf.get(row.handled_by) ?? null) : null,
          mission: mission
            ? {
                status: mission.status,
                serviceKey: (mission as unknown as { services: { key: string } | null }).services?.key ?? null,
                pickup: mission.pickup_address,
                destination: mission.destination_address,
                createdAt: mission.created_at,
              }
            : null,
          agents: (offers ?? [])
            .filter((offer) => offer.mission_id === row.mission_id)
            .map((offer) => agentDisplayName(nameOf.get(offer.agent_id) ?? null, offer.agent_id)),
          stars: (ratings ?? []).find((rating) => rating.mission_id === row.mission_id)?.stars ?? null,
        };
      })
    );
  }, []);

  useEffect(() => {
    // The first read and then one every half minute: these are not
    // alarms, and nothing here needs the second.
    const first = setTimeout(load, 0);
    const interval = setInterval(load, 30000);
    return () => {
      clearTimeout(first);
      clearInterval(interval);
    };
  }, [load]);

  async function takeUp(id: string) {
    setBusyId(id);
    setNotice(null);
    const supabase = createClient();
    const { data, error } = await supabase.rpc("handle_mission_feedback", { p_feedback_id: id });
    setBusyId(null);
    if (error) {
      setNotice(`Mesajul nu a putut fi marcat: ${error.message}`);
      return;
    }
    if (data === false) setNotice("Un coleg a preluat deja acest mesaj.");
    await load();
    onChanged?.();
  }

  if (rows === null) return <p className="text-sm text-[var(--text-secondary)]">Se încarcă…</p>;

  const waiting = rows.filter((row) => row.handledAt === null);
  const done = rows.filter((row) => row.handledAt !== null);

  function card(row: FeedbackRow) {
    return (
      <li key={row.id} className="rounded-lg border border-[var(--border)] bg-[var(--surface-card)] p-4">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2 text-xs text-[var(--text-secondary)]">
          <span>
            <span className="font-semibold text-[var(--text-primary)]">{row.clientName ?? "Client fără nume"}</span>
            {" · "}
            {formatWhen(row.createdAt)}
          </span>
          {row.stars !== null ? <span>Nota dată misiunii: {row.stars} din 5</span> : null}
        </div>
        <p className="whitespace-pre-wrap break-words text-sm text-[var(--text-primary)]">{row.body}</p>
        <div className="mt-3 border-t border-[var(--border)] pt-3 text-xs text-[var(--text-secondary)]">
          {row.mission ? (
            <>
              <p>
                {row.mission.serviceKey ? serviceLabel(row.mission.serviceKey) : "Misiune"} din{" "}
                {formatWhen(row.mission.createdAt)} · {missionStatusLabel(row.mission.status)}
              </p>
              <p>
                {row.mission.pickup ?? "fără loc de întâlnire"}
                {row.mission.destination ? ` → ${row.mission.destination}` : ""}
              </p>
              <p>{row.agents.length > 0 ? `Agent: ${row.agents.join(", ")}` : "Niciun agent nu a preluat misiunea."}</p>
            </>
          ) : (
            <p>Misiunea nu mai poate fi citită.</p>
          )}
        </div>
        <div className="mt-3 flex items-center justify-between gap-3">
          {row.handledAt ? (
            <span className="text-xs text-[var(--text-secondary)]">
              Preluat de {row.handlerName ?? "un coleg"} · {formatWhen(row.handledAt)}
            </span>
          ) : (
            <>
              <span className="text-xs text-[var(--text-secondary)]">
                Clientul nu vede un răspuns în aplicație: dacă e nevoie, îl suni.
              </span>
              <button
                onClick={() => takeUp(row.id)}
                disabled={busyId === row.id}
                className="rounded-md border border-[var(--gold)] px-3 py-1.5 text-sm font-semibold text-[var(--gold)] disabled:opacity-50"
              >
                {busyId === row.id ? "Se marchează…" : "Am preluat"}
              </button>
            </>
          )}
        </div>
      </li>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {loadError ? <p className="text-sm text-[var(--danger)]">{loadError}</p> : null}
      {notice ? <p className="text-sm text-[var(--text-secondary)]">{notice}</p> : null}

      <h2 className="text-sm font-semibold text-[var(--text-primary)]">
        {waiting.length === 0
          ? "Niciun mesaj nu așteaptă."
          : waiting.length === 1
            ? "Un mesaj așteaptă"
            : `${waiting.length} mesaje așteaptă`}
      </h2>
      {waiting.length > 0 ? <ul className="flex flex-col gap-3">{waiting.map(card)}</ul> : null}

      {done.length > 0 ? (
        <>
          <h2 className="mt-2 text-sm font-semibold text-[var(--text-secondary)]">Preluate</h2>
          <ul className="flex flex-col gap-3 opacity-80">{done.map(card)}</ul>
        </>
      ) : null}

      <p className="text-xs text-[var(--text-secondary)]">
        Aici ajunge ce scrie un client la „Ceva n-a fost în regulă?”, după ce misiunea s-a încheiat sau a fost anulată. Nu e o
        alarmă; alarmele sunt în „Alerte SOS”. Agentul misiunii nu vede aceste mesaje. Se arată ultimele 100.
      </p>
    </div>
  );
}
