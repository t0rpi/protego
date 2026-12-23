import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { formatMoney } from "@protego/domain";
import { Banner, Card, RowLine } from "@protego/ui";
import { StripeProvider, useStripe } from "./stripe";
import { supabase } from "./supabase";
import { authorizeMissionPayment } from "./payments";
import { bookingStyles as s } from "./booking-styles";
import { hasStripePublishableKey, PaymentErrorBoundary, StripeKeyMissing } from "./stripe-key-guard";

/**
 * Self-contained payment step, deliberately its own component (not
 * inline in the booking wizard) so `useStripe()` and `<StripeProvider>`
 * are only ever mounted when the user actually reaches this step — the
 * rest of the booking wizard (route/when/who/team/mobility/context/
 * quote) never touches the Stripe native module at all. This matters
 * because `@stripe/stripe-react-native` is a native module (see
 * app.json's plugins) that plain Expo Go cannot load; keeping every
 * other screen free of it means the whole app is Expo-Go-testable up
 * to this exact point, with only the real card-entry step needing an
 * EAS dev-client build.
 */
/**
 * Where the payment stands, for the screen around this step:
 * - "idle": nothing is in flight and no money is held — also the state
 *   after the client closes the card form or a card is refused;
 * - "busy": the card form is open or the result is being checked;
 * - "pending": the card form succeeded but the mission is not confirmed
 *   yet, so a hold may already sit on the card.
 * Only "idle" is a state in which the booking can simply be given up.
 */
export type PaymentPhase = "idle" | "busy" | "pending";

interface PaymentStepProps {
  missionId: string;
  /** What is held on the card, shown as "Se blochează acum"; the server decides the real amount. */
  amount?: number | null;
  /** The part of the hold that is a reserve for a mission that runs over (C18); 0 or absent = none. */
  reserveAmount?: number | null;
  /** How much time the reserve covers, in minutes. */
  reserveMinutes?: number | null;
  onSuccess: (verificationCode: string | null) => void;
  onPhaseChange?: (phase: PaymentPhase) => void;
  /**
   * Opens the card form at once, without waiting for "Continuă la
   * card". For a client who has just pressed "Blochează X lei pe card"
   * on the review screen and was shown that very amount there (audit of
   * 2026-12-11, proposal G2: one button). If the form is closed or does
   * not open, this screen and its button are still here to try again.
   */
  autoStart?: boolean;
}

export function PaymentStep({
  missionId,
  amount,
  reserveAmount,
  reserveMinutes,
  onSuccess,
  onPhaseChange,
  autoStart,
}: PaymentStepProps) {
  if (!hasStripePublishableKey()) {
    return <StripeKeyMissing />;
  }

  return (
    <PaymentErrorBoundary>
      <StripeProvider publishableKey={process.env.EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? ""}>
        <PaymentStepInner
          missionId={missionId}
          amount={amount}
          reserveAmount={reserveAmount}
          reserveMinutes={reserveMinutes}
          onSuccess={onSuccess}
          onPhaseChange={onPhaseChange}
          autoStart={autoStart}
        />
      </StripeProvider>
    </PaymentErrorBoundary>
  );
}

