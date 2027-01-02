import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { PERSON_NAME_MAX, normalizePersonName } from "@protego/domain";
import type { Database } from "@protego/supabase";
import { Badge, Button, Card, CardSkeleton, Chip, tokens } from "@protego/ui";
import { supabase } from "../../../lib/supabase";
import { useAuth } from "../../../lib/auth-context";
import { CloseAccount } from "../../../lib/close-account";
import { LegalDocuments } from "../../../lib/legal-links";
import { currentAudience } from "../../../lib/entrance";
import { bookingStyles as s } from "../../../lib/booking-styles";
import { PERSON_RELATION_KEY } from "../../../lib/enum-labels";

type PersonRelation = Database["public"]["Enums"]["protected_person_relation"];

/** The same four the booking offers under "Pentru cineva drag". */
const NEW_PERSON_RELATIONS: readonly PersonRelation[] = ["child", "parent", "partner", "other"];

interface ProfileRow {
  full_name: string | null;
  verification_level: number;
}

interface ProtectedPerson {
  id: string;
  full_name: string;
  relation: string;
}

/**
 * Client Profile tab (design/HANDOFF.md §5 inventory: "profil & persoane
 * · abonamente placeholder"; i18n's profile and subs namespaces already
 * existed, unused until this Pass A screen). Subscriptions section stays a
 * visual-only placeholder — post-MVP per §5/PRD §9, same as the design
 * spec calls for.
 */
