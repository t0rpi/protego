import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import { FEEDBACK_MAX_LENGTH, feedbackLeft, feedbackText, isRating } from "@protego/domain";
import { Button, Card, tokens, ui } from "@protego/ui";
import { supabase } from "./supabase";
import { bookingStyles as s } from "./booking-styles";
import { formatDate, formatTime } from "./format";

const STARS = [1, 2, 3, 4, 5] as const;

/**
 * The rating of a finished mission (audit of 2026-12-11, proposal K1).
 *
 * One to five stars, chosen and then sent with a button: a rating is
 * given once and cannot be changed, so it is not sent by the tap that
 * chooses it. Once given it is shown as given. The agent never sees who
 * gave which rating; it enters their average, which clients see once
 * there are enough ratings for an average to mean something.
 */
export function MissionRating({ missionId }: { missionId: string }) {
  const { t } = useTranslation();
  // undefined: not asked yet; null: not rated; a number: the rating given.
  const [given, setGiven] = useState<number | null | undefined>(undefined);
  const [chosen, setChosen] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [justSent, setJustSent] = useState(false);

  useEffect(() => {
    let cancelled = false;
    supabase
      .from("mission_ratings")
      .select("stars")
      .eq("mission_id", missionId)
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled) return;
        setGiven(data && isRating(data.stars) ? data.stars : null);
      });
    return () => {
      cancelled = true;
    };
  }, [missionId]);

  async function send() {
    if (!isRating(chosen) || busy) return;
    setBusy(true);
    setFailed(false);
    const { data, error } = await supabase.rpc("rate_mission", { p_mission_id: missionId, p_stars: chosen });
    setBusy(false);
    if (error) {
      setFailed(true);
      return;
    }
    if (data === false) {
      // Rated already, from another phone: what was given then stands.
      const { data: earlier } = await supabase
        .from("mission_ratings")
        .select("stars")
        .eq("mission_id", missionId)
        .maybeSingle();
      setGiven(earlier && isRating(earlier.stars) ? earlier.stars : chosen);
      return;
    }
    setGiven(chosen);
    setJustSent(true);
  }

  if (given === undefined) return null;

  const shown = given ?? chosen;

  return (
    <Card style={styles.card}>
      <Text style={s.cardTitle}>{t(given === null ? "summary.rateTitle" : justSent ? "summary.thanks" : "summary.rated")}</Text>
      <View
        style={styles.stars}
        accessibilityRole={given === null ? "radiogroup" : "text"}
        accessibilityLabel={given === null ? t("summary.rateTitle") : t("summary.ratedValue", { stars: given })}
      >
        {STARS.map((star) => {
          const on = star <= shown;
          const icon = (
            <Ionicons
              name={on ? "star" : "star-outline"}
              size={30}
              color={on ? tokens.color.base.gold : tokens.color.semantic.textTertiary}
            />
          );
          if (given !== null) {
            return (
              <View key={star} style={styles.star}>
                {icon}
              </View>
            );
          }
          return (
            <Pressable
              key={star}
              style={styles.star}
              accessibilityRole="radio"
              accessibilityState={{ checked: chosen === star }}
              aria-checked={chosen === star}
              accessibilityLabel={t("summary.rateStar", { stars: star })}
              onPress={() => {
                setChosen(star);
                setFailed(false);
              }}
            >
              {icon}
            </Pressable>
          );
        })}
      </View>
      {given === null ? (
        <>
          <Text style={s.cardDesc}>{t("summary.rateHint")}</Text>
          {failed ? <Text style={s.error}>{t("summary.rateError")}</Text> : null}
          <Button
            label={t("summary.submit")}
            variant="ghost"
            size="sm"
            disabled={!isRating(chosen)}
            loading={busy}
            onPress={send}
          />
        </>
      ) : null}
    </Card>
  );
}

interface SentMessage {
  id: string;
  body: string;
  created_at: string;
}

