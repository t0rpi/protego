import { useState } from "react";
import { ActivityIndicator, Image, ScrollView, StyleSheet, Text, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { identityPhotoPath } from "@protego/domain";
import { BackButton, Banner, Button, TopBar, tokens, ui } from "@protego/ui";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth-context";
import { useIdentityStatus } from "../../lib/identity";

type Slot = "idCard" | "selfie";

interface Taken {
  /** Shown back to the client, from their own device. */
  uri: string;
  /** Where the photo is kept on the server. */
  path: string;
}

/**
 * Sends one photo to the client's own folder on the server. Returns
 * where it is kept, or null when it did not get there.
 *
 * The photo goes out as plain bytes. Handed over as a file object, the
 * storage client wraps it in a form, and on a phone that form sends
 * only parts that name a file on the device: the photo would arrive
 * empty. Bytes are sent as they are, on a phone and in a browser alike.
 */
async function uploadIdentityPhoto(
  userId: string,
  slot: Slot,
  uri: string,
  mimeType: string | null | undefined
): Promise<string | null> {
  try {
    const bytes = await (await fetch(uri)).arrayBuffer();
    if (bytes.byteLength === 0) return null;
    const path = identityPhotoPath(userId, slot, mimeType, Date.now());
    const { error } = await supabase.storage
      .from("identity-documents")
      .upload(path, bytes, { contentType: mimeType ?? "image/jpeg" });
    return error ? null : path;
  } catch {
    return null;
  }
}

/**
 * The identity check (PRD §7): a photo of the identity card and a photo
 * of the client's face, sent to the dispatch office, where a person
 * looks at them (review_identity_verification on the server). Nothing
 * here is read or compared by a program, and the screen says so.
 *
 * It belongs to the signed-in client's screens. It used to sit with the
 * sign-in screens, which a signed-in client cannot open, so the card on
 * Home led nowhere.
 *
 * What the screen shows follows where the client stands: nothing sent
 * (the two photos and the button), waiting for the office, refused
 * (with the reason the office wrote, and the photos again), approved.
 */
export default function VerifyIdentityScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const identity = useIdentityStatus(userId, { watch: true });

  const [taken, setTaken] = useState<Partial<Record<Slot, Taken>>>({});
  const [uploading, setUploading] = useState<Slot | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const leave = () => (router.canGoBack() ? router.back() : router.replace("/"));

  async function takePhoto(slot: Slot) {
    if (!userId || uploading) return;
    setError(null);

    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      setError(t("idv.cameraRefused"));
      return;
    }
    const result = await ImagePicker.launchCameraAsync({ quality: 0.7 });
    if (result.canceled) return;
    const asset = result.assets[0];
    if (!asset) return;

    setUploading(slot);
    const path = await uploadIdentityPhoto(userId, slot, asset.uri, asset.mimeType);
    setUploading(null);
    if (!path) {
      setError(t("idv.photoFailed"));
      return;
    }
    setTaken((before) => ({ ...before, [slot]: { uri: asset.uri, path } }));
  }

  async function send() {
    if (!userId || !taken.idCard || !taken.selfie || submitting) return;
    setError(null);
    setSubmitting(true);
    const { error: insertError } = await supabase.from("identity_verifications").insert({
      user_id: userId,
      id_card_path: taken.idCard.path,
      selfie_path: taken.selfie.path,
    });
    if (insertError) {
      setSubmitting(false);
      setError(t("idv.sendFailed"));
      return;
    }
    setTaken({});
    await identity.refresh();
    setSubmitting(false);
  }

  const state = identity.state;
  const asksForPhotos = state === "none" || state === "rejected";

  return (
    <View style={styles.page}>
      <TopBar
        title={t("idv.title")}
        topInset={insets.top}
        leading={
          <BackButton label={t("common.back")} onPress={leave}>
            <Ionicons name="chevron-back" size={18} color={tokens.color.semantic.textSecondary} />
          </BackButton>
        }
      />
      <ScrollView
        contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + tokens.spacing[6] }]}
      >
        {state === null ? (
          <ActivityIndicator color={tokens.color.base.gold} style={styles.wait} />
        ) : null}

        {state === "verified" ? (
          <>
            <Banner tone="success" title={t("idv.verifiedTitle")}>
              {t("idv.verifiedBody")}
            </Banner>
            <Button label={t("common.back")} variant="ghost" onPress={leave} />
          </>
        ) : null}

        {state === "pending" ? (
          <>
            <Banner tone="review" title={t("idv.pendingTitle")}>
              {t("idv.pendingBody")}
            </Banner>
            <Text style={styles.note}>{t("idv.whoSees")}</Text>
            <Button label={t("common.back")} variant="ghost" onPress={leave} />
          </>
        ) : null}

        {asksForPhotos ? (
          <>
            {state === "rejected" ? (
              <Banner tone="warn" title={t("idv.rejectedTitle")}>
                {identity.note
                  ? t("idv.rejectedBodyReason", { reason: identity.note })
                  : t("idv.rejectedBody")}
              </Banner>
            ) : null}
            <Text style={styles.intro}>{t("idv.intro")}</Text>

            {(["idCard", "selfie"] as const).map((slot) => {
              const photo = taken[slot];
              return (
                <View key={slot} style={styles.step}>
                  <Text style={styles.stepTitle} accessibilityRole="header">
                    {t(slot === "idCard" ? "idv.idCard" : "idv.selfie")}
                  </Text>
                  <Text style={styles.note}>
                    {t(slot === "idCard" ? "idv.idCardDesc" : "idv.selfieDesc")}
                  </Text>
                  {photo ? (
                    <Image
                      source={{ uri: photo.uri }}
                      style={styles.photo}
                      resizeMode="cover"
                      accessibilityLabel={t(
                        slot === "idCard" ? "idv.idCardTaken" : "idv.selfieTaken"
                      )}
                    />
                  ) : null}
                  <Button
                    label={t(
                      photo ? "idv.retake" : slot === "idCard" ? "idv.takeIdCard" : "idv.takeSelfie"
                    )}
                    variant="ghost"
                    loading={uploading === slot}
                    disabled={uploading !== null || submitting}
                    onPress={() => takePhoto(slot)}
                  />
                </View>
              );
            })}

            {error ? (
              <Text style={styles.error} accessibilityRole="alert">
                {error}
              </Text>
            ) : null}

            <Button
              label={t("idv.finish")}
              loading={submitting}
              disabled={!taken.idCard || !taken.selfie || uploading !== null}
              onPress={send}
            />
            <Text style={styles.note}>{t("idv.whoSees")}</Text>
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: tokens.color.semantic.surfaceApp },
  body: { padding: tokens.spacing.gutter, gap: tokens.spacing[4] },
  wait: { marginTop: tokens.spacing[8] },
  intro: { ...ui(500), fontSize: 15, lineHeight: 22, color: tokens.color.semantic.textSecondary },
  step: { gap: tokens.spacing[2] },
  stepTitle: { ...ui(700), fontSize: 16, color: tokens.color.semantic.textPrimary },
  note: { ...ui(500), fontSize: 13, lineHeight: 19, color: tokens.color.semantic.textSecondary },
  photo: { height: 160, borderRadius: 12, backgroundColor: tokens.color.semantic.surfaceCard },
  error: { ...ui(600), fontSize: 14, lineHeight: 20, color: tokens.color.base.danger },
});
