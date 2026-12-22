import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { agentStillToMeet, assignedAgentFacts, showsAssignedAgent, type AssignedAgentFacts } from "@protego/domain";
import { Card, tokens, ui } from "@protego/ui";
import { bookingStyles as s } from "./booking-styles";
import { supabase } from "./supabase";

/**
 * "Who is coming": the agent who accepted the client's mission, as the
 * server lets the client see them (client_mission_agents: the name, the
 * rating if any, missions carried out, and the series and number of the
 * professional certificate once the company has verified it). The
 * client could not read any of it before, so the mission screen named
 * nobody.
 */

/** Null when the read failed: what is on screen stays, the next read tries again. */
export async function fetchMissionAgents(missionId: string): Promise<AssignedAgentFacts[] | null> {
  const { data, error } = await supabase.rpc("client_mission_agents", { p_mission_id: missionId });
  if (error || !data) return null;
  return data.map((row) =>
    assignedAgentFacts({
      name: row.agent_name,
      rating: row.rating,
      missionsDone: row.missions_done,
      certificateSeries: row.certificate_series,
      certificateNumber: row.certificate_number,
    })
  );
}

/**
 * While a team is still filling (the mission is paid and waits for its
 * agents): how many have accepted so far. Null until the first answer,
 * and when the mission has no team or is not waiting.
 */
export function useTeamAcceptedCount(missionId: string | undefined, enabled: boolean, refreshSignal: number): number | null {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    if (!missionId || !enabled) return;
    let stale = false;
    void fetchMissionAgents(missionId).then((agents) => {
      if (!stale && agents) setCount(agents.length);
    });
    return () => {
      stale = true;
    };
  }, [missionId, enabled, refreshSignal]);
  return enabled ? count : null;
}

/**
 * The agents to show for a mission in a given status. Nobody before an
 * agent accepts or once the mission is called off. While the agent is
 * still to be met the card is read again with every refresh of the
 * mission (`refreshSignal`), because a dispatcher can hand the mission
 * to someone else and the name on screen is what the client checks at
 * the door. After they have met, it is read once per status.
 */
export function useMissionAgents(
  missionId: string | undefined,
  status: string | undefined,
  refreshSignal: number
): AssignedAgentFacts[] {
  const [agents, setAgents] = useState<AssignedAgentFacts[]>([]);
  const shown = status ? showsAssignedAgent(status) : false;
  const signal = status && agentStillToMeet(status) ? refreshSignal : 0;

  useEffect(() => {
    if (!missionId || !shown) {
      // An agent who gave the mission up must not stay on screen until
      // the next one's card arrives.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setAgents([]);
      return;
    }
    let stale = false;
    void fetchMissionAgents(missionId).then((next) => {
      if (!stale && next) setAgents(next);
    });
    return () => {
      stale = true;
    };
  }, [missionId, shown, status, signal]);

  return shown ? agents : [];
}

/** Up to two initials for the round badge next to the name. */
function initials(name: string | null): string {
  if (!name) return "";
  return name
    .split(/\s+/)
    .filter((word) => /^\p{L}/u.test(word))
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join("");
}

export function AssignedAgentCard({ agents, status }: { agents: AssignedAgentFacts[]; status: string }) {
  const { t, i18n } = useTranslation();
  if (agents.length === 0) return null;
  const team = agents.length > 1;

  return (
    <Card style={styles.card}>
      <Text style={[s.label, styles.label]}>{t(team ? "tracking.agentCardTeamLabel" : "tracking.agentCardLabel")}</Text>
      {agents.map((agent, index) => {
        const facts = [
          agent.rating !== null
            ? t("tracking.agentRating", {
                rating: agent.rating.toLocaleString(i18n.language, {
                  minimumFractionDigits: 1,
                  maximumFractionDigits: 1,
                }),
              })
            : null,
          agent.missionsDone !== null ? t("tracking.agentMissions", { count: agent.missionsDone }) : null,
        ].filter((fact): fact is string => fact !== null);
        const badge = initials(agent.name);
        return (
          // The server gives no id for an agent, and the list does not reorder.
          <View key={index} style={styles.row}>
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{badge || "•"}</Text>
            </View>
            <View style={styles.text}>
              <Text style={styles.name}>{agent.name ?? t("tracking.agentUnnamed")}</Text>
              {facts.length > 0 ? <Text style={s.cardDesc}>{facts.join(" · ")}</Text> : null}
              {agent.certificate ? (
                <Text style={s.cardDesc}>
                  {t("tracking.agentCertificate", {
                    series: agent.certificate.series,
                    number: agent.certificate.number,
                  })}
                </Text>
              ) : null}
            </View>
          </View>
        );
      })}
      {agentStillToMeet(status) ? (
        <Text style={s.cardDesc}>{t(team ? "tracking.agentCheckHintTeam" : "tracking.agentCheckHint")}</Text>
      ) : null}
    </Card>
  );
}

const BADGE = 44;

const styles = StyleSheet.create({
  card: {
    gap: tokens.spacing[3],
  },
  label: {
    marginBottom: 0,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.spacing[3],
  },
  badge: {
    width: BADGE,
    height: BADGE,
    borderRadius: BADGE / 2,
    borderWidth: tokens.border.width,
    borderColor: tokens.color.base.gold,
    backgroundColor: tokens.color.semantic.accentSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: {
    ...ui(700),
    color: tokens.color.base.goldHi,
    fontSize: tokens.typography.size.body,
  },
  text: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  name: {
    ...ui(800),
    color: tokens.color.semantic.textPrimary,
    fontSize: 18,
  },
});
