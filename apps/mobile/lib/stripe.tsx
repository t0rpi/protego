/**
 * Single import point for the Stripe binding used by the three payment
 * components (payment-step, overage-button, continue-ride-button).
 *
 * On iOS/Android this file is what Metro resolves, and it is a plain
 * re-export: the native PaymentSheet behaves exactly as before.
 *
 * On web Metro resolves `stripe.web.tsx` instead. (This file is `.tsx`
 * on purpose although it has no JSX: Metro walks extensions in order and
 * would pick a `stripe.ts` before ever looking for `stripe.web.tsx`.)
 * The split matters because
 * `@stripe/stripe-react-native` has no web implementation: importing it
 * there reaches into React Native's native bridge and aborts the whole
 * bundle ("__fbBatchedBridgeConfig is not set"), which is what kept
 * `expo export --platform web` from ever completing.
 */
export { StripeProvider, useStripe } from "@stripe/stripe-react-native";