function PaymentStepInner({
  missionId,
  amount,
  reserveAmount,
  reserveMinutes,
  onSuccess,
  onPhaseChange,
  autoStart,
}: PaymentStepProps) {
  const { t } = useTranslation();
  const { initPaymentSheet, presentPaymentSheet } = useStripe();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The client closed the card form without paying: not an error, and
  // said calmly — nothing was held, they can try again or give up.
  const [canceled, setCanceled] = useState(false);

  function settle(phase: PaymentPhase) {
    setBusy(phase === "busy");
    onPhaseChange?.(phase);
  }

  /**
   * Real Stripe manual-capture authorization (audit §4.1). The mission
   * does NOT become 'confirmed' here: that happens asynchronously once
   * Stripe's webhook tells our backend the authorization actually
   * succeeded (confirm_mission_after_payment(), supabase/migrations/
   * 20260731130003_payments.sql) — so this polls briefly afterward
   * rather than assuming success the instant presentPaymentSheet returns.
   */
  async function confirmPayment() {
    settle("busy");
    setError(null);
    setCanceled(false);

    try {
      const { client_secret } = await authorizeMissionPayment(missionId);

      const { error: initError } = await initPaymentSheet({
        merchantDisplayName: "PROTEGO",
        paymentIntentClientSecret: client_secret,
      });
      if (initError) {
        settle("idle");
        setError(initError.message);
        return;
      }

      const { error: presentError } = await presentPaymentSheet();
      if (presentError) {
        settle("idle");
        // Same code from Stripe's native sheet and from the web form.
        if (String(presentError.code) === "Canceled") setCanceled(true);
        else setError(presentError.message);
        return;
      }
    } catch (paymentError) {
      settle("idle");
      setError(paymentError instanceof Error ? paymentError.message : "eroare la plată");
      return;
    }

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const { data: mission } = await supabase
        .from("missions")
        .select("status")
        .eq("id", missionId)
        .single();
      if (mission?.status === "confirmed") {
        // The code lives apart from the mission (mission_codes), where
        // only the client and the dispatcher can read it.
        const { data: codeRow } = await supabase
          .from("mission_codes")
          .select("code")
          .eq("mission_id", missionId)
          .maybeSingle();
        settle("idle");
        onSuccess(codeRow?.code ?? null);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 800));
    }

    settle("pending");
    setError(t("pay.processing"));
  }

  // "Blochează X lei pe card" was pressed on the screen before: the card
  // form opens by itself, once. The latest confirmPayment is reached
  // through a ref, and a moment later, so that nothing is set while
  // this screen is still being put together.
  const startPayment = useRef<(() => void) | null>(null);
  const autoStarted = useRef(false);
  useEffect(() => {
    startPayment.current = () => void confirmPayment();
  });
  useEffect(() => {
    if (!autoStart || autoStarted.current) return;
    const timer = setTimeout(() => {
      if (autoStarted.current) return;
      autoStarted.current = true;
      startPayment.current?.();
    }, 0);
    return () => clearTimeout(timer);
  }, [autoStart]);

  // The hold can be larger than the offer: for services sold by time
  // one interval is held in reserve. It is said here, in lei, before the
  // client confirms anything.
  const hasReserve = typeof reserveAmount === "number" && reserveAmount > 0;

  return (
    <>
      {/* Design `s-b9`: what happens to the money, stated plainly, before
          the one gold button. The card itself is entered in Stripe's own
          sheet. */}
      <Card>
        {typeof amount === "number" ? (
          <RowLine label={t("pay.holdNow")} value={`${formatMoney(amount)} lei`} />
        ) : null}
        {hasReserve ? (
          <RowLine
            label={t("pay.reserveLine", { minutes: t("quote.minuteCount", { count: reserveMinutes ?? 0 }) })}
            value={`${formatMoney(reserveAmount ?? 0)} lei`}
          />
        ) : null}
        <RowLine label={t("pay.captureAt")} value={t("pay.atEnd")} last />
      </Card>
      {hasReserve ? <Text style={s.note}>{t("pay.reserveNote")}</Text> : null}
      <Text style={s.note}>{t("pay.cardMeta")}</Text>
      <Text style={s.note}>{t("pay.stripe")}</Text>

      {canceled ? <Banner tone="info">{t("pay.canceled")}</Banner> : null}
      {error ? <Text style={s.error}>{error}</Text> : null}

      <View style={s.grow} />
      <Pressable style={[s.button, busy && s.buttonDisabled]} onPress={confirmPayment} disabled={busy}>
        {/* This button opens the card form, which has its own
            "confirm" button: the two must not read the same. */}
        {busy ? <ActivityIndicator color="#161307" /> : <Text style={s.buttonText}>{t("pay.toCard")}</Text>}
      </Pressable>
    </>
  );
}
