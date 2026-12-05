import { useState } from "react";
import { Pressable, Text } from "react-native";
import { StripeProvider, useStripe } from "./stripe";
import { createOveragePayment } from "./payments";
import { bookingStyles as s } from "./booking-styles";
import { hasStripePublishableKey, PaymentErrorBoundary, StripeKeyMissing } from "./stripe-key-guard";

interface OverageButtonProps {
  missionId: string;
  hours: number;
  /** What the button says. The caller puts the price in it when known. */
  label: string;
  /** The text of the confirm button on the card form, given the amount
   * the server is about to hold ("Blochează 99,00 lei pe card"). */
  payLabelFor?: (total: number) => string;
  onError: (message: string) => void;
  /** The bank accepted the hold. The screen then shows the new end. */
  onPaid?: () => void;
}

/**
 * Self-contained, same reasoning as lib/payment-step.tsx: `useStripe()`
 * and `<StripeProvider>` only mount when this specific button renders
 * (mission.status === "active"), keeping the rest of the mission
 * tracking screen (map, chat, SOS, cancel, receipt) free of the Stripe
 * native module — that's what lets Expo Go load and use all of those
 * without an EAS dev-client build.
 */
export function OverageButton({ missionId, hours, label, payLabelFor, onError, onPaid }: OverageButtonProps) {
  if (!hasStripePublishableKey()) {
    return <StripeKeyMissing />;
  }

  return (
    <PaymentErrorBoundary>
      <StripeProvider publishableKey={process.env.EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? ""}>
        <OverageButtonInner
          missionId={missionId}
          hours={hours}
          label={label}
          payLabelFor={payLabelFor}
          onError={onError}
          onPaid={onPaid}
        />
      </StripeProvider>
    </PaymentErrorBoundary>
  );
}

function OverageButtonInner({ missionId, hours, label, payLabelFor, onError, onPaid }: OverageButtonProps) {
  const { initPaymentSheet, presentPaymentSheet } = useStripe();
  const [busy, setBusy] = useState(false);

  /** audit §4.4 — a new PaymentIntent, confirmed the same way as the
   * original booking payment; never applied without this explicit step. */
  async function requestOverage() {
    setBusy(true);
    try {
      const { client_secret, total } = await createOveragePayment(missionId, hours);
      const { error: initError } = await initPaymentSheet({
        merchantDisplayName: "PROTEGO",
        paymentIntentClientSecret: client_secret,
        // No screen before the card form shows the amount of an
        // extension, so its confirm button says it.
        ...(payLabelFor ? { primaryButtonLabel: payLabelFor(Number(total)) } : {}),
      });
      if (initError) {
        onError(initError.message);
        setBusy(false);
        return;
      }
      const { error: presentError } = await presentPaymentSheet();
      if (presentError) {
        onError(presentError.message);
      } else {
        onPaid?.();
      }
    } catch (overageError) {
      onError(overageError instanceof Error ? overageError.message : "eroare la prelungire");
    }
    setBusy(false);
  }

  return (
    <Pressable style={[s.ghostButton, busy && s.buttonDisabled]} onPress={requestOverage} disabled={busy}>
      <Text style={s.ghostButtonText}>{label}</Text>
    </Pressable>
  );
}
