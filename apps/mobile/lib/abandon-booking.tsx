import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { Button, tokens, ui } from "@protego/ui";
import { cancelMissionPayment } from "./payments";

interface AbandonBookingProps {
  missionId: string;
  /** The mission is cancelled on the server; the caller leaves the wizard. */
  onAbandoned: () => void;
}

/**
 * The way out of a booking that has already been priced.
 *
 * From the quote on, the wizard has no step to go back to (re-pricing a
 * quoted mission is not a path the state machine has been tested for),
 * so without this the client's only exits were paying or closing the
 * app, and the mission stayed behind as `quoted`. It asks once, then
 * cancels through the same server path a client cancellation always
 * takes (cancel-mission-payment -> cancel_mission_by_client()): for a
 * mission that was never paid for, that is free and touches no card.
 *
 * A quiet text action on purpose: the screen's one gold button stays
 * the way forward, and red is kept for SOS and errors.
 */
export function AbandonBooking({ missionId, onAbandoned }: AbandonBookingProps) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function abandon() {
    setBusy(true);
    setFailed(false);
    try {
      await cancelMissionPayment(missionId);
    } catch {
      setBusy(false);
      setFailed(true);
      return;
    }
    onAbandoned();
  }

  if (!asking) {
    return (
      <Pressable style={styles.link} onPress={() => setAsking(true)} accessibilityRole="button">
        <Text style={styles.linkText}>{t("booking.abandon")}</Text>
      </Pressable>
    );
  }

  return (
    <View style={styles.confirm}>
      <Text style={styles.question}>{t("booking.abandonConfirm")}</Text>
      <Text style={styles.hint}>{t("booking.abandonHint")}</Text>
      {failed ? <Text style={styles.error}>{t("booking.abandonError")}</Text> : null}
      <View style={styles.actions}>
        <Button
          variant="ghost"
          size="sm"
          label={t("booking.abandonNo")}
          disabled={busy}
          onPress={() => {
            setFailed(false);
            setAsking(false);
          }}
        />
        <Button variant="ghost" size="sm" label={t("booking.abandonYes")} loading={busy} onPress={abandon} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  link: {
    alignSelf: "center",
    paddingVertical: tokens.spacing[3],
    paddingHorizontal: tokens.spacing[4],
  },
  linkText: {
    ...ui(600),
    fontSize: tokens.typography.size.small,
    color: tokens.color.semantic.textSecondary,
  },
  confirm: {
    gap: tokens.spacing[2],
    padding: tokens.spacing[4],
    borderRadius: tokens.radius.lg,
    borderWidth: tokens.border.width,
    borderColor: tokens.color.semantic.border,
    backgroundColor: tokens.color.semantic.surfaceCard,
  },
  question: {
    ...ui(700),
    fontSize: tokens.typography.size.body,
    color: tokens.color.semantic.textPrimary,
  },
  hint: {
    ...ui(400),
    fontSize: 12.5,
    lineHeight: 12.5 * tokens.typography.lineHeight.note,
    color: tokens.color.semantic.textSecondary,
  },
  error: {
    ...ui(500),
    fontSize: tokens.typography.size.caption,
    color: tokens.color.base.danger,
  },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: tokens.spacing[2],
    marginTop: tokens.spacing[1],
  },
});
