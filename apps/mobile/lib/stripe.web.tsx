import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { loadStripe } from "@stripe/stripe-js/pure";
import type { Stripe, StripeElements } from "@stripe/stripe-js";
import { tokens } from "@protego/ui";
import { bookingStyles as s } from "./booking-styles";

/**
 * Web counterpart of `stripe.ts` (see the comment there for why the
 * split exists). It exposes the same two names the payment components
 * import, with the same call shape they rely on:
 *
 *   const { initPaymentSheet, presentPaymentSheet } = useStripe();
 *   const { error } = await initPaymentSheet({ paymentIntentClientSecret });
 *   const { error } = await presentPaymentSheet();
 *
 * so those components stay platform-agnostic. Instead of the native
 * PaymentSheet it shows Stripe's own Payment Element (Stripe.js, loaded
 * from js.stripe.com only when a sheet is actually opened) in a modal
 * and confirms the same PaymentIntent the Edge Functions create. Card
 * data never touches this app: it lives in Stripe's iframe.
 *
 * Nothing about the payment rules changes here. The PaymentIntent is
 * still created server-side with capture_method "manual"; this only
 * replaces how the card is collected on a platform that has no native
 * Stripe SDK.
 */

export interface PaymentSheetError {
  code: string;
  message: string;
}

export interface PaymentSheetResult {
  error?: PaymentSheetError;
}

interface InitPaymentSheetParams {
  paymentIntentClientSecret?: string;
  merchantDisplayName?: string;
  /** Same name and meaning as on the native PaymentSheet: the text of
   * the confirm button. Used where no screen before the sheet shows the
   * amount (an extension), so the button itself says it. */
  primaryButtonLabel?: string;
}

interface StripeBinding {
  initPaymentSheet: (params: InitPaymentSheetParams) => Promise<PaymentSheetResult>;
  presentPaymentSheet: () => Promise<PaymentSheetResult>;
}

const StripeWebContext = createContext<StripeBinding | null>(null);

export function StripeProvider({ publishableKey, children }: { publishableKey: string; children: ReactNode }) {
  const clientSecretRef = useRef<string | null>(null);
  const buttonLabelRef = useRef<string | null>(null);
  const resolveRef = useRef<((result: PaymentSheetResult) => void) | null>(null);
  const [open, setOpen] = useState<{ secret: string; buttonLabel: string | null } | null>(null);

  const initPaymentSheet = useCallback(async (params: InitPaymentSheetParams): Promise<PaymentSheetResult> => {
    if (!params.paymentIntentClientSecret) {
      return { error: { code: "Failed", message: "paymentIntentClientSecret is required" } };
    }
    clientSecretRef.current = params.paymentIntentClientSecret;
    buttonLabelRef.current = params.primaryButtonLabel ?? null;
    return {};
  }, []);

  const presentPaymentSheet = useCallback((): Promise<PaymentSheetResult> => {
    const secret = clientSecretRef.current;
    if (!secret) {
      return Promise.resolve({ error: { code: "Failed", message: "initPaymentSheet must be called first" } });
    }
    return new Promise((resolve) => {
      resolveRef.current = resolve;
      setOpen({ secret, buttonLabel: buttonLabelRef.current });
    });
  }, []);

  const finish = useCallback((result: PaymentSheetResult) => {
    setOpen(null);
    clientSecretRef.current = null;
    buttonLabelRef.current = null;
    const resolve = resolveRef.current;
    resolveRef.current = null;
    resolve?.(result);
  }, []);

  // A caller awaiting presentPaymentSheet() must never be left hanging
  // if this provider unmounts (navigation away) with the sheet open.
  useEffect(
    () => () => {
      resolveRef.current?.({ error: { code: "Canceled", message: "" } });
      resolveRef.current = null;
    },
    []
  );

  const value = useMemo(() => ({ initPaymentSheet, presentPaymentSheet }), [initPaymentSheet, presentPaymentSheet]);

  return (
    <StripeWebContext.Provider value={value}>
      {children}
      {open ? (
        <CardSheet
          publishableKey={publishableKey}
          clientSecret={open.secret}
          buttonLabel={open.buttonLabel}
          onDone={finish}
        />
      ) : null}
    </StripeWebContext.Provider>
  );
}

export function useStripe(): StripeBinding {
  const binding = useContext(StripeWebContext);
  if (!binding) {
    throw new Error("useStripe must be used inside <StripeProvider>");
  }
  return binding;
}

