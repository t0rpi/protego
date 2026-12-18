import { StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import { missionWaitSteps, type WaitStepKey } from "@protego/domain";
import { tokens, ui } from "@protego/ui";

const STEP_TEXT: Record<WaitStepKey, string> = {
  received: "tracking.stepReceived",
  searching: "tracking.stepSearching",
  sending: "tracking.stepSending",
  offer_sent: "tracking.stepOfferSent",
  waiting_answer: "tracking.stepWaitingAnswer",
  agent_confirmed: "tracking.stepAgent",
};

/**
 * What is happening between payment and the agent's departure, as three
 * steps that light up in turn (audit of 2026-12-11, proposal H3): the
 * client is told what goes on, and no time is promised.
 *
 * `offerSent` is the server's answer to "has an offer gone out to
 * agents?" (client_mission_offer_sent). Without an answer the middle
 * step says only what is true either way. Which steps, in which state:
 * `missionWaitSteps` in the domain.
 */
export function MissionWaitSteps({ status, offerSent }: { status: string; offerSent: boolean | null }) {
  const { t } = useTranslation();
  const steps = missionWaitSteps(status, offerSent).map((step) => ({ ...step, label: t(STEP_TEXT[step.key]) }));

  return (
    <View style={styles.list} accessibilityRole="list">
      {steps.map((step) => (
        <View
          key={step.key}
          style={styles.row}
          accessibilityRole="text"
          accessibilityLabel={`${step.label}: ${t(
            step.state === "done" ? "tracking.stepDone" : step.state === "now" ? "tracking.stepNow" : "tracking.stepNext"
          )}`}
        >
          <View style={[styles.mark, step.state === "done" ? styles.markDone : step.state === "now" ? styles.markNow : null]}>
            {step.state === "done" ? (
              <Ionicons name="checkmark" size={13} color={tokens.color.semantic.textOnGold} />
            ) : step.state === "now" ? (
              <View style={styles.dot} />
            ) : null}
          </View>
          <Text style={[styles.label, step.state === "next" ? styles.labelNext : null]}>{step.label}</Text>
        </View>
      ))}
    </View>
  );
}

const MARK = 22;

const styles = StyleSheet.create({
  list: {
    gap: tokens.spacing[3],
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.spacing[3],
  },
  mark: {
    width: MARK,
    height: MARK,
    borderRadius: MARK / 2,
    borderWidth: tokens.border.width,
    borderColor: tokens.color.semantic.border,
    alignItems: "center",
    justifyContent: "center",
  },
  markDone: {
    borderColor: tokens.color.base.gold,
    backgroundColor: tokens.color.base.gold,
  },
  markNow: {
    borderColor: tokens.color.base.gold,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: tokens.color.base.goldHi,
  },
  label: {
    ...ui(600),
    flex: 1,
    fontSize: tokens.typography.size.small,
    color: tokens.color.semantic.textPrimary,
  },
  labelNext: {
    color: tokens.color.semantic.textTertiary,
  },
});
