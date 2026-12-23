import { useRef } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { BackButton, TopBar, tokens, ui } from "@protego/ui";
import { bookingStyles as s } from "./booking-styles";

export interface MissionChatMessage {
  id: string;
  sender_id: string;
  body: string;
  created_at: string;
}

interface MissionChatProps {
  messages: MissionChatMessage[];
  /** The client's own id: their messages sit on the right. */
  ownId: string | undefined;
  draft: string;
  onDraftChange: (text: string) => void;
  onSend: () => void;
  onBack: () => void;
  /**
   * What an empty conversation says. It names who reads what is
   * written, and that differs by side: the client's default speaks of
   * "the mission's agent", which an agent cannot be told.
   */
  emptyText?: string;
}

/**
 * The mission's conversation, on a screen of its own (audit of
 * 2026-12-11, proposal J2): it used to sit at the bottom of the mission
 * screen, under everything else, with its box always open. It is the
 * same conversation; the mission screen opens it from "Mesaj" and keeps
 * refreshing it while it is shown.
 */
export function MissionChat({ messages, ownId, draft, onDraftChange, onSend, onBack, emptyText }: MissionChatProps) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const canSend = draft.trim().length > 0;
  // The newest message is the one to read: the list stays at its end
  // as it grows.
  const list = useRef<ScrollView>(null);

  return (
    <View style={s.container}>
      <TopBar
        title={t("tracking.chatTitle")}
        topInset={insets.top}
        leading={
          <BackButton label={t("tracking.chatBack")} onPress={onBack}>
            <Ionicons name="chevron-back" size={18} color={tokens.color.semantic.textSecondary} />
          </BackButton>
        }
      />
      <ScrollView
        ref={list}
        contentContainerStyle={[s.scroll, styles.scroll]}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => list.current?.scrollToEnd({ animated: false })}
      >
        <Text style={s.note}>{t("chat.monitored")}</Text>
        {messages.length === 0 ? (
          <Text style={[s.note, styles.empty]}>{emptyText ?? t("tracking.chatEmpty")}</Text>
        ) : null}
        {messages.map((message) => {
          const own = message.sender_id === ownId;
          return (
            <View key={message.id} style={[styles.bubble, own ? styles.own : styles.theirs]}>
              <Text style={styles.body}>{message.body}</Text>
            </View>
          );
        })}
      </ScrollView>
      <View style={[styles.composer, { paddingBottom: Math.max(insets.bottom, tokens.spacing[3]) }]}>
        <TextInput
          style={[s.input, styles.input]}
          placeholder={t("chat.placeholder")}
          placeholderTextColor={tokens.color.semantic.textTertiary}
          accessibilityLabel={t("chat.placeholder")}
          value={draft}
          onChangeText={onDraftChange}
          onSubmitEditing={onSend}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("chat.send")}
          accessibilityState={{ disabled: !canSend }}
          aria-disabled={!canSend}
          disabled={!canSend}
          onPress={onSend}
          style={[styles.send, !canSend ? styles.sendOff : null]}
        >
          <Ionicons name="send" size={18} color={tokens.color.semantic.textOnGold} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flexGrow: 1,
    gap: tokens.spacing[2],
    paddingTop: tokens.spacing[2],
  },
  empty: {
    textAlign: "center",
    marginTop: tokens.spacing[6],
  },
  bubble: {
    maxWidth: "82%",
    paddingVertical: tokens.spacing[2],
    paddingHorizontal: tokens.spacing[3],
    borderRadius: tokens.radius.md,
    borderWidth: tokens.border.width,
  },
  own: {
    alignSelf: "flex-end",
    borderColor: tokens.color.base.gold,
    backgroundColor: tokens.color.semantic.accentSoft,
  },
  theirs: {
    alignSelf: "flex-start",
    borderColor: tokens.color.semantic.border,
    backgroundColor: tokens.color.semantic.surfaceCard,
  },
  body: {
    ...ui(500),
    fontSize: tokens.typography.size.small,
    color: tokens.color.semantic.textPrimary,
  },
  composer: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.spacing[2],
    paddingHorizontal: tokens.spacing.gutter,
    paddingTop: tokens.spacing[2],
    borderTopWidth: tokens.border.width,
    borderTopColor: tokens.color.semantic.border,
  },
  input: {
    flex: 1,
    minWidth: 0,
  },
  send: {
    width: 48,
    height: 48,
    borderRadius: tokens.radius.md,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: tokens.color.base.gold,
  },
  sendOff: {
    opacity: 0.35,
  },
});