function CardSheet({
  publishableKey,
  clientSecret,
  buttonLabel,
  onDone,
}: {
  publishableKey: string;
  clientSecret: string;
  buttonLabel: string | null;
  onDone: (result: PaymentSheetResult) => void;
}) {
  const { t } = useTranslation();
  const cancel = useCallback(
    () => onDone({ error: { code: "Canceled", message: t("pay.canceled") } }),
    [onDone, t]
  );
  const paid = useCallback(() => onDone({}), [onDone]);

  return (
    <Modal visible transparent animationType="fade" onRequestClose={cancel}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          {/* The form is its own component so its mount effect runs only
              once the modal's content (and the host <div>) is in the DOM. */}
          <CardForm
            publishableKey={publishableKey}
            clientSecret={clientSecret}
            buttonLabel={buttonLabel}
            onPaid={paid}
            onCancel={cancel}
          />
        </View>
      </View>
    </Modal>
  );
}

function CardForm({
  publishableKey,
  clientSecret,
  buttonLabel,
  onPaid,
  onCancel,
}: {
  publishableKey: string;
  clientSecret: string;
  buttonLabel: string | null;
  onPaid: () => void;
  onCancel: () => void;
}) {
  const { t, i18n } = useTranslation();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const stripeRef = useRef<Stripe | null>(null);
  const elementsRef = useRef<StripeElements | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const locale = i18n.language.startsWith("en") ? "en" : "ro";

  useEffect(() => {
    let disposed = false;
    let destroy: (() => void) | null = null;

    void (async () => {
      try {
        const stripe = await loadStripe(publishableKey);
        const host = hostRef.current;
        if (disposed) return;
        if (!stripe || !host) {
          setError(t("pay.loadError"));
          return;
        }
        const elements = stripe.elements({
          clientSecret,
          locale,
          appearance: {
            theme: "night",
            variables: {
              colorPrimary: tokens.color.base.gold,
              colorBackground: tokens.color.base.graphite2,
              colorText: tokens.color.base.paper,
              colorDanger: tokens.color.base.danger,
              fontFamily: "Manrope, system-ui, sans-serif",
              borderRadius: "12px",
            },
          },
        });
        // Card only. Link ("save my details for faster checkout") asks for
        // an email and a phone number the booking has no use for.
        const paymentElement = elements.create("payment", { wallets: { link: "never" } });
        paymentElement.on("ready", () => {
          if (!disposed) setReady(true);
        });
        paymentElement.on("loaderror", () => {
          if (!disposed) setError(t("pay.loadError"));
        });
        paymentElement.mount(host);
        stripeRef.current = stripe;
        elementsRef.current = elements;
        destroy = () => paymentElement.destroy();
      } catch {
        if (!disposed) setError(t("pay.loadError"));
      }
    })();

    return () => {
      disposed = true;
      destroy?.();
      stripeRef.current = null;
      elementsRef.current = null;
    };
  }, [publishableKey, clientSecret, locale, t]);

  async function submit() {
    const stripe = stripeRef.current;
    const elements = elementsRef.current;
    if (!stripe || !elements || busy) return;

    setBusy(true);
    setError(null);
    // redirect: "if_required" keeps the client on this page. The
    // PaymentIntents are created with allow_redirects: "never", so no
    // payment method offered here can ask for one.
    const { error: confirmError } = await stripe.confirmPayment({ elements, redirect: "if_required" });
    if (confirmError) {
      setBusy(false);
      setError(confirmError.message ?? t("pay.loadError"));
      return;
    }
    onPaid();
  }

  return (
    <>
      <Text style={s.title}>{t("pay.title")}</Text>
      <Text style={s.note}>{t("pay.cardMeta")}</Text>

      <div ref={hostRef} style={{ minHeight: 120, marginTop: 12, marginBottom: 12 }} />
      {!ready && !error ? <ActivityIndicator color={tokens.color.base.gold} /> : null}
      {error ? <Text style={s.error}>{error}</Text> : null}

      <Pressable style={[s.button, (!ready || busy) && s.buttonDisabled]} onPress={submit} disabled={!ready || busy}>
        {busy ? (
          <ActivityIndicator color="#161307" />
        ) : (
          <Text style={s.buttonText}>{buttonLabel ?? t("pay.cta")}</Text>
        )}
      </Pressable>
      <Pressable style={s.ghostButton} onPress={onCancel} disabled={busy}>
        <Text style={s.ghostButtonText}>{t("common.cancel")}</Text>
      </Pressable>

      <Text style={s.note}>{t("pay.stripe")}</Text>
    </>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 16,
    backgroundColor: "rgba(5,5,6,0.72)",
  },
  sheet: {
    width: "100%",
    maxWidth: 440,
    padding: 20,
    borderWidth: 1,
    borderColor: tokens.color.semantic.border,
    borderRadius: tokens.radius.lg,
    backgroundColor: tokens.color.semantic.surfaceCard,
  },
});