export default function ProfileScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { session } = useAuth();
  const [profile, setProfile] = useState<ProfileRow | null>(null);
  const [persons, setPersons] = useState<ProtectedPerson[]>([]);
  // The client's own name. Written here once; the agent who comes looks
  // for the client by it. After the office has checked the client's
  // identity (level 2) the server no longer lets the client change it.
  const [editingName, setEditingName] = useState(false);
  const [typedName, setTypedName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [nameSaved, setNameSaved] = useState(false);
  const [savingName, setSavingName] = useState(false);

  async function saveName() {
    if (!session) return;
    const name = normalizePersonName(typedName);
    if (name === null) {
      setNameError(t("profile.nameInvalid"));
      return;
    }
    setSavingName(true);
    const { data, error } = await supabase
      .from("profiles")
      .update({ full_name: name })
      .eq("id", session.user.id)
      .select("full_name, verification_level")
      .single();
    setSavingName(false);
    if (error || !data) {
      setNameError(t(error?.code === "42501" ? "profile.nameLocked" : "profile.nameSaveFailed"));
      return;
    }
    setProfile(data);
    setEditingName(false);
    setNameSaved(true);
  }

  useEffect(() => {
    if (!session) return;
    // A rejected fetch here (network failure) would otherwise leave
    // `profile` at `null` forever, stranding this screen on the loading
    // spinner — same fix as the Home tab's profile fetch.
    supabase
      .from("profiles")
      .select("full_name, verification_level")
      .eq("id", session.user.id)
      .single()
      .then(
        ({ data }) => setProfile(data),
        () => setProfile({ full_name: null, verification_level: 1 })
      );

    supabase
      .from("protected_persons")
      .select("id, full_name, relation")
      .eq("owner_id", session.user.id)
      .order("created_at", { ascending: true })
      .then(
        ({ data }) => setPersons(data ?? []),
        () => setPersons([])
      );
  }, [session]);

  // The people the client books protection for. Saved here or in the
  // booking ("Pentru cineva drag"); the booking offers them by name.
  const [addingPerson, setAddingPerson] = useState(false);
  const [personName, setPersonName] = useState("");
  const [personRelation, setPersonRelation] = useState<PersonRelation | null>(null);
  const [personError, setPersonError] = useState<string | null>(null);
  const [personNotice, setPersonNotice] = useState<string | null>(null);
  const [savingPerson, setSavingPerson] = useState(false);
  /** The person whose removal is being asked about; a second press removes. */
  const [removingId, setRemovingId] = useState<string | null>(null);

  function openPersonForm() {
    setAddingPerson(true);
    setPersonName("");
    setPersonRelation(null);
    setPersonError(null);
    setPersonNotice(null);
    setRemovingId(null);
  }

  async function savePerson() {
    if (!session) return;
    const name = normalizePersonName(personName);
    if (name === null) {
      setPersonError(t("profile.personNameInvalid"));
      return;
    }
    if (personRelation === null) {
      setPersonError(t("profile.personRelationMissing"));
      return;
    }
    setSavingPerson(true);
    const { data, error } = await supabase
      .from("protected_persons")
      .insert({ owner_id: session.user.id, full_name: name, relation: personRelation })
      .select("id, full_name, relation")
      .single();
    setSavingPerson(false);
    if (error || !data) {
      setPersonError(t("booking.personSaveError"));
      return;
    }
    setPersons((list) => [...list, data]);
    setAddingPerson(false);
    setPersonNotice(t("profile.personSaved", { name: data.full_name }));
  }

  async function removePerson(person: ProtectedPerson) {
    setSavingPerson(true);
    const { error } = await supabase.from("protected_persons").delete().eq("id", person.id);
    setSavingPerson(false);
    setRemovingId(null);
    if (error) {
      // A person a mission was booked for stays: the mission keeps who it was for.
      setPersonNotice(
        t(error.code === "23503" ? "profile.personRemoveUsed" : "profile.personRemoveFailed", { name: person.full_name })
      );
      return;
    }
    setPersons((list) => list.filter((row) => row.id !== person.id));
    setPersonNotice(t("profile.personRemoved", { name: person.full_name }));
  }

  if (!profile) {
    // P2i QA fix: was a bare spinner on a blank screen for up to ~6s.
    return (
      <View style={styles.container}>
        <ScrollView contentContainerStyle={styles.scroll}>
          <CardSkeleton />
          <CardSkeleton />
        </ScrollView>
      </View>
    );
  }

  const hasName = Boolean(profile.full_name?.trim());
  const nameLocked = profile.verification_level >= 2;

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>{t("profile.title")}</Text>

        <Card style={styles.card}>
          {hasName ? (
            <Text style={styles.name}>{profile.full_name}</Text>
          ) : (
            <>
              <Text style={styles.name}>{t("profile.nameMissingTitle")}</Text>
              <Text style={s.note}>{t("profile.nameMissingBody")}</Text>
            </>
          )}
          {profile.verification_level >= 2 ? <Badge label={t("profile.verified")} tone="gold" check /> : null}
          {nameSaved && !editingName ? <Text style={s.note}>{t("profile.nameSaved")}</Text> : null}
          {nameLocked ? (
            <Text style={s.note}>{t(hasName ? "profile.nameVerifiedNote" : "profile.nameByOfficeNote")}</Text>
          ) : editingName || !hasName ? (
            <>
              <Text style={s.label}>{t("profile.nameLabel")}</Text>
              <TextInput
                style={s.input}
                value={typedName}
                onChangeText={(text) => {
                  setTypedName(text);
                  setNameError(null);
                  setNameSaved(false);
                }}
                placeholder={t("profile.namePlaceholder")}
                placeholderTextColor={tokens.color.semantic.textTertiary}
                accessibilityLabel={t("profile.nameLabel")}
                autoCapitalize="words"
                autoCorrect={false}
                maxLength={PERSON_NAME_MAX}
              />
              {nameError ? (
                <Text style={s.error} accessibilityRole="alert">
                  {nameError}
                </Text>
              ) : null}
              <Button label={t("profile.nameSave")} onPress={saveName} disabled={savingName} />
              {hasName ? (
                <Button
                  label={t("profile.nameCancel")}
                  variant="ghost"
                  onPress={() => {
                    setEditingName(false);
                    setNameError(null);
                  }}
                />
              ) : null}
            </>
          ) : (
            <Button
              label={t("profile.nameChange")}
              variant="ghost"
              onPress={() => {
                setTypedName(profile.full_name ?? "");
                setNameError(null);
                setNameSaved(false);
                setEditingName(true);
              }}
            />
          )}
        </Card>

        <Text style={styles.sectionLabel}>{t("profile.persons")}</Text>
        <Text style={s.note}>{t("profile.personsWhy")}</Text>
        {persons.map((person) => (
          <Card key={person.id} style={styles.card}>
            <Text style={styles.personName}>{person.full_name}</Text>
            <Text style={styles.addPersonDesc}>
              {PERSON_RELATION_KEY[person.relation] ? t(PERSON_RELATION_KEY[person.relation]) : t("booking.savedPerson")}
            </Text>
            {removingId === person.id ? (
              <>
                <Text style={s.note}>{t("profile.personRemoveAsk", { name: person.full_name })}</Text>
                <Button
                  label={t("profile.personRemoveYes")}
                  variant="ghost"
                  onPress={() => removePerson(person)}
                  disabled={savingPerson}
                />
                <Button label={t("profile.nameCancel")} variant="ghost" onPress={() => setRemovingId(null)} />
              </>
            ) : (
              <Button
                label={t("profile.personRemove")}
                variant="ghost"
                accessibilityLabel={t("profile.personRemoveLabel", { name: person.full_name })}
                onPress={() => {
                  setRemovingId(person.id);
                  setPersonNotice(null);
                }}
              />
            )}
          </Card>
        ))}
        {personNotice ? (
          <Text style={s.note} accessibilityLiveRegion="polite">
            {personNotice}
          </Text>
        ) : null}
        <Card style={styles.card}>
          {addingPerson ? (
            <>
              <Text style={s.label}>{t("profile.personNameLabel")}</Text>
              <TextInput
                style={s.input}
                value={personName}
                onChangeText={(text) => {
                  setPersonName(text);
                  setPersonError(null);
                }}
                placeholder={t("profile.namePlaceholder")}
                placeholderTextColor={tokens.color.semantic.textTertiary}
                accessibilityLabel={t("profile.personNameLabel")}
                autoCapitalize="words"
                autoCorrect={false}
                maxLength={PERSON_NAME_MAX}
              />
              <Text style={s.label}>{t("profile.personRelationLabel")}</Text>
              <View style={styles.relations} accessibilityRole="radiogroup" accessibilityLabel={t("profile.personRelationLabel")}>
                {NEW_PERSON_RELATIONS.map((relation) => (
                  <Chip
                    key={relation}
                    label={t(PERSON_RELATION_KEY[relation])}
                    selected={personRelation === relation}
                    onPress={() => {
                      setPersonRelation(relation);
                      setPersonError(null);
                    }}
                  />
                ))}
              </View>
              {/* The same rules the booking shows as soon as "Copil" is chosen. */}
              {personRelation === "child" ? <Text style={s.note}>{t("booking.childRules")}</Text> : null}
              {personError ? (
                <Text style={s.error} accessibilityRole="alert">
                  {personError}
                </Text>
              ) : null}
              <Button label={t("profile.personSave")} onPress={savePerson} disabled={savingPerson} />
              <Button label={t("profile.nameCancel")} variant="ghost" onPress={() => setAddingPerson(false)} />
            </>
          ) : (
            <Button label={t("profile.addPerson")} variant="ghost" onPress={openPersonForm} />
          )}
        </Card>

        {/* Said as they are: no row here is a control yet, so none looks like one. */}
        <Text style={styles.sectionLabel}>{t("profile.settings")}</Text>
        <Card style={styles.card}>
          <Text style={styles.settingRow}>{t("profile.languageInfo")}</Text>
          <Text style={styles.settingRow}>{t("profile.paymentInfo")}</Text>
          <Text style={styles.settingRow}>{t("profile.gdprInfo")}</Text>
        </Card>

        <Text style={styles.sectionLabel}>{t("subs.title")}</Text>
        <Card style={styles.card}>
          <Text style={styles.subsTitle}>
            {t("subs.drumSigur")} · <Text style={styles.subsSoon}>{t("subs.soon")}</Text>
          </Text>
          <Text style={styles.subsDesc}>{t("subs.drumSigurDesc")}</Text>
        </Card>

        <LegalDocuments />

        {/* The way in for a person who wants to work as an agent, where
            one app serves both. With two apps (and at the two web
            addresses) the request is made in the agents' own, so the
            clients' app does not offer it. */}
        {currentAudience() === "any" ? (
          <Button label={t("agentApply.profileLink")} variant="ghost" onPress={() => router.push("/agent-application")} />
        ) : null}
        <Button label={t("common.signOut")} variant="ghost" onPress={() => supabase.auth.signOut()} />
        <CloseAccount />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  loadingContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: tokens.color.semantic.surfaceApp,
  },
  container: {
    flex: 1,
    backgroundColor: tokens.color.semantic.surfaceApp,
  },
  scroll: {
    padding: tokens.spacing[6],
    gap: tokens.spacing[4],
    paddingBottom: tokens.spacing[10],
  },
  title: {
    color: tokens.color.semantic.textPrimary,
    fontSize: tokens.typography.size.h2,
    fontWeight: "700",
  },
  card: {
    gap: tokens.spacing[2],
  },
  name: {
    color: tokens.color.semantic.textPrimary,
    fontSize: tokens.typography.size.title,
    fontWeight: "700",
  },
  sectionLabel: {
    color: tokens.color.semantic.textTertiary,
    fontSize: tokens.typography.size.caption,
    textTransform: "uppercase",
    letterSpacing: 1,
    marginTop: tokens.spacing[2],
  },
  personName: {
    color: tokens.color.semantic.textPrimary,
    fontSize: tokens.typography.size.body,
  },
  addPersonTitle: {
    color: tokens.color.base.gold,
    fontSize: tokens.typography.size.body,
    fontWeight: "600",
  },
  addPersonDesc: {
    color: tokens.color.semantic.textTertiary,
    fontSize: tokens.typography.size.caption,
  },
  relations: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: tokens.spacing[2],
  },
  settingRow: {
    color: tokens.color.semantic.textSecondary,
    fontSize: tokens.typography.size.body,
    paddingVertical: tokens.spacing[1],
  },
  subsTitle: {
    color: tokens.color.semantic.textPrimary,
    fontSize: tokens.typography.size.body,
    fontWeight: "600",
  },
  subsSoon: {
    color: tokens.color.semantic.textTertiary,
    fontWeight: "400",
    textTransform: "uppercase",
    fontSize: tokens.typography.size.caption,
  },
  subsDesc: {
    color: tokens.color.semantic.textSecondary,
    fontSize: tokens.typography.size.small,
  },
});
