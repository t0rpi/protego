import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { teamProgress } from "@protego/domain";
import { bookingStyles as s } from "./booking-styles";
import { supabase } from "./supabase";

/**
 * The team of a mission, as an agent on it sees it (mission_team(): the
 * registered names of the agents who have accepted, lead first, and
 * which one is the reader). Nothing else about a colleague.
 */
export interface TeamMember {
  name: string;
  isLead: boolean;
  isMe: boolean;
}

/** Read again whenever `refreshSignal` changes: a team fills and changes while the screen is open. */
export function useMissionTeam(missionId: string | undefined, enabled: boolean, refreshSignal: number): TeamMember[] {
  const [team, setTeam] = useState<TeamMember[]>([]);
  useEffect(() => {
    if (!missionId || !enabled) return;
    let stale = false;
    void supabase.rpc("mission_team", { p_mission_id: missionId }).then(({ data, error }) => {
      if (stale || error || !data) return;
      setTeam(data.map((row) => ({ name: row.agent_name, isLead: row.is_lead, isMe: row.is_me })));
    });
    return () => {
      stale = true;
    };
  }, [missionId, enabled, refreshSignal]);
  return enabled ? team : [];
}

/** Who is on the team and how far it is from complete. */
export function MissionTeamCard({ team, agentCount, accepted }: { team: TeamMember[]; agentCount: number; accepted: number }) {
  const { t } = useTranslation();
  const progress = teamProgress(agentCount, Math.max(accepted, team.length));
  return (
    <View style={s.card}>
      <Text style={s.label}>{t("agentApp.teamTitle")}</Text>
      <Text style={s.cardTitle}>{t("agentApp.teamProgress", { accepted: progress.accepted, needed: progress.needed })}</Text>
      {team.map((member, index) => {
        const tags = [member.isLead ? t("agentApp.teamLeadTag") : null, member.isMe ? t("agentApp.teamYouTag") : null].filter(Boolean);
        return (
          <Text key={`${member.name}-${index}`} style={s.cardDesc}>
            {tags.length > 0 ? `${member.name} · ${tags.join(" · ")}` : member.name}
          </Text>
        );
      })}
    </View>
  );
}
