"use client";

import { SHARE_TEXT, SHIELD_SHARE_TEXT, shieldShareAlert } from "../../../lib/share/share-labels";
import {
  ShareCard,
  ShareHeading,
  ShareMessage,
  SharePosition,
  ShareShell,
  type SharedPosition,
} from "../../../lib/share/share-view";
import { useSharedStatus } from "../../../lib/share/use-shared-status";

interface SharedShieldStatus {
  status: string;
  owner_name?: string | null;
  event_type?: string | null;
  event_status?: string | null;
  position?: SharedPosition | null;
}

export function ShieldShareClient({ token }: { token: string }) {
  const { status, failed } = useSharedStatus<SharedShieldStatus>("get_shared_shield_status", token);

  if (!status) return <ShareMessage text={failed ? SHARE_TEXT.loadFailed : SHARE_TEXT.loading} />;
  if (status.status === "invalid") return <ShareMessage text={SHIELD_SHARE_TEXT.invalid} />;
  if (status.status === "expired") return <ShareMessage text={SHIELD_SHARE_TEXT.expired} />;

  const alert = shieldShareAlert(status.event_type, status.event_status);

  return (
    <ShareShell failed={failed}>
      <ShareHeading
        eyebrow={SHIELD_SHARE_TEXT.eyebrow}
        name={status.owner_name?.trim() || SHIELD_SHARE_TEXT.unnamedOwner}
      />
      {alert ? (
        <ShareCard tone={alert.tone} title={alert.title}>
          <p>{alert.body}</p>
        </ShareCard>
      ) : null}
      <SharePosition
        label={SHIELD_SHARE_TEXT.positionLabel}
        emptyText={SHIELD_SHARE_TEXT.positionEmpty}
        position={status.position}
      />
    </ShareShell>
  );
}