/**
 * "Ceva n-a fost în regulă?" (audit of 2026-12-11, proposal K3): a
 * written message to dispatch about a mission that is over.
 *
 * It is not a conversation and not an alarm, and the screen says so: a
 * dispatcher reads it and gets in touch if needed; nothing is promised
 * about when. What the client has sent stays on the screen, so that they
 * know it went.
 */
export function MissionProblem({ missionId }: { missionId: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [sent, setSent] = useState<SentMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    supabase
      .from("mission_feedback")
      .select("id, body, created_at")
      .eq("mission_id", missionId)
      .order("created_at", { ascending: true })
      .then(({ data }) => {
        if (cancelled || !data) return;
        setSent(data);
        // Someone who has written already finds what they wrote.
        if (data.length > 0) setOpen(true);
      });
    return () => {
      cancelled = true;
    };
  }, [missionId]);

  const text = feedbackText(draft);
  const left = feedbackLeft(sent.length);

  async function send() {
    if (!text || busy || left === 0) return;
    setBusy(true);
    setFailed(false);
    const { data, error } = await supabase.rpc("send_mission_feedback", { p_mission_id: missionId, p_body: text });
    setBusy(false);
    if (error || typeof data !== "string") {
      setFailed(true);
      return;
    }
    setSent((before) => [...before, { id: data, body: text, created_at: new Date().toISOString() }]);
    setDraft("");
  }

  if (!open) {
    return (
      <Pressable style={styles.link} accessibilityRole="button" onPress={() => setOpen(true)}>
        <Text style={styles.linkText}>{t("summary.problemLink")}</Text>
      </Pressable>
    );
  }

  return (
    <Card style={styles.card}>
      <Text style={s.cardTitle}>{t("summary.problemTitle")}</Text>
      <Text style={s.cardDesc}>{t("summary.problemNote")}</Text>
      {sent.map((message) => (
        <View key={message.id} style={styles.sent}>
          <Text style={styles.sentBody}>{message.body}</Text>
          <Text style={s.note}>
            {t("summary.problemSentAt", {
              date: formatDate(message.created_at),
              time: formatTime(message.created_at),
            })}
          </Text>
        </View>
      ))}
      {left > 0 ? (
        <>
          <TextInput
            style={[s.input, styles.input]}
            multiline
            maxLength={FEEDBACK_MAX_LENGTH}
            placeholder={t("summary.problemPlaceholder")}
            placeholderTextColor={tokens.color.semantic.textTertiary}
            accessibilityLabel={t("summary.problemPlaceholder")}
            value={draft}
            onChangeText={(value) => {
              setDraft(value);
              setFailed(false);
            }}
          />
          {failed ? <Text style={s.error}>{t("summary.problemError")}</Text> : null}
          <Button
            label={t("summary.problemSend")}
            variant="ghost"
            size="sm"
            disabled={!text}
            loading={busy}
            onPress={send}
          />
        </>
      ) : (
        <Text style={s.note}>{t("summary.problemLimit")}</Text>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: tokens.spacing[3],
  },
  stars: {
    flexDirection: "row",
    gap: tokens.spacing[1],
  },
  // A star to tap is as large as a finger, not as large as its drawing.
  star: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  link: {
    alignSelf: "center",
    paddingVertical: tokens.spacing[3],
    paddingHorizontal: tokens.spacing[4],
  },
  linkText: {
    ...ui(600),
    fontSize: tokens.typography.size.small,
    color: tokens.color.semantic.textSecondary,
    textDecorationLine: "underline",
  },
  input: {
    minHeight: 96,
    textAlignVertical: "top",
  },
  sent: {
    gap: 2,
    paddingLeft: tokens.spacing[3],
    borderLeftWidth: 2,
    borderLeftColor: tokens.color.semantic.border,
  },
  sentBody: {
    ...ui(500),
    fontSize: tokens.typography.size.small,
    color: tokens.color.semantic.textPrimary,
  },
});
