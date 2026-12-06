"use client";

import { MISSION_SHARE_TEXT, SHARE_TEXT, missionShareStage } from "../../../lib/share/share-labels";
import {
  ShareCard,
  ShareHeading,
  ShareMessage,
  SharePosition,
  ShareShell,
  type SharedPosition,
} from "../../../lib/share/share-view";
import { useSharedStatus } from "../../../lib/share/use-shared-status";

interface SharedMissionStatus {
  status: string;
  client_name?: string | null;
  agent_name?: string | null;
  position?: SharedPosition | null;
  /** Set once the mission is done (status "arrived" or "ended"). */
  ended_at?: string | null;
}

export function MissionShareClient({ token }: { token: string }) {
  const { status, failed } = useSharedStatus<SharedMissionStatus>("get_shared_mission_status", token);

  if (!status) return <ShareMessage text={failed ? SHARE_TEXT.loadFailed : SHARE_TEXT.loading} />;
  if (status.status === "invalid") return <ShareMessage text={MISSION_SHARE_TEXT.invalid} />;
  if (status.status === "expired") return <ShareMessage text={MISSION_SHARE_TEXT.expired} />;
  if (status.status === "cancelled") return <ShareMessage text={MISSION_SHARE_TEXT.cancelled} />;

  // The mission is done: how it ended and when, nothing else.
  if (status.status === "arrived" || status.status === "ended") {
    const arrived = status.status === "arrived";
    const time = status.ended_at
      ? new Date(status.ended_at).toLocaleTimeString("ro-RO", { hour: "2-digit", minute: "2-digit" })
      : "";
    return (
      <ShareShell failed={failed}>
        <ShareHeading
          eyebrow={MISSION_SHARE_TEXT.eyebrow}
          name={status.client_name?.trim() || MISSION_SHARE_TEXT.unnamedClient}
        />
        <ShareCard
          tone={arrived ? "ok" : "plain"}
          title={arrived ? MISSION_SHARE_TEXT.arrivedTitle : MISSION_SHARE_TEXT.endedTitle}
        >
          <p>{arrived ? MISSION_SHARE_TEXT.arrivedBody(time) : MISSION_SHARE_TEXT.endedBody(time)}</p>
        </ShareCard>
        <p className="text-xs text-[var(--text-secondary)]">{MISSION_SHARE_TEXT.afterEndNote}</p>
      </ShareShell>
    );
  }

  const stage = missionShareStage(status.status);
  const agentName = status.agent_name?.trim();

  return (
    <ShareShell failed={failed}>
      <ShareHeading
        eyebrow={MISSION_SHARE_TEXT.eyebrow}
        name={status.client_name?.trim() || MISSION_SHARE_TEXT.unnamedClient}
      />
      <ShareCard tone="gold" title={stage.title}>
        <p>{stage.body}</p>
        {agentName ? <p className="mt-1">{MISSION_SHARE_TEXT.agent(agentName)}</p> : null}
      </ShareCard>
      <SharePosition
        label={MISSION_SHARE_TEXT.positionLabel}
        emptyText={MISSION_SHARE_TEXT.positionEmpty}
        position={status.position}
      />
    </ShareShell>
  );
}
