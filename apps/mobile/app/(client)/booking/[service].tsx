import { useCallback, useEffect, useRef, useState } from "react";
import {
  AppState,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import {
  asksContextKind,
  awaitsPersonChoice,
  bookingPreview,
  computeRiskLevel,
  mayCompleteBooking,
  bookingStepPosition,
  formatMoneyShort,
  isPositionGoodForPickup,
  isSameDay,
  isScheduleStillValid,
  PROTEGO_VEHICLE_SEATS,
  vehicleOccupants,
  composePlaceDetails,
  EMPTY_PLACE_DETAILS,
  formatMoney,
  isThreatAnswered,
  keepsPlaceDetails,
  nextBookingStep,
  parsePlaceDetails,
  pickupRowState,
  pinAddress,
  OUTSIDE_SERVICE_AREA_CODE,
  parseBookingPreset,
  parsePricingZones,
  rebookedAddress,
  rememberedPlaceDetails,
  previousBookingStep,
  pricingConfigFromRow,
  pricingZoneFor,
  THREAT_UNANSWERED_CODE,
  type AddressPrecision,
  type BookingStep,
  type DetailedPlace,
  type EarlierPlace,
  type LatLng,
  type PlaceDetails,
  type PricingConfig,
  type PricingZone,
  type RebookedAddress,
  type ThreatAnswer,
  blockDurationChoices,
} from "@protego/domain";
import type { Database } from "@protego/supabase";
import {
  BackButton,
  Banner,
  Button,
  Card,
  Chip,
  Counter,
  Map,
  OptionCard,
  PickupMap,
  QuoteBox,
  RowLine,
  StatusPill,
  Stepper,
  TopBar,
  tokens,
  ui,
} from "@protego/ui";
import { supabase } from "../../../lib/supabase";
import { mapLabels } from "../../../lib/maps";
import { useAuth } from "../../../lib/auth-context";
import { useIdentityStatus } from "../../../lib/identity";
import { bookingStyles as s } from "../../../lib/booking-styles";
import { AbandonBooking } from "../../../lib/abandon-booking";
import { BookingFooter } from "../../../lib/booking-footer";
import { BookingReviewRow } from "../../../lib/booking-review-row";
import { BookingSummaryLabel } from "../../../lib/booking-summary-label";
import { NO_RIDE_OPTIONS, RideOptions, type RideOptionsValue } from "../../../lib/ride-options";
import { SCHEDULE_LEAD_MINUTES, ScheduleChoice } from "../../../lib/schedule-choice";
import { formatDayLabel, formatTime } from "../../../lib/format";
import { showNotice } from "../../../lib/notice";
import { PaymentStep, type PaymentPhase } from "../../../lib/payment-step";
import { AddressField, isAddressReady, type ConfirmedAddress, type NumberStatus } from "../../../lib/address-field";
import { PlaceShortcuts } from "../../../lib/place-shortcuts";
import { PlaceDetailsOnRequest } from "../../../lib/place-details-fields";
import { computeRoute, geocodeAddress, reverseGeocodeForPin } from "../../../lib/places";
import {
  getCurrentDevicePosition,
  getCurrentPickupLocation,
  promptEnableLocation,
  watchForDeviceLocation,
} from "../../../lib/gps-location";
import { PERSON_RELATION_KEY, SERVICE_TITLE_KEY } from "../../../lib/enum-labels";
import { formatQuoteLineLabel, type QuoteLineExtras } from "../../../lib/quote-lines";

type ServiceKey = "protect_ride" | "escort" | "hourly";
type Mobility = Database["public"]["Enums"]["mission_mobility"];
type DressCode = Database["public"]["Enums"]["mission_dress_code"];
type ContextKind = Database["public"]["Enums"]["mission_context_kind"];

// Which steps a service has, and in what order, is decided in
// @protego/domain (missions/booking-steps): a Protect Ride has no step
// for how the client travels.
type Step = BookingStep;
type PersonRelation = Database["public"]["Enums"]["protected_person_relation"];
type WhenChoice = "now" | "in30" | "schedule";

interface QuoteLine extends QuoteLineExtras {
  label: string;
  amount: number;
}

// The shortest bookings, until the settings arrive (the real ones are
// pricing_config.min_billing_hours). Since 2026-12-22, by the founder's
// decision: Escort up to two hours, Dedicated agent from three, so the
// two never sell the same two hours at two prices.
const MIN_DURATION: Record<ServiceKey, number> = {
  protect_ride: 1,
  escort: 1,
  hourly: 3,
};

// Escort is sold in 30-minute steps; Hourly stays by the hour. Which
// durations are offered comes from pricing_config (the least billed,
// the longest booking, the step: `blockDurationChoices`), and so does
// the price of a step. This list is only what the screen starts from
// until the settings arrive: an hour, an hour and a half and two
// hours, the pilot's choices since the price steps of 2026-12-22
// (audit P13).
const ESCORT_DURATIONS: readonly number[] = [1, 1.5, 2];

// The longest a ride's pickup row says "finding where you are" before
// the address field and the map are shown instead.
const PICKUP_WAIT_MS = 5000;

// The pilot runs in one city (MASTERPROMPT: oraș pilot Oradea); missions
// and the pricing lookup both use it.
const PILOT_CITY = "Oradea";

// Escort is the short service: past its longest booking the client is
// sent to Dedicated agent, whose hour is cheaper. The real ceiling is
// pricing_config.max_booking_hours; this is the fallback.
const MAX_DURATION: Record<ServiceKey, number> = {
  protect_ride: 1,
  escort: 2,
  hourly: 24,
};

// Whom a saved person is to the client, as offered when adding one
// from the booking ("self" is the client's own entry, not a choice here).
const NEW_PERSON_RELATIONS: readonly PersonRelation[] = ["child", "parent", "partner", "other"];

/**
 * The MVP paid-service booking flow (MASTERPROMPT §5A's 10 steps,
 * collapsed into one wizard screen rather than 8 separate routes — a
 * deliberate M2 scope simplification; the HANDOFF component library
 * this would eventually use doesn't exist yet either, see auth-styles.ts).
 * Payment is a stub (records intent only — real Stripe is M5). A
 * high-risk answer never surfaces as an error: it routes to the review
 * screen, which is exactly what business-rules.md §6 requires.
 */
export default function BookingWizardScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { session } = useAuth();
  const insets = useSafeAreaInsets();
  // Where the client stands with the identity check. The server
  // confirms a mission only for an approved identity, and it confirms
  // the moment the money is held: so the last step does not hold money
  // (or send the request) before the check allows it. While the photos
  // wait for the office, this asks again by itself.
  const identity = useIdentityStatus(session?.user.id, { watch: true });
  const refreshIdentity = identity.refresh;
  useFocusEffect(
    useCallback(() => {
      // Back from the identity screen: what was just sent counts at once.
      void refreshIdentity();
    }, [refreshIdentity])
  );
  const {
    service,
    duration,
    context,
    for: forWhom,
    vehicle,
    inside,
    again,
  } = useLocalSearchParams<{
    service: string;
    duration?: string;
    context?: string;
    for?: string;
    vehicle?: string;
    inside?: string;
    again?: string;
  }>();
  const serviceKey = (["protect_ride", "escort", "hourly"] as const).includes(service as ServiceKey)
    ? (service as ServiceKey)
    : "hourly";
  // A booking opened from one of Home's situations ("Retrag bani"…)
  // arrives with what the situation already says: a duration, a
  // context, or that it is for someone else. All are only starting
  // values and can be changed. A known context is shown at the context
  // step instead of being asked for again; the question about a known
  // threat is always asked there, with no answer chosen in advance.
  const preset = parseBookingPreset(
    { duration, context, for: forWhom, vehicle, inside },
    serviceKey === "escort" ? ESCORT_DURATIONS : []
  );
  // Read here, next to where the preset is made, and not further down:
  // a call that takes the preset after other hooks makes the compiler
  // treat everything in between as one block and give up on the screen.
  const presetLeavesContextOpen = asksContextKind(preset);
  // Compared, not just read: the compiler then knows this is a plain
  // true/false and that passing it on further down cannot change the
  // preset, so it does not tie the hooks in between into one block.
  const presetForOther = preset.forOther === true;
  const presetOwnVehicle = preset.ownVehicle === true;

  const [step, setStep] = useState<Step>("where");
  const [missionId, setMissionId] = useState<string | null>(null);
  const [serviceId, setServiceId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paymentPhase, setPaymentPhase] = useState<PaymentPhase>("idle");

  // Last-mile + vehicle-km pricing rates (2026-08-04 v2.4) — fetched once
  // the service row is known, so the wizard can show the client the real
  // configured rate ("25 lei / primele 15 min, apoi X lei/min") instead of
  // a hardcoded string. Never used for the actual charge — that's always
  // compute_quote() server-side (CLAUDE.md: "Prices come from DB config,
  // never constants").
  const [accompanyFee, setAccompanyFee] = useState<number | null>(null);
  const [accompanyIncludedMinutes, setAccompanyIncludedMinutes] = useState(15);
  const [accompanyHourlyThresholdMinutes, setAccompanyHourlyThresholdMinutes] = useState(45);
  const [waitFreeMinutes, setWaitFreeMinutes] = useState(5);
  const [waitPerMinuteRate, setWaitPerMinuteRate] = useState<number | null>(null);

  // step: where/when
  const [pickupAddress, setPickupAddress] = useState("");
  const [pickupPlaceId, setPickupPlaceId] = useState<string | null>(null);
  const [destinationAddress, setDestinationAddress] = useState("");
  const [destinationPlaceId, setDestinationPlaceId] = useState<string | null>(null);
  // How exact each confirmed address is (a door, a whole street) and,
  // for a street, how the "what number?" question ended — see
  // lib/address-field.tsx. The booking goes on only from an address an
  // agent can actually be sent to.
  const [pickupPrecision, setPickupPrecision] = useState<AddressPrecision | null>(null);
  const [pickupNumberStatus, setPickupNumberStatus] = useState<NumberStatus | null>(null);
  const [destinationPrecision, setDestinationPrecision] = useState<AddressPrecision | null>(null);
  const [destinationNumberStatus, setDestinationNumberStatus] = useState<NumberStatus | null>(null);
  // What the confirmed address cannot hold: number, block, staircase,
  // flat, intercom. Stored apart from the address (missions.*_details)
  // so the address text stays exactly what the map lookup confirmed.
  // Asked by kind of place (house / block / other) and written as one
  // line for the agent by composePlaceDetails().
  const [pickupPlace, setPickupPlace] = useState<PlaceDetails>(EMPTY_PLACE_DETAILS);
  const [destinationPlace, setDestinationPlace] = useState<PlaceDetails>(EMPTY_PLACE_DETAILS);
  const pickupDetails = composePlaceDetails(pickupPlace);
  const destinationDetails = composePlaceDetails(destinationPlace);
  // What the client said about the pickup on earlier missions (block,
  // staircase, intercom): offered again at the same place, so it is typed
  // once. Null until read. Their own missions only, no lookup on any map.
  const [earlierPickups, setEarlierPickups] = useState<EarlierPlace[] | null>(null);
  // The details on screen were brought from an earlier mission and the
  // client has not touched them yet.
  const [pickupRemembered, setPickupRemembered] = useState(false);
  const rememberedTriedFor = useRef<string | null>(null);
  // Where the confirmed pickup address is on the map: the pin the client
  // set, or the point a lookup returned. Kept on this screen only for
  // now; sending it with the mission is the next step and needs a
  // database change.
  const [pickupPoint, setPickupPoint] = useState<LatLng | null>(null);
  // Set when the pickup was confirmed under the pin (not typed): which
  // address that was, and whether it is the pin's own spot or only the
  // nearest street Google could name. The pin's point then goes with
  // the mission and is where the route starts.
  const [pinInfo, setPinInfo] = useState<{ address: string; near: boolean } | null>(null);

  // The pickup map (founder, 2026-12-06: "the map first, and me on it
  // if my location is on, like Uber and Bolt"). Browser only for now:
  // the installed app gets its map with the native build. `null` means
  // "not known yet"; it turns false when the real map cannot be shown,
  // and the screen then works as it did before, from the address field.
  const [pickerAvailable, setPickerAvailable] = useState<boolean | null>(null);
  // A browser draws the map itself; the installed app shows it in a
  // frame and says, like a browser without a map key, when it has none.
  const usePicker = pickerAvailable !== false;
  const [pickerCenter, setPickerCenter] = useState<LatLng | null>(null);
  // The pin was moved since the last confirmed address.
  const [pickerMoved, setPickerMoved] = useState(false);
  const [ownPosition, setOwnPosition] = useState<{ lat: number; lng: number; accuracyMeters: number | null } | null>(
    null
  );
  const [pickerJump, setPickerJump] = useState<{ lat: number; lng: number; key: number } | null>(null);
  const [confirmingPlace, setConfirmingPlace] = useState(false);
  const [placeLookup, setPlaceLookup] = useState<"none" | "noAddress" | "error">("none");
  // One map (audit of 2026-12-11: B6): once the way to the destination
  // is known, the pickup map shows it and the pin steps aside. "Mută
  // preluarea" brings the pin back (this is true meanwhile); a new
  // place confirmed, or "Arată traseul", shows the way again.
  const [adjustingPickup, setAdjustingPickup] = useState(false);
  // The person has moved the map themselves: it is not pulled back to
  // their own position behind their back any more.
  const pickerTouched = useRef(false);
  // The pickup was taken from the client's own position, by itself
  // (audit of 2026-12-11: B1). True until the pickup is set another way.
  const [pickupFromLocation, setPickupFromLocation] = useState(false);
  // The address of that position is being looked up.
  const [locatingAddress, setLocatingAddress] = useState(false);
  // One try per visit to this step: a position that gave no address is
  // not asked about again behind the client's back.
  const ownPickupTried = useRef(false);
  // The lookup itself is written further down, next to the one for a
  // place confirmed by hand; the position arrives in an effect above
  // it, which reaches it through this.
  const takeOwnPosition = useRef<((point: LatLng) => void) | null>(null);
  // "Rezervă din nou" (audit of 2026-12-11: K2): the booking opens with
  // the places of an earlier mission of this client, looked up again on
  // the map — one lookup per place, as for a place confirmed by hand.
  // "loading" until then; "partial" when one of them was not found and
  // has to be typed. While it loads, the client's own position is not
  // taken as the pickup behind its back.
  const againMissionId = typeof again === "string" && again.length > 0 ? again : null;
  const [rebook, setRebook] = useState<"none" | "loading" | "done" | "partial">(againMissionId ? "loading" : "none");
  const rebooking = useRef(againMissionId !== null);
  const rebookStarted = useRef(false);
  const applyRebook = useRef<
    ((places: { pickup: RebookedAddress | null; destination: RebookedAddress | null; durationHours: number | null }) => void) | null
  >(null);
  const jumpCount = useRef(0);
  function jumpPickerTo(point: LatLng) {
    jumpCount.current += 1;
    setPickerJump({ lat: point.lat, lng: point.lng, key: jumpCount.current });
  }
  const [durationHours, setDurationHours] = useState(preset.durationHours ?? MIN_DURATION[serviceKey]);
  // Nobody chose the duration yet: the settings may still move the start.
  const durationUnchosen = useRef(preset.durationHours === null);
  // Auto-computed from pickup/destination place ids (route-distance Edge
  // Function) — M7 QA founder decision: a client can't know the real
  // route km, so this is never typed manually anymore. Stays empty if
  // either address wasn't picked from a suggestion or the lookup fails;
  // compute_quote()'s default_distance_km stays as the server-side
  // safety net for that case (20260731160002/160003).
  const [distanceKm, setDistanceKm] = useState("");
  // Protect Ride is priced by zone; the route distance picks the zone.
  // Read from pricing_config so the wizard can say at the address step
  // that a route is beyond the zones served — the server refuses to
  // price such a mission (compute_quote(), SQLSTATE PT001).
  const [zones, setZones] = useState<PricingZone[] | null>(null);
  const [distanceLoading, setDistanceLoading] = useState(false);
  const [distanceError, setDistanceError] = useState<string | null>(null);

  // Pass B (2026-08-07): the route-distance call already resolves real
  // origin/destination coordinates and a route polyline — kept here so
  // the "where" step can show a live Map preview as soon as both
  // addresses are confirmed, without a second network call.
  const [routePreview, setRoutePreview] = useState<{
    polyline: string | null;
    origin: { lat: number; lng: number } | null;
    destination: { lat: number; lng: number } | null;
  } | null>(null);

  // GPS auto-location for pickup (2026-08-04 founder decision) — runs
  // once per visit to the "where" step, only while the field is still
  // empty (never overwrites something the client already typed/edited).
  // The prefilled text is left unconfirmed (pickupPlaceId stays null),
  // so it goes through the exact same PlaceAutocompleteInput geocode-
  // confirmation banner a typed address would — never dispatched on as
  // raw coordinates.
  const [gpsStatus, setGpsStatus] = useState<"idle" | "services_disabled" | "permission_denied" | "unavailable" | "ok">(
    "idle"
  );

  // step: when — scheduled_at exists on missions since M2, but the
  // wizard never collected it (booking always defaulted to "now"); M3
  // adds this step. Deliberately a plain "YYYY-MM-DD HH:MM" text input
  // rather than a native date/time picker component — no date-picker
  // dependency exists in this Expo project yet, and adding one is a
  // bigger-than-necessary change for this milestone. Low-risk, disclosed
  // simplification; a native picker is a natural follow-up, not a fix.
  const [whenChoice, setWhenChoice] = useState<WhenChoice>("now");
  // The day and time picked from the lists, when the start is scheduled.
  const [scheduledSlot, setScheduledSlot] = useState<Date | null>(null);
  // Which of the two labels under the addresses has its choices open.
  // A booking for someone dear starts with "for whom" open: that one
  // has to be answered.
  const [openSection, setOpenSection] = useState<"when" | "people" | null>(presetForOther ? "people" : null);

  // step: people — who the booking is for, how many people are
  // protected, how many agents and their dress code, on one screen.
  const [protectedPersons, setProtectedPersons] = useState<{ id: string; full_name: string; relation: string }[]>([]);
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);
  // Opened as "Rezerv pentru cineva drag", the booking does not assume
  // it is for the client: nobody is picked until the client picks.
  // Opened any other way, "for me" stands from the start, as before.
  const [personChosen, setPersonChosen] = useState(!presetForOther);
  const [ownFullName, setOwnFullName] = useState<string | null>(null);
  const [addingPerson, setAddingPerson] = useState(false);
  const [newPersonName, setNewPersonName] = useState("");
  const [newPersonRelation, setNewPersonRelation] = useState<PersonRelation>("child");
  const [savingPerson, setSavingPerson] = useState(false);
  const [partySize, setPartySize] = useState(1);
  const [agentCount, setAgentCount] = useState(1);
  // The agent counter follows the recommendation until the client
  // changes it by hand; from then on the number is theirs.
  const [agentCountTouched, setAgentCountTouched] = useState(false);
  const [dressCode, setDressCode] = useState<DressCode>("casual");
  // The limits of this service in this city, read with the other
  // configured values below (pricing_config) — never constants here.
  // Until they arrive both counters stay at 1, the safe side.
  const [maxPartySize, setMaxPartySize] = useState(1);
  const [maxAgentCount, setMaxAgentCount] = useState(1);
  const [secondAgentFromPartySize, setSecondAgentFromPartySize] = useState<number | null>(null);

  // step: mobility — Protect Ride is Uber-style (always the Protego
  // vehicle, no client choice, founder decision); Escort/Hourly keep
  // all 3 options and the mobility step itself. No preselection for
  // Escort/Hourly (founder decision, 2026-08-03): mobility changes the
  // price, so the client must actively choose — "nothing ambiguous
  // advances", same principle as the mandatory address confirmation.
  // One exception (2026-12-17): a card that itself says "with your
  // car" ("Copilul mic merge la grădiniță") opens with the client's
  // vehicle picked. Tapping that card was the choice; it can be changed
  // here, and the three conditions of a client vehicle are still asked.
  const [mobility, setMobility] = useState<Mobility | null>(
    serviceKey === "protect_ride" ? "protego_vehicle" : presetOwnVehicle ? "client_vehicle" : null
  );
  // With the client's own car: who drives it. Never preselected: an
  // agent at the wheel needs a driving licence verified by the company
  // and the three conditions below; a client at the wheel needs neither
  // (founder, 2026-12-23).
  const [clientDrives, setClientDrives] = useState<boolean | null>(null);
  const [vehicleConsent, setVehicleConsent] = useState(false);
  const [vehicleInsurance, setVehicleInsurance] = useState(false);
  const [vehicleSignature, setVehicleSignature] = useState(false);

  // Protect Ride's paid options (the way back, waiting, the agent coming
  // in, one stop), chosen on the screen before the offer from one row
  // that opens; each becomes a line of the offer. "Până la ușă" is not
  // among them: it is what the service is (audit of 2026-12-11: E1, E2).
  // Opened from "I take out money": the agent coming in is already on.
  // The way back of a round trip: to the pickup place (as it always was)
  // or to another address (founder, 2026-12-23). The other address is
  // measured once, from the destination, when it is confirmed: its
  // length picks the zone the way back is priced in.
  const [returnElsewhere, setReturnElsewhere] = useState(false);
  const [returnTo, setReturnTo] = useState<ConfirmedAddress>({
    address: "",
    placeId: null,
    precision: null,
    numberStatus: null,
  });
  const [returnRoute, setReturnRoute] = useState<{
    forPlaceId: string;
    fromPlaceId: string;
    km: number;
    point: { lat: number; lng: number } | null;
  } | null>(null);
  const [returnRouteFailedFor, setReturnRouteFailedFor] = useState<string | null>(null);
  const [rideOptions, setRideOptions] = useState<RideOptionsValue>(
    preset.accompanyInside ? { ...NO_RIDE_OPTIONS, accompany: true } : NO_RIDE_OPTIONS
  );
  // The ceilings of the options that buy time, and the durations an
  // Escort offers: from pricing_config (price audit P13).
  const [waitMaxMinutes, setWaitMaxMinutes] = useState<number | null>(null);
  const [accompanyMaxMinutes, setAccompanyMaxMinutes] = useState<number | null>(null);
  const [escortChoices, setEscortChoices] = useState<readonly number[]>(ESCORT_DURATIONS);
  // The least a service sold by the hour is booked for (Dedicated agent).
  const [hourlyMinHours, setHourlyMinHours] = useState(MIN_DURATION.hourly);
  // A ride's pickup: one row with the phone's place, until the client
  // asks for another one ("Schimbă") or the phone gives no position.
  const [pickupEditing, setPickupEditing] = useState(false);
  // The first look for the client's position, when the screen opens.
  // While it lasts a ride says "finding where you are" on one row; it
  // ends when the phone has answered, or after a few seconds, and never
  // starts again: a later try (the field tapped, "try again") must not
  // take the field away from under the client's finger.
  const [pickupSettling, setPickupSettling] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setPickupSettling(false), PICKUP_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  // A ride: what the drive is for and the note to the agent are optional
  // and open from one row, unless the booking was opened from a card
  // that already says what it is for.
  const [contextOpen, setContextOpen] = useState(preset.contextKind !== null && preset.contextKind !== "usual");
  // The stop is offered only where pricing_config has a price for it.
  const [routeStopFee, setRouteStopFee] = useState<number | null>(null);
  const [routeStopMaxMinutes, setRouteStopMaxMinutes] = useState<number | null>(null);
  const [quoteIsNight, setQuoteIsNight] = useState(false);
  // The whole configured row, as the price engine takes it: what lets
  // the booking say a price before the offer ("79 lei · în Oradea").
  // Only ever a preview; the server's quote is the price.
  const [pricing, setPricing] = useState<PricingConfig | null>(null);

  // step: mobility (escort/hourly + protego_vehicle variant — optional
  // The client's own estimate of kilometres (2026-08-04) is no longer
  // asked for (founder, 2026-12-23: "km ăia mai au acolo rostul?"). It
  // was optional and nobody measured the real distance, so only a client
  // who declared a long way paid for it. The rule itself stays in the
  // price settings, unused, until kilometres are measured.

  // step: context
  // No answer until the client taps one: "No" used to be chosen in
  // advance, so a client who did not read went on as normal risk.
  const [hasKnownThreat, setHasKnownThreat] = useState<ThreatAnswer>(null);
  const [contextKind, setContextKind] = useState<ContextKind>(preset.contextKind ?? "usual");
  // Opened from a situation, the kind of trip is already known: it is
  // shown, and asked again only if the client wants to change it.
  const [changingContextKind, setChangingContextKind] = useState(false);
  const showContextKindQuestion = presetLeavesContextOpen || changingContextKind;
  const [contextDetails, setContextDetails] = useState("");

  // step: quote/result
  const [quoteLines, setQuoteLines] = useState<QuoteLine[]>([]);
  const [quoteTotal, setQuoteTotal] = useState<number | null>(null);
  // What is held on the card: the offer plus, for services sold by time,
  // one interval in reserve (C18). The server decides both figures; the
  // screens only say them before the client pays.
  const [quoteHold, setQuoteHold] = useState<number | null>(null);
  const [holdExtraHours, setHoldExtraHours] = useState(0);
  // pricing_config.coef_extension: what time added during the mission
  // is multiplied by (1 = the same price as booked time). The reserve
  // held on the card is such time, and the offer says so.
  const [extensionCoef, setExtensionCoef] = useState(1);
  // The cancellation terms (closed decision 22), said on the offer
  // before the client pays. Values from pricing_config.
  const [cancelTerms, setCancelTerms] = useState<{ freeMinutes: number; feePct: number; feeMinimum: number } | null>(
    null
  );
  const [riskLevel, setRiskLevel] = useState<"normal" | "high" | null>(null);
  // What "Blochează X lei pe card" said when it was pressed. Null when
  // the review had no price to say. If the server's hold is another
  // amount, the card form does not open by itself: the client is shown
  // the server's offer first.
  const [holdSaid, setHoldSaid] = useState<number | null>(null);
  // The whole cancellation rule, opened from its one-line form.
  const [cancelTermsOpen, setCancelTermsOpen] = useState(false);
  const [reviewDeclined, setReviewDeclined] = useState(false);

  // Dispatcher-1 fix (2026-08-05): a high-risk mission sits on this
  // "result" screen in status 'review' until a dispatcher calls the
  // client and approves/declines from the console
  // (apps/web .../console-client.tsx confirmMission/declineMission).
  // That console action is a raw `missions.update()`, not a push — and
  // this screen previously had no way to notice the change short of the
  // client force-quitting and reopening the app. Poll the same way
  // lib/payment-step.tsx already does for the Stripe-webhook gap, just
  // over a longer window since a dispatcher callback can take minutes,
  // not seconds.
  useEffect(() => {
    if (step !== "result" || riskLevel !== "high" || !missionId) return;
    const interval = setInterval(async () => {
      const { data } = await supabase.from("missions").select("status").eq("id", missionId).single();
      if (data?.status === "confirmed") {
        clearInterval(interval);
        router.push(`/mission/${missionId}`);
      } else if (data?.status === "cancelled_dispatcher") {
        clearInterval(interval);
        setReviewDeclined(true);
      }
    }, 4000);
    return () => clearInterval(interval);
  }, [step, riskLevel, missionId, router]);

  // After payment a normal-risk mission has no screen of its own here
  // any more (audit of 2026-12-11, proposal H1): the booking hands over
  // to the mission screen, which says what is happening while an agent
  // is found, who is coming, and what happened if the mission was
  // called off. The "result" step is left for a mission in review.

  useEffect(() => {
    if (!session || missionId) return;
    let cancelled = false;
    (async () => {
      const { data: svc, error: svcError } = await supabase
        .from("services")
        .select("id")
        .eq("key", serviceKey)
        .single();
      if (svcError || !svc) {
        if (!cancelled) setError(svcError?.message ?? `unknown service ${serviceKey}`);
        return;
      }
      if (!cancelled) setServiceId(svc.id);
      const { data, error: insertError } = await supabase
        .from("missions")
        .insert({ client_id: session.user.id, service_id: svc.id, city: PILOT_CITY })
        .select("id")
        .single();
      if (insertError) {
        if (!cancelled) setError(insertError.message);
        return;
      }
      if (!cancelled) setMissionId(data.id);
    })();
    return () => {
      cancelled = true;
    };
  }, [session, missionId, serviceKey]);

  const isRideForDistance = serviceKey === "protect_ride";
  const pickupPinned = pinInfo !== null && pinInfo.address === pickupAddress && pickupPoint !== null;
  const pinnedLat = pickupPinned ? pickupPoint.lat : null;
  const pinnedLng = pickupPinned ? pickupPoint.lng : null;
  // Both ends are addresses the booking can go on with (a street still
  // waiting for its number is not one yet).
  const routeEndsReady =
    isAddressReady({
      address: pickupAddress,
      placeId: pickupPlaceId,
      precision: pickupPrecision,
      numberStatus: pickupNumberStatus,
    }) &&
    isAddressReady({
      address: destinationAddress,
      placeId: destinationPlaceId,
      precision: destinationPrecision,
      numberStatus: destinationNumberStatus,
    });
  useEffect(() => {
    if (!isRideForDistance) return;
    // Only between two confirmed addresses. The way used to be asked
    // for typed text as well, on every pause in the typing: each of
    // those is a paid request, and the booking cannot go on from an
    // unconfirmed address anyway. With an address being changed, what
    // was measured for the old one is dropped, so that no zone and no
    // price is said for a route that is no longer the one on screen.
    if (!routeEndsReady || !pickupPlaceId || !destinationPlaceId) {
      /* eslint-disable react-hooks/set-state-in-effect -- dropping what was measured for an address that is being changed is the point, not a synchronization smell */
      setRoutePreview(null);
      setDistanceKm("");
      setDistanceError(null);
      setDistanceLoading(false);
      /* eslint-enable react-hooks/set-state-in-effect */
      return;
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      setDistanceLoading(true);
      setDistanceError(null);
      computeRoute({
        originPlaceId: pickupPlaceId,
        destinationPlaceId: destinationPlaceId,
        originAddress: pickupAddress,
        destinationAddress: destinationAddress,
        // A pickup confirmed under the pin is measured from the pin. A
        // typed one is measured from its address, as before: its point
        // is only that address looked up, and asking again would cost a
        // second route for the same answer.
        originPoint: pinnedLat !== null && pinnedLng !== null ? { lat: pinnedLat, lng: pinnedLng } : null,
      })
        .then((route) => {
          if (cancelled) return;
          setDistanceKm(String(route.distance_km));
          setRoutePreview({ polyline: route.polyline, origin: route.origin, destination: route.destination });
        })
        .catch((err) => {
          // distanceKm is left empty on failure — compute_quote()'s
          // default_distance_km fallback covers this, per the founder's
          // explicit instruction that it stays only as a safety net.
          if (!cancelled) {
            setDistanceError(err instanceof Error ? err.message : "route lookup failed");
            setRoutePreview(null);
            setDistanceKm("");
          }
        })
        .finally(() => {
          if (!cancelled) setDistanceLoading(false);
        });
    }, 0);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    isRideForDistance,
    routeEndsReady,
    pickupPlaceId,
    destinationPlaceId,
    pickupAddress,
    destinationAddress,
    pinnedLat,
    pinnedLng,
  ]);

  useEffect(() => {
    if (step !== "where" || gpsStatus !== "idle" || pickupAddress || pickupPlaceId) return;
    let cancelled = false;
    if (usePicker) {
      // With the map, the position only moves the map there. No address
      // is looked up until the client confirms the place: moving a map
      // costs nothing, a lookup does.
      getCurrentDevicePosition().then((position) => {
        if (cancelled) return;
        setGpsStatus(position.status);
        if (position.status !== "ok") return;
        setOwnPosition({ lat: position.lat, lng: position.lng, accuracyMeters: position.accuracy ?? null });
        if (pickerTouched.current) return;
        jumpPickerTo({ lat: position.lat, lng: position.lng });
        // A position good to a doorway becomes the pickup by itself, and
        // its address is looked up — once, as for a place confirmed by
        // hand. A rougher one only moves the map there.
        if (isPositionGoodForPickup(position.accuracy) && !ownPickupTried.current && !rebooking.current) {
          ownPickupTried.current = true;
          takeOwnPosition.current?.({ lat: position.lat, lng: position.lng });
        }
      });
      return () => {
        cancelled = true;
      };
    }
    getCurrentPickupLocation().then((result) => {
      if (cancelled) return;
      setGpsStatus(result.status);
      if (result.status === "ok") {
        setPickupAddress(result.formattedAddress);
        setPickupPlaceId(null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [step, gpsStatus, pickupAddress, pickupPlaceId, usePicker]);

  // Client-7 fix (2026-08-05): "GPS prefill only works once per session —
  // complete a booking, return to Home, enter another service, pickup no
  // longer auto-fills." gpsStatus flips away from "idle" the first time
  // the effect above resolves and never resets itself, so if this screen
  // is ever revisited for a fresh booking without a full unmount (Expo
  // Router dynamic routes can reuse the mounted [service] screen instance
  // across param changes), the guard silently skips forever after the
  // first visit. Re-arm it on every focus of the "where" step, as long as
  // the client hasn't already typed/picked their own address — same
  // never-overwrite invariant as the effect above.
  //
  // F6 fix (2026-08-07, audit-findings.md): the callback below used to
  // list pickupAddress/pickupPlaceId in its own dependency array, which
  // meant useFocusEffect re-ran it on every keystroke, not just on a
  // real focus/blur transition — a client backspacing the pickup field
  // to empty (meaning to type a different address) would re-trigger
  // this mid-edit, silently refilling the field with a GPS position a
  // moment later. Reading the live values via refs keeps the memoized
  // callback's identity stable across renders (deps: only `step`), so
  // React Navigation only invokes it on genuine focus events or an
  // actual step change — never on a keystroke.
  const pickupAddressRef = useRef(pickupAddress);
  const pickupPlaceIdRef = useRef(pickupPlaceId);
  useEffect(() => {
    pickupAddressRef.current = pickupAddress;
  }, [pickupAddress]);
  useEffect(() => {
    pickupPlaceIdRef.current = pickupPlaceId;
  }, [pickupPlaceId]);

  useFocusEffect(
    useCallback(() => {
      if (step === "where" && !pickupAddressRef.current && !pickupPlaceIdRef.current) {
        ownPickupTried.current = false;
        setGpsStatus("idle");
      }
    }, [step])
  );

  // P1a fix (2026-08-07, founder QA): "prefill never recovers even after
  // manually enabling location in Settings." useFocusEffect above only
  // fires on in-app navigation focus changes — it never fires when the
  // client leaves the whole app for the OS Settings screen and comes
  // back, since that's not an in-app navigation event at all. Listening
  // for AppState -> "active" catches exactly that case: re-arm the
  // prefill so the very next check reflects whatever the client actually
  // changed while this app was backgrounded.
  const stepRef = useRef(step);
  useEffect(() => {
    stepRef.current = step;
  }, [step]);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      if (
        nextState === "active" &&
        stepRef.current === "where" &&
        !pickupAddressRef.current &&
        !pickupPlaceIdRef.current
      ) {
        setGpsStatus("idle");
      }
    });
    return () => subscription.remove();
  }, []);

  // Client-6 fix (2026-08-05): "when location is OFF, the address field
  // just says location is disabled — instead, tapping the field should
  // PROMPT to enable GPS". Fires on focus, never blocks typing — after
  // the prompt (or if the client dismisses it), gpsStatus resets to
  // "idle" so the existing prefill effect gets one more real attempt.
  function handlePickupFocus() {
    if (pickupAddress || pickupPlaceId) return;
    if (gpsStatus !== "services_disabled" && gpsStatus !== "permission_denied") return;
    promptEnableLocation(gpsStatus).then(() => setGpsStatus("idle"));
  }

  // The line under the pickup field always says where the location
  // stands: being looked for, or why it did not come, with a tap to try
  // again. Before, a position that never arrived (location switched off
  // on the phone, a browser that gave no answer) left the field empty
  // with no word about it (founder, on the test link, 2026-12-06).
  function retryLocation() {
    if (pickupAddress || pickupPlaceId) return;
    if (gpsStatus === "unavailable") {
      setGpsStatus("idle");
      return;
    }
    handlePickupFocus();
  }

  // In a browser that refuses the page, a tap on the hint has nothing
  // to trigger: the browser will not ask again, and a page cannot open
  // its settings. Seen on a real phone (2026-12-06): the hint said
  // "allow location in the browser's settings" and tapping it did
  // nothing at all. So there the tap opens the steps instead, with a
  // button that tries again once they are done.
  const [locationHelpOpen, setLocationHelpOpen] = useState(false);
  const locationRefusedByBrowser = Platform.OS === "web" && gpsStatus === "permission_denied";
  function onLocationHintPress() {
    if (locationRefusedByBrowser) {
      setLocationHelpOpen((open) => !open);
      return;
    }
    retryLocation();
  }
  function retryAfterHelp() {
    setLocationHelpOpen(false);
    if (!pickupAddress && !pickupPlaceId) setGpsStatus("idle");
  }
  const locationHintKey =
    pickupAddress || pickupPlaceId
      ? null
      : gpsStatus === "idle"
        ? "booking.locating"
        : gpsStatus === "services_disabled"
          ? "booking.locationDisabledHint"
          : gpsStatus === "permission_denied"
            ? Platform.OS === "web"
              ? "booking.locationPermissionHintWeb"
              : "booking.locationPermissionHint"
            : gpsStatus === "unavailable"
              ? Platform.OS === "web"
                ? "booking.locationUnavailableHintWeb"
                : "booking.locationUnavailableHint"
              : null;

  // The location did not come and the field is still empty: in a
  // browser, keep an ear out for it, so that switching location on from
  // the phone's quick settings fills the address without another tap
  // (see watchForDeviceLocation). Typing an address stops the watch: a
  // position never replaces what the client wrote.
  const locationMissing =
    step === "where" &&
    !pickupAddress &&
    !pickupPlaceId &&
    (gpsStatus === "services_disabled" || gpsStatus === "permission_denied" || gpsStatus === "unavailable");
  useEffect(() => {
    if (!locationMissing) return;
    return watchForDeviceLocation(() => setGpsStatus("idle"));
  }, [locationMissing]);

  useEffect(() => {
    if (!session) return;
    supabase
      .from("protected_persons")
      .select("id, full_name, relation")
      .eq("owner_id", session.user.id)
      .then(({ data }) => {
        setProtectedPersons(data ?? []);
        // For someone else, and nobody saved yet: the form for a new
        // person is already open when the client reaches that step.
        if (presetForOther && (data ?? []).length === 0) setAddingPerson(true);
      });
  }, [session, presetForOther]);

  useEffect(() => {
    // P2f QA fix: booking.me used to be called with a hardcoded
    // `name: ""` — always blank ("Eu — "), never the client's real
    // name, because this screen never fetched its own profile at all.
    if (!session) return;
    supabase
      .from("profiles")
      .select("full_name")
      .eq("id", session.user.id)
      .single()
      .then(({ data }) => setOwnFullName(data?.full_name ?? null));
  }, [session]);

  // 2026-08-04 v2.4 — read-only preview of the configured rates so the
  // selection screens can show real numbers ("25 lei / primele 15 min,
  // apoi X lei/min") before the client ever reaches the quote step. The
  // actual charge always comes from compute_quote() server-side; this
  // fetch never feeds into the price itself.
  useEffect(() => {
    if (!serviceId) return;
    let cancelled = false;
    supabase
      .from("pricing_config")
      .select("*")
      .eq("service_id", serviceId)
      .eq("city", PILOT_CITY)
      .single()
      .then(({ data }) => {
        if (cancelled || !data) return;
        setAccompanyFee(data.accompany_inside_fee);
        setAccompanyIncludedMinutes(data.accompany_inside_included_minutes);
        setAccompanyHourlyThresholdMinutes(data.accompany_inside_hourly_threshold_minutes);
        setWaitFreeMinutes(data.wait_free_minutes);
        setWaitPerMinuteRate(data.wait_per_minute_rate);
        const includedMinutes = Number(data.accompany_inside_included_minutes);
        setRideOptions((options) => ({ ...options, accompanyMinutes: includedMinutes }));
        setPricing(pricingConfigFromRow(data));
        setMaxPartySize(data.max_party_size);
        setMaxAgentCount(data.max_agent_count);
        setSecondAgentFromPartySize(data.second_agent_from_party_size);
        setZones(data.price_includes_vat ? parsePricingZones(data.zones) : null);
        setRouteStopFee(data.route_stop_fee);
        setRouteStopMaxMinutes(data.route_stop_max_minutes);
        setWaitMaxMinutes(data.wait_max_minutes);
        setAccompanyMaxMinutes(data.accompany_inside_max_minutes);
        if (data.block_minutes !== null) {
          const choices = blockDurationChoices({
            minHours: Number(data.min_billing_hours),
            maxHours: data.max_booking_hours === null ? MAX_DURATION.escort : Number(data.max_booking_hours),
            blockMinutes: data.block_minutes,
          });
          if (choices.length > 0) {
            setEscortChoices(choices);
            // A duration the settings no longer offer gives way to the shortest one.
            setDurationHours((hours) => (choices.includes(hours) ? hours : choices[0]!));
          }
        } else if (Number(data.min_billing_hours) > 0) {
          // Sold by the hour: the counter starts at the least that is billed.
          const least = Math.ceil(Number(data.min_billing_hours));
          setHourlyMinHours(least);
          // Nobody chose yet: start from the least the settings bill. A
          // duration already chosen only moves up to it.
          const unchosen = durationUnchosen.current;
          setDurationHours((hours) => (unchosen ? least : Math.max(hours, least)));
        }
        setHoldExtraHours(Number(data.hold_extra_hours ?? 0));
        const coef = Number(data.coef_extension ?? 1);
        setExtensionCoef(Number.isFinite(coef) && coef > 1 ? coef : 1);
        setCancelTerms({
          freeMinutes: Number(data.free_cancel_minutes),
          feePct: Number(data.cancellation_fee_pct),
          feeMinimum: Number(data.cancellation_fee_minimum),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [serviceId]);

  // The way back to another address is measured once, when both ends
  // are confirmed: from the destination to that address. One paid
  // request per confirmed address, like the way out; nothing is asked
  // while the client types.
  const returnPlaceId =
    serviceKey === "protect_ride" && rideOptions.roundTrip && returnElsewhere && isAddressReady(returnTo)
      ? returnTo.placeId
      : null;
  const returnMeasured =
    returnRoute &&
    returnPlaceId !== null &&
    returnRoute.forPlaceId === returnPlaceId &&
    returnRoute.fromPlaceId === destinationPlaceId
      ? returnRoute
      : null;
  const returnAddressText = returnTo.address;
  useEffect(() => {
    if (!returnPlaceId || !destinationPlaceId || returnMeasured) return;
    let cancelled = false;
    computeRoute({
      originPlaceId: destinationPlaceId,
      destinationPlaceId: returnPlaceId,
      originAddress: destinationAddress,
      destinationAddress: returnAddressText,
      originPoint: null,
    })
      .then((route) => {
        if (cancelled) return;
        setReturnRoute({
          forPlaceId: returnPlaceId,
          fromPlaceId: destinationPlaceId,
          km: route.distance_km,
          point: route.destination,
        });
        setReturnRouteFailedFor(null);
      })
      .catch(() => {
        if (!cancelled) setReturnRouteFailedFor(returnPlaceId);
      });
    return () => {
      cancelled = true;
    };
    // The texts of the two addresses go with their ids.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [returnPlaceId, destinationPlaceId, returnMeasured]);

  const isRide = serviceKey === "protect_ride";
  // Where a ride starts is a pickup; where an Escort or a Dedicated
  // agent starts is a meeting place. The map's texts that name it have
  // a second wording, under the same key with "Meet" at the end.
  const placeKey = (key: string) => (isRide ? key : `${key}Meet`);
  const waitsForPerson = awaitsPersonChoice(presetForOther, personChosen);
  const selectedPerson = protectedPersons.find((person) => person.id === selectedPersonId) ?? null;
  const selectedRelation = selectedPerson?.relation ?? null;
  const childChosen = (addingPerson && newPersonRelation === "child") || selectedRelation === "child";

  // "Azi" and "Mâine" by name, any later day by its date.
  function scheduledDayName(slot: Date): string {
    const today = new Date();
    if (isSameDay(slot, today)) return t("booking.today");
    const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
    return isSameDay(slot, tomorrow) ? t("booking.tomorrow") : formatDayLabel(slot);
  }

  // What the two labels under the addresses say.
  const whenLabel =
    whenChoice === "now"
      ? t("booking.now")
      : whenChoice === "in30"
        ? t("booking.in30")
        : scheduledSlot
          ? `${scheduledDayName(scheduledSlot)}, ${formatTime(scheduledSlot)}`
          : t("booking.schedulePick");
  const whoLabel = waitsForPerson
    ? t("booking.forWhomPick")
    : selectedPerson
      ? partySize > 1
        ? `${selectedPerson.full_name} · ${t("booking.partyCount", { count: partySize })}`
        : selectedPerson.full_name
      : partySize > 1
        ? t("booking.partyCount", { count: partySize })
        : t("booking.partyJustMe");
  // Escort and Hourly also choose how many agents come.
  const peopleLabel =
    isRide || waitsForPerson ? whoLabel : `${whoLabel} · ${t("quote.agentCount", { count: agentCount })}`;
  const reserveAmount = quoteHold !== null && quoteTotal !== null ? Math.max(quoteHold - quoteTotal, 0) : 0;

  // Founder + coordinator decision (2026-08-03): address confirmation is
  // mandatory, not just available — a real agent gets dispatched to
  // whatever ends up stored on the mission, so raw unconfirmed text
  // ("nothing ambiguous advances") must never proceed past this step.
  const pickup: ConfirmedAddress = {
    address: pickupAddress,
    placeId: pickupPlaceId,
    precision: pickupPrecision,
    numberStatus: pickupNumberStatus,
    point: pickupPoint,
  };
  const destination: ConfirmedAddress = {
    address: destinationAddress,
    placeId: destinationPlaceId,
    precision: destinationPrecision,
    numberStatus: destinationNumberStatus,
  };
  // The block, staircase and flat belong to one confirmed address. When
  // another one replaces it they are cleared, unless it is the same
  // building (the pin nudged onto the right entrance).
  const pickupDetailsFor = useRef<DetailedPlace | null>(null);
  const destinationDetailsFor = useRef<DetailedPlace | null>(null);
  function setPickup(next: ConfirmedAddress) {
    setPickupFromLocation(false);
    setPickupAddress(next.address);
    setPickupPlaceId(next.placeId);
    setPickupPrecision(next.precision);
    setPickupNumberStatus(next.numberStatus);
    setPickupPoint(next.point ?? null);
    if (isAddressReady(next)) {
      const place: DetailedPlace = { address: next.address, point: next.point ?? null };
      if (pickupDetailsFor.current && !keepsPlaceDetails(pickupDetailsFor.current, place)) {
        setPickupPlace(EMPTY_PLACE_DETAILS);
        setPickupRemembered(false);
      }
      pickupDetailsFor.current = place;
    }
  }
  // The client typed or changed the details: they are theirs from now on.
  function editPickupPlace(next: PlaceDetails) {
    setPickupRemembered(false);
    setPickupPlace(next);
  }

  // The client's own earlier missions that said something about their
  // pickup, newest first. Read once; a failed read only means nothing is
  // offered.
  const rememberForClient = session?.user.id ?? null;
  useEffect(() => {
    if (!rememberForClient) return;
    let cancelled = false;
    supabase
      .from("missions")
      .select("pickup_address, pickup_lat, pickup_lng, pickup_details")
      .eq("client_id", rememberForClient)
      .not("pickup_details", "is", null)
      .order("created_at", { ascending: false })
      .limit(20)
      .then(({ data }) => {
        if (cancelled) return;
        const rows = Array.isArray(data) ? data : [];
        setEarlierPickups(
          rows
            .filter((row) => typeof row.pickup_address === "string" && typeof row.pickup_details === "string")
            .map((row) => ({
              address: row.pickup_address as string,
              point:
                typeof row.pickup_lat === "number" && typeof row.pickup_lng === "number"
                  ? { lat: row.pickup_lat, lng: row.pickup_lng }
                  : null,
              details: row.pickup_details,
            }))
        );
      });
    return () => {
      cancelled = true;
    };
  }, [rememberForClient]);

  // A confirmed pickup the client was taken from before: what they said
  // then is put back in the form, once, and only if they have not said
  // anything about this place yet. Tried again when the point of the
  // address becomes known (a pin a few metres off is the same building).
  const pickupReady = isAddressReady(pickup);
  const pickupPointKnown = pickupPoint !== null;
  useEffect(() => {
    if (!earlierPickups || !pickupReady) return;
    const key = `${pickupAddress}|${pickupPointKnown ? "point" : ""}`;
    if (rememberedTriedFor.current === key) return;
    rememberedTriedFor.current = key;
    if (pickupDetails) return;
    const line = rememberedPlaceDetails({ address: pickupAddress, point: pickupPoint }, earlierPickups);
    if (!line) return;
    /* eslint-disable react-hooks/set-state-in-effect -- filling the form from the client's last mission when the address and the earlier missions are both known is the point */
    setPickupPlace(parsePlaceDetails(line));
    setPickupRemembered(true);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [earlierPickups, pickupReady, pickupAddress, pickupPointKnown, pickupPoint, pickupDetails]);

  // The client's own position, good to a doorway, taken as the pickup
  // without asking (B1). One lookup, like a place confirmed by hand.
  // Whatever the client did meanwhile wins: a typed address or a moved
  // map is never replaced by this.
  async function takeOwnPositionAsPickup(point: LatLng) {
    setLocatingAddress(true);
    try {
      const chosen = pinAddress(await reverseGeocodeForPin(point.lat, point.lng));
      if (!chosen || pickerTouched.current || pickupAddressRef.current || pickupPlaceIdRef.current) return;
      setPinInfo({ address: chosen.place.formatted_address, near: chosen.near });
      setPickup({
        address: chosen.place.formatted_address,
        placeId: chosen.place.place_id,
        precision: "exact",
        numberStatus: null,
        point,
      });
      setPickupFromLocation(true);
      setPickerMoved(false);
    } catch {
      // No address for the position: the client confirms a place on the
      // map or types the address, as without a position.
    } finally {
      setLocatingAddress(false);
    }
  }

  useEffect(() => {
    takeOwnPosition.current = (point) => void takeOwnPositionAsPickup(point);
  });

  // "Confirm the pickup place": the one moment the address under the pin
  // is looked up. One lookup per confirmed place, by the founder's rule
  // (2026-12-06: "it must not burn credits").
  async function confirmPlaceOnMap() {
    if (!pickerCenter || confirmingPlace) return;
    const point = pickerCenter;
    setConfirmingPlace(true);
    setPlaceLookup("none");
    try {
      // Google's answers for the point, most exact first; where it only
      // has a location code the nearest street is used and said to be
      // "near" (pinAddress, @protego/domain).
      const chosen = pinAddress(await reverseGeocodeForPin(point.lat, point.lng));
      if (!chosen) {
        // Nothing an agent can be sent to (a field, a whole district).
        setPlaceLookup("noAddress");
        return;
      }
      setPinInfo({ address: chosen.place.formatted_address, near: chosen.near });
      setPickup({
        address: chosen.place.formatted_address,
        placeId: chosen.place.place_id,
        // The pin is the exact place, whatever the address says: a street
        // with no number needs no "what number?" when the point itself
        // travels with the mission.
        precision: "exact",
        numberStatus: null,
        point,
      });
      setPickerMoved(false);
      // With a destination already set, the way from the new place is
      // shown as soon as it is measured.
      setAdjustingPickup(false);
      // Confirmed from far out, a pin covers a whole block. The map
      // comes in close on the confirmed point, so the client sees where
      // it landed and can put it on the right entrance.
      jumpPickerTo(point);
    } catch {
      setPlaceLookup("error");
    } finally {
      setConfirmingPlace(false);
    }
  }

  // The map came to rest. Back on the confirmed point (by "My location"
  // or by hand), the place counts as confirmed again: there is nothing
  // new to confirm.
  function onPickerCenterChange(center: LatLng) {
    setPickerCenter(center);
    if (
      pickupPlaceId &&
      pickupPoint &&
      Math.abs(center.lat - pickupPoint.lat) < 0.00005 &&
      Math.abs(center.lng - pickupPoint.lng) < 0.00005
    ) {
      setPickerMoved(false);
    }
  }

  // From the route back to the pin, on the confirmed pickup.
  function adjustPickupOnMap() {
    setAdjustingPickup(true);
    const point = pickupPoint ?? routePreview?.origin ?? null;
    if (point) {
      pickerTouched.current = true;
      jumpPickerTo(point);
    }
  }

  function onMyLocationPress() {
    if (ownPosition) {
      pickerTouched.current = false;
      jumpPickerTo(ownPosition);
      return;
    }
    // No position yet: say how to get one, or simply try again.
    if (Platform.OS === "web" && gpsStatus === "permission_denied") {
      setLocationHelpOpen(true);
      return;
    }
    pickerTouched.current = false;
    setGpsStatus("idle");
  }

  function onPickerAvailability(available: boolean) {
    setPickerAvailable(available);
    // No real map in this build: go back to filling the address from
    // the position, as before the map existed.
    if (!available && !pickupAddressRef.current && !pickupPlaceIdRef.current) setGpsStatus("idle");
  }

  // An address confirmed by typing comes without a point (suggestions
  // carry none). One lookup finds it, so the map can show the place and
  // the client can move the pin onto the right entrance.
  useEffect(() => {
    if (!usePicker || !pickupPlaceId || pickupPoint) return;
    let cancelled = false;
    geocodeAddress(pickupAddress)
      .then((result) => {
        if (cancelled || !result) return;
        setPickupPoint({ lat: result.lat, lng: result.lng });
      })
      .catch(() => {
        // The address stays confirmed; the map just does not move.
      });
    return () => {
      cancelled = true;
    };
  }, [usePicker, pickupPlaceId, pickupPoint, pickupAddress]);

  // The map follows the confirmed point when it came from somewhere
  // other than the pin (a typed address, a numbered address).
  useEffect(() => {
    if (!usePicker || !pickupPoint) return;
    const here = pickerCenter;
    const sameSpot =
      here !== null && Math.abs(here.lat - pickupPoint.lat) < 0.00005 && Math.abs(here.lng - pickupPoint.lng) < 0.00005;
    if (sameSpot) return;
    pickerTouched.current = true;
    jumpCount.current += 1;
    setPickerJump({ lat: pickupPoint.lat, lng: pickupPoint.lng, key: jumpCount.current });
    setPickerMoved(false);
    // pickerCenter is read, not watched: only a new confirmed point moves the map.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [usePicker, pickupPoint]);
  function setDestination(next: ConfirmedAddress) {
    // Another destination is another way there: the map shows it.
    setAdjustingPickup(false);
    setDestinationAddress(next.address);
    setDestinationPlaceId(next.placeId);
    setDestinationPrecision(next.precision);
    setDestinationNumberStatus(next.numberStatus);
    if (isAddressReady(next)) {
      const place: DetailedPlace = { address: next.address };
      if (destinationDetailsFor.current && !keepsPlaceDetails(destinationDetailsFor.current, place)) {
        setDestinationPlace(EMPTY_PLACE_DETAILS);
      }
      destinationDetailsFor.current = place;
    }
  }

  // The places of the earlier mission, once they are looked up. Whatever
  // the client has typed meanwhile stays: only an empty field is filled.
  useEffect(() => {
    applyRebook.current = (places) => {
      if (places.pickup && !pickupAddress && !pickupPlaceId) {
        setPinInfo(null);
        setPickup(places.pickup);
        setPickerMoved(false);
        if (!pickerTouched.current) jumpPickerTo(places.pickup.point);
      }
      if (isRide && places.destination && !destinationAddress && !destinationPlaceId) {
        setDestination(places.destination);
      }
      if (places.durationHours !== null) {
        durationUnchosen.current = false;
        setDurationHours(places.durationHours);
      }
    };
  });

  const clientId = session?.user.id ?? null;
  useEffect(() => {
    if (!againMissionId || !clientId || rebookStarted.current) return;
    rebookStarted.current = true;
    let cancelled = false;
    void (async () => {
      try {
        const { data: earlier } = await supabase
          .from("missions")
          .select("pickup_address, destination_address, duration_hours")
          .eq("id", againMissionId)
          .eq("client_id", clientId)
          .maybeSingle();
        if (cancelled) return;
        if (!earlier) {
          setRebook("none");
          return;
        }
        const pickupText = earlier.pickup_address ?? "";
        const destinationText = isRide ? (earlier.destination_address ?? "") : "";
        const [pickupLookup, destinationLookup] = await Promise.all([
          pickupText ? geocodeAddress(pickupText).catch(() => null) : Promise.resolve(null),
          destinationText ? geocodeAddress(destinationText).catch(() => null) : Promise.resolve(null),
        ]);
        if (cancelled) return;
        const pickupAgain = rebookedAddress(pickupText, pickupLookup);
        const destinationAgain = rebookedAddress(destinationText, destinationLookup);
        const earlierHours = Number(earlier.duration_hours);
        const durationAgain =
          serviceKey === "escort"
            ? (ESCORT_DURATIONS.find((hours) => hours === earlierHours) ?? null)
            : serviceKey === "hourly" && Number.isInteger(earlierHours) && earlierHours >= MIN_DURATION.hourly
              ? earlierHours
              : null;
        applyRebook.current?.({ pickup: pickupAgain, destination: destinationAgain, durationHours: durationAgain });
        const missing = (pickupText && !pickupAgain) || (destinationText && !destinationAgain);
        setRebook(missing ? "partial" : "done");
      } catch {
        if (!cancelled) setRebook("none");
      } finally {
        rebooking.current = false;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [againMissionId, clientId, isRide, serviceKey]);

  const routeKm = Number.parseFloat(distanceKm);
  const routeMeasured = isRide && zones !== null && Number.isFinite(routeKm) && routeKm > 0;
  const routeZone = routeMeasured ? pricingZoneFor(zones, routeKm) : null;
  const outsideServiceArea = routeMeasured && routeZone === null;
  // The way back: asked for at another address, and where that stands.
  const returnAsked = isRide && rideOptions.roundTrip && returnElsewhere;
  const returnZone = returnAsked && returnMeasured && zones !== null ? pricingZoneFor(zones, returnMeasured.km) : null;
  const returnOutside = returnAsked && returnMeasured !== null && returnZone === null;
  const returnFailed = returnAsked && returnPlaceId !== null && returnRouteFailedFor === returnPlaceId;
  const returnReady = !returnAsked || returnZone !== null;
  const returnKm = returnAsked && returnMeasured && returnZone ? returnMeasured.km : null;

  // The price of the ride, said as soon as the route is known (audit of
  // 2026-12-11: B5). Night goes by the start the client chose; with a
  // day and time still to be picked there is nothing to say yet.
  const now = new Date();
  const startKnown = whenChoice !== "schedule" || scheduledSlot !== null;
  const previewStart =
    whenChoice === "now" ? null : whenChoice === "in30" ? new Date(now.getTime() + 30 * 60 * 1000) : scheduledSlot;
  const ridePreviewInput =
    isRide && pricing !== null && routeZone !== null && startKnown && !distanceLoading
      ? {
          serviceKey,
          agentCount: 1,
          hours: 0,
          km: routeKm,
          mobility: "protego_vehicle" as const,
          scheduledAt: previewStart,
          now,
        }
      : null;
  const rideBasePreview = ridePreviewInput && pricing ? bookingPreview(ridePreviewInput, pricing) : null;

  // The whole booking as the review screen prices it, for all three
  // services: what the offer will say and what will be held. The server
  // works out the same from the same things when the button is pressed.
  const fullPreview =
    pricing === null || !startKnown
      ? null
      : isRide
        ? ridePreviewInput
          ? bookingPreview(
              {
                ...ridePreviewInput,
                roundTrip: rideOptions.roundTrip,
                returnKm,
                waitMinutes: rideOptions.wait ? rideOptions.waitMinutes : 0,
                accompanyMinutes: rideOptions.accompany ? rideOptions.accompanyMinutes : 0,
                routeStop: routeStopFee !== null && rideOptions.routeStop,
              },
              pricing
            )
          : null
        : mobility === null
          ? null
          : bookingPreview(
              {
                serviceKey,
                agentCount,
                hours: durationHours,
                km: null,
                mobility,
                scheduledAt: previewStart,
                now,
                holdExtraHours,
                extensionCoef,
              },
              pricing
            );
  // A service sold by time, on its first two screens: the price of the
  // time chosen, next to the button. Until the client says how they
  // travel it is the price without the PROTEGO vehicle (on foot and with
  // their own car cost the same); the vehicle's own price is said on its
  // card. Once chosen, this is the review's own figure.
  const timePreview =
    !isRide && pricing !== null && startKnown
      ? bookingPreview(
          {
            serviceKey,
            agentCount,
            hours: durationHours,
            km: null,
            mobility: mobility ?? "on_foot",
            scheduledAt: previewStart,
            now,
            holdExtraHours,
            extensionCoef,
          },
          pricing
        )
      : null;
  const timeInput = {
    serviceKey,
    agentCount,
    hours: durationHours,
    km: null,
    scheduledAt: previewStart,
    now,
    holdExtraHours,
    extensionCoef,
  };
  const withVehicle =
    !isRide && pricing !== null && startKnown
      ? bookingPreview({ ...timeInput, mobility: "protego_vehicle" }, pricing)
      : null;
  const withoutVehicle =
    !isRide && pricing !== null && startKnown ? bookingPreview({ ...timeInput, mobility: "on_foot" }, pricing) : null;
  const vehicleExtra = withVehicle && withoutVehicle ? withVehicle.total - withoutVehicle.total : null;
  // What the review's button does, by what is known before pressing it.
  const expectsReview = hasKnownThreat === true && computeRiskLevel({ hasKnownThreat, contextKind }) === "high";
  const previewReserve = fullPreview ? Math.max(fullPreview.hold - fullPreview.total, 0) : 0;
  const serverHold = quoteHold ?? quoteTotal;
  const priceChanged = holdSaid !== null && serverHold !== null && Math.abs(holdSaid - serverHold) > 0.005;
  const zoneLabel = routeZone
    ? t(routeZone.key === "metro" ? "quote.zoneMetro" : "quote.zoneCity", { city: PILOT_CITY })
    : null;
  const priceText = (amount: number) => t("common.lei", { amount: formatMoneyShort(amount) });
  const ridePriceCaption =
    rideBasePreview && zoneLabel
      ? rideBasePreview.isNight
        ? `${zoneLabel} · ${t("booking.priceNight")}`
        : zoneLabel
      : null;
  const timePriceWay = t(
    mobility === "protego_vehicle"
      ? "booking.priceWithProtegoVehicle"
      : mobility === "client_vehicle"
        ? "booking.priceWithOwnVehicle"
        : mobility === "on_foot"
          ? "booking.priceOnFoot"
          : "booking.priceWithoutVehicle"
  );
  const timePriceCaption = timePreview
    ? timePreview.isNight
      ? `${timePriceWay} · ${t("booking.priceNight")}`
      : timePriceWay
    : null;
  // The price next to "Continuă" on the first two screens, whatever is booked.
  const footerPrice = isRide
    ? null
    : timePreview
      ? {
          price: priceText(timePreview.total),
          priceCaption: timePriceCaption,
          priceLabel: t("booking.priceSoFar", { price: priceText(timePreview.total), caption: timePriceCaption ?? "" }),
        }
      : null;

  // One map: with the way to the destination known, the pickup map
  // shows it (see adjustingPickup).
  const routeForMap =
    isRide && routePreview?.origin && routePreview.destination && !distanceLoading
      ? { origin: routePreview.origin, destination: routePreview.destination, encodedPolyline: routePreview.polyline }
      : null;
  const pickerShowsRoute = usePicker && pickerAvailable === true && routeForMap !== null && !adjustingPickup;
  // "Finding where you are…" is said only for a few seconds: a phone that
  // does not answer (the browser's question left open, a slow fix) must
  // not keep the client from typing the address.
  if (pickupSettling && gpsStatus !== "idle" && !locatingAddress) setPickupSettling(false);
  // The row stands for the client's own position only: a place typed or
  // put on the map by hand keeps its field and its map, as before.
  const pickupCompact =
    pickupRowState({
      editing: pickupEditing,
      pickupReady: isAddressReady(pickup),
      pickupFromOwnPosition: pickupFromLocation,
      firstLookPending: pickupSettling,
    }) !== "field";
  const canContinueWhere =
    isAddressReady(pickup) && (!isRide || isAddressReady(destination)) && !outsideServiceArea;

  // Same "nothing ambiguous advances" principle: Escort/Hourly must
  // actively choose a mobility option (no preselection — it changes the
  // price, founder decision 2026-08-03), and a client_vehicle mission
  // additionally cannot proceed without all 3 legal/safety conditions
  // checked (consent, insurance, signature).
  // One PROTEGO car comes with an Escort or a Dedicated Agent mission:
  // the people protected and their agents have to fit in it (founder,
  // 2026-12-17; a second car belongs to the team missions, not built).
  const overOneVehicle =
    !isRide && mobility === "protego_vehicle" && vehicleOccupants(partySize, agentCount) > PROTEGO_VEHICLE_SEATS;
  const canContinueMobility =
    mobility !== null &&
    !overOneVehicle &&
    (mobility !== "client_vehicle" ||
      clientDrives === true ||
      (clientDrives === false && vehicleConsent && vehicleInsurance && vehicleSignature));

  // How many agents the configuration recommends for a party: one, or
  // two from second_agent_from_party_size people on — never more than
  // the service allows.
  function recommendedAgentsFor(people: number): number {
    const recommended = secondAgentFromPartySize !== null && people >= secondAgentFromPartySize ? 2 : 1;
    return Math.min(recommended, maxAgentCount);
  }

  function changePartySize(next: number) {
    setPartySize(next);
    if (!agentCountTouched) setAgentCount(recommendedAgentsFor(next));
  }

  // "Persoană nouă", straight from the booking: the profile only lists
  // saved people, so without this the booking could only ever be "for me".
  async function saveNewPerson() {
    const name = newPersonName.trim();
    if (!session || name.length < 2) return;
    setSavingPerson(true);
    setError(null);
    const { data, error: insertError } = await supabase
      .from("protected_persons")
      .insert({ owner_id: session.user.id, full_name: name, relation: newPersonRelation })
      .select("id, full_name, relation")
      .single();
    setSavingPerson(false);
    if (insertError || !data) {
      setError(t("booking.personSaveError"));
      return;
    }
    setProtectedPersons((persons) => [...persons, data]);
    setSelectedPersonId(data.id);
    setPersonChosen(true);
    setAddingPerson(false);
    setNewPersonName("");
  }

  // A new answer to "when" takes away what was said about the old one.
  function chooseWhen(choice: WhenChoice) {
    setWhenChoice(choice);
    setError(null);
  }

  /** null = "acum" (missions.scheduled_at's own convention — see that column's comment). */
  function resolveScheduledAt(): { value: string | null; error: string | null } {
    if (whenChoice === "now") return { value: null, error: null };
    if (whenChoice === "in30") return { value: new Date(Date.now() + 30 * 60 * 1000).toISOString(), error: null };

    // Picked from the lists; asked for again if nothing is picked or
    // if the time has meanwhile slipped too close.
    if (scheduledSlot === null || !isScheduleStillValid(scheduledSlot, new Date(), SCHEDULE_LEAD_MINUTES)) {
      return { value: null, error: t("booking.scheduleInvalid") };
    }
    return { value: scheduledSlot.toISOString(), error: null };
  }

  // "Blochează X lei pe card": the booking is saved, the server prices
  // it, and the card form follows. `saidHold` is the amount the button
  // showed, or null if it showed none.
  async function goToQuote(saidHold: number | null) {
    if (!missionId) return;
    // The button is off until then; this is the same rule, for any
    // other way of getting here.
    if (!isThreatAnswered(hasKnownThreat)) return;
    // And the identity check (see `identity` above): no money is held,
    // and no request leaves, before it allows it.
    if (identity.state === null || !mayCompleteBooking(identity.state, expectsReview)) return;

    const { value: scheduledAt, error: scheduleError } = resolveScheduledAt();
    if (scheduleError) {
      setError(scheduleError);
      return;
    }

    setBusy(true);
    setError(null);

    const { error: updateError } = await supabase
      .from("missions")
      .update({
        pickup_address: pickupAddress || null,
        destination_address: isRide ? destinationAddress || null : null,
        pickup_details: pickupDetails.trim() || null,
        // The point under the pin (or of the typed address the map showed
        // the pin on). Six decimals, as stored. Null without the map.
        pickup_lat: usePicker && pickupPoint ? Math.round(pickupPoint.lat * 1e6) / 1e6 : null,
        pickup_lng: usePicker && pickupPoint ? Math.round(pickupPoint.lng * 1e6) / 1e6 : null,
        destination_details: isRide ? destinationDetails.trim() || null : null,
        party_size: partySize,
        scheduled_at: scheduledAt,
        duration_hours: isRide ? null : durationHours,
        distance_km: isRide ? Number(distanceKm) || null : null,
        protected_person_id: selectedPersonId,
        agent_count: agentCount,
        // F4 recalibrated (2026-08-07, audit-findings.md): founder
        // decision — remove the entire agent-preference selector from
        // the pilot UI (not just the "female" option, which was the
        // prior 2026-08-03 decision). The column/enum stay in the data
        // model; the client no longer picks — always "any" for now.
        agent_preference: "any",
        dress_code: dressCode,
        // canContinueMobility already guarantees mobility is set by the
        // time this runs; the fallback is unreachable defense in depth.
        mobility: mobility ?? "on_foot",
        client_drives: mobility === "client_vehicle" && clientDrives === true,
        context_threat_known: hasKnownThreat,
        context_kind: contextKind,
        context_details: contextDetails || null,
        wait_at_destination_minutes: isRide && rideOptions.wait ? rideOptions.waitMinutes : null,
        accompany_inside_minutes: isRide && rideOptions.accompany ? rideOptions.accompanyMinutes : null,
        route_stop_requested: isRide && routeStopFee !== null && rideOptions.routeStop,
        round_trip_requested: isRide && routeZone !== null && rideOptions.roundTrip,
        // The way back to another address; empty for the way back to the pickup place.
        return_address: returnKm !== null && routeZone !== null ? returnTo.address : null,
        return_lat: returnKm !== null && routeZone !== null && returnMeasured?.point ? returnMeasured.point.lat : null,
        return_lng: returnKm !== null && routeZone !== null && returnMeasured?.point ? returnMeasured.point.lng : null,
        return_distance_km: returnKm !== null && routeZone !== null ? returnKm : null,
      })
      .eq("id", missionId);

    if (updateError) {
      setBusy(false);
      setError(updateError.message);
      return;
    }

    // The consent for the car is for an agent at its wheel.
    if (mobility === "client_vehicle" && clientDrives !== true) {
      const { error: checklistError } = await supabase.from("mission_vehicle_checklists").upsert({
        mission_id: missionId,
        consent_signed_at: vehicleConsent ? new Date().toISOString() : null,
        insurance_confirmed: vehicleInsurance,
        client_signature_at: vehicleSignature ? new Date().toISOString() : null,
      });
      if (checklistError) {
        setBusy(false);
        setError(checklistError.message);
        return;
      }
    }

    const { error: quotedError } = await supabase
      .from("missions")
      .update({ status: "quoted" })
      .eq("id", missionId);

    if (quotedError) {
      setBusy(false);
      setError(quotedError.message);
      return;
    }

    const { data: quoteId, error: rpcError } = await supabase.rpc("create_quote_for_mission", {
      p_mission_id: missionId,
    });

    if (rpcError || !quoteId) {
      setBusy(false);
      setError(
        rpcError?.code === OUTSIDE_SERVICE_AREA_CODE
          ? t("booking.outsideServiceArea")
          : rpcError?.code === THREAT_UNANSWERED_CODE
            ? t("booking.threatUnanswered")
            : (rpcError?.message ?? "quote failed")
      );
      return;
    }

    const [{ data: quote }, { data: mission }] = await Promise.all([
      supabase.from("quotes").select("breakdown, total_estimate, hold_amount, is_night").eq("id", quoteId).single(),
      supabase.from("missions").select("risk_level").eq("id", missionId).single(),
    ]);

    setQuoteLines((quote?.breakdown as unknown as QuoteLine[]) ?? []);
    setQuoteTotal(quote?.total_estimate ?? null);
    setQuoteHold(quote?.hold_amount ?? null);
    setQuoteIsNight(Boolean(quote?.is_night));
    const risk = (mission?.risk_level as "normal" | "high") ?? null;
    setRiskLevel(risk);

    // A known threat: nothing is held, the mission goes to a dispatcher
    // (never confirmed without a person — enforced on the server too).
    // It is the server's answer that decides, not what this screen
    // expected.
    if (risk === "high") {
      const { error: reviewError } = await supabase.from("missions").update({ status: "review" }).eq("id", missionId);
      setBusy(false);
      if (reviewError) {
        setError(reviewError.message);
        return;
      }
      setStep("result");
      return;
    }

    setHoldSaid(saidHold);
    setBusy(false);
    setStep("payment");
  }

  const stepTitle =
    step === "where"
      ? t(SERVICE_TITLE_KEY[serviceKey])
      : step === "mobility"
        ? t(serviceKey === "escort" ? "booking.escortStepTitle" : "booking.hourlyStepTitle")
        : step === "options"
          ? t("booking.optionsStepTitle")
          : step === "review"
          ? t("booking.reviewTitle")
          : t("pay.title");

  // The client gave the booking up from the payment step;
  // the mission is already cancelled on the server (AbandonBooking).
  function leaveAfterAbandon() {
    showNotice(t("booking.abandonedTitle"), t("booking.abandonedBody"));
    router.replace("/");
  }

  // From the first step "back" leaves the booking; from the card there
  // is none (previousBookingStep says why).
  function goBack() {
    const previous = previousBookingStep(serviceKey, step);
    if (previous) {
      setError(null);
      setStep(previous);
      return;
    }
    if (router.canGoBack()) router.back();
    else router.replace("/");
  }

  // "Modifică" on the review: back to the first screen, with the choice
  // in question open.
  function changeFromReview(section: "when" | "people" | null) {
    setError(null);
    setOpenSection(section);
    // When and for whom are said on the second screen, whatever is booked.
    setStep(section === null ? "where" : isRide ? "options" : "mobility");
  }

  // The ride's options as the review says them back: by name, or "none".
  const rideOptionsChosen = [
    rideOptions.roundTrip && routeZone
      ? returnKm !== null
        ? t("booking.optionRoundTripElsewhere", { address: returnTo.address })
        : t("booking.optionRoundTrip")
      : null,
    rideOptions.accompany ? t("booking.optionAccompanyMinutes", { minutes: rideOptions.accompanyMinutes }) : null,
    rideOptions.wait ? t("booking.optionWaitMinutes", { minutes: rideOptions.waitMinutes }) : null,
    rideOptions.routeStop && routeStopFee !== null ? t("booking.optionRouteStop") : null,
  ].filter((name): name is string => name !== null);


  const stepPosition = bookingStepPosition(serviceKey, step);

  // Only a mission sent to a dispatcher ends on this step (see above).
  if (step === "result") {
    const inReview = !reviewDeclined;
    return (
      <View style={s.container}>
        <ScrollView contentContainerStyle={[s.scroll, s.scrollStep, { paddingTop: insets.top + tokens.spacing[5] }]}>
          {reviewDeclined ? (
            <>
              <Text style={s.title}>{t("review.declinedTitle")}</Text>
              <Text style={s.intro}>{t("review.declinedBody")}</Text>
            </>
          ) : (
            // Design `s-review`: high risk is "în verificare" — calm
            // gold, a person confirms, never an error treatment.
            <>
              <View style={local.disc}>
                <Ionicons name="time-outline" size={34} color={tokens.color.base.goldHi} />
              </View>
              <View style={local.center}>
                <StatusPill status="review" label={t("review.pill")} />
              </View>
              <Text style={[s.title, local.centerText]}>{t("review.headline")}</Text>
              <Text style={[s.note, local.centerText]}>{t("review.body", { min: 15 })}</Text>
              <Card>
                <RowLine label={t("pay.title")} value={t("review.nothingCharged")} last />
              </Card>
            </>
          )}
          <View style={s.grow} />
          <Button
            variant="ghost"
            label={inReview ? t("review.backHome") : t("common.close")}
            onPress={() => router.replace("/")}
          />
        </ScrollView>
      </View>
    );
  }


  // When and for whom, as one piece: on the address screen for an Escort
  // and a Dedicated agent, on the "how" screen for a ride (2026-12-22).
  const whenAndWho = (
    <>
            {/* When, and for whom (audit of 2026-12-11: B4, C1, D1).
                Two labels that are right for most bookings as they
                stand, "Acum" and "Doar eu"; tapping one opens, right
                here, what used to be a screen of its own. */}
            <View style={local.summaryRow}>
              <BookingSummaryLabel
                icon="time-outline"
                text={whenLabel}
                accessibilityLabel={t("booking.whenTitle")}
                open={openSection === "when"}
                onPress={() => setOpenSection((section) => (section === "when" ? null : "when"))}
              />
              <BookingSummaryLabel
                icon="person-outline"
                text={peopleLabel}
                accessibilityLabel={t("booking.forWhomShort")}
                open={openSection === "people"}
                needsChoice={waitsForPerson}
                onPress={() => setOpenSection((section) => (section === "people" ? null : "people"))}
              />
            </View>

            {openSection === "when" ? (
              <View style={s.card}>
                <Text style={s.label}>{t("booking.start")}</Text>
                <View style={s.row}>
                  <Chip label={t("booking.now")} selected={whenChoice === "now"} onPress={() => chooseWhen("now")} />
                  <Chip label={t("booking.in30")} selected={whenChoice === "in30"} onPress={() => chooseWhen("in30")} />
                  <Chip
                    label={t("booking.schedule")}
                    selected={whenChoice === "schedule"}
                    onPress={() => chooseWhen("schedule")}
                  />
                </View>
                {whenChoice === "schedule" ? (
                  <ScheduleChoice
                    value={scheduledSlot}
                    onChange={(slot) => {
                      setScheduledSlot(slot);
                      setError(null);
                    }}
                  />
                ) : null}
              </View>
            ) : null}

            {openSection === "people" ? (
              <View style={[s.card, local.sectionCard]}>
                <Text style={s.label}>{t("booking.forWhom")}</Text>
                <View style={s.stack}>
                  <OptionCard
                    title={ownFullName ? t("booking.me", { name: ownFullName }) : t("booking.meNoName")}
                    selected={personChosen && !selectedPersonId}
                    onPress={() => {
                      setSelectedPersonId(null);
                      setPersonChosen(true);
                    }}
                  />
                  {protectedPersons.map((person) => (
                    <OptionCard
                      key={person.id}
                      title={person.full_name}
                      description={
                        PERSON_RELATION_KEY[person.relation] ? t(PERSON_RELATION_KEY[person.relation]) : t("booking.savedPerson")
                      }
                      selected={selectedPersonId === person.id}
                      onPress={() => {
                        setSelectedPersonId(person.id);
                        setPersonChosen(true);
                      }}
                    />
                  ))}
                  {addingPerson ? (
                    <View style={s.card}>
                      <TextInput
                        style={s.input}
                        placeholder={t("booking.personNamePh")}
                        placeholderTextColor={tokens.color.semantic.textTertiary}
                        accessibilityLabel={t("booking.personNamePh")}
                        value={newPersonName}
                        onChangeText={setNewPersonName}
                        maxLength={80}
                        autoFocus
                      />
                      <View style={s.row}>
                        {NEW_PERSON_RELATIONS.map((relation) => (
                          <Chip
                            key={relation}
                            label={t(PERSON_RELATION_KEY[relation])}
                            selected={newPersonRelation === relation}
                            onPress={() => setNewPersonRelation(relation)}
                          />
                        ))}
                      </View>
                      <View style={local.formActions}>
                        <Button
                          variant="ghost"
                          size="sm"
                          label={t("common.cancel")}
                          disabled={savingPerson}
                          onPress={() => {
                            setAddingPerson(false);
                            setNewPersonName("");
                            setError(null);
                          }}
                        />
                        <Button
                          variant="ghost"
                          size="sm"
                          label={t("booking.savePerson")}
                          loading={savingPerson}
                          disabled={newPersonName.trim().length < 2}
                          onPress={saveNewPerson}
                        />
                      </View>
                    </View>
                  ) : (
                    <Pressable accessibilityRole="button" style={local.addRow} onPress={() => setAddingPerson(true)}>
                      <Ionicons name="add" size={18} color={tokens.color.base.goldHi} />
                      <Text style={local.addRowText}>{t("booking.addPerson")}</Text>
                    </Pressable>
                  )}
                  {/* The agent's name and the code reach the one who books.
                      Nothing is sent to the other person for them, so the
                      screen says who has to pass them on. */}
                  {selectedPersonId ? <Text style={s.note}>{t("booking.forOtherNote")}</Text> : null}
                  {/* A child (founder, 2026-12-17: the way to school enters
                      the pilot): who may book, and that an adult hands the
                      child over and an adult receives them. Shown as soon
                      as "Copil" is the relation, saved or being typed. */}
                  {childChosen ? <Text style={s.note}>{t("booking.childRules")}</Text> : null}
                </View>

                <View>
                  <Text style={s.label}>{t("booking.partySize")}</Text>
                  <Counter
                    value={partySize}
                    min={1}
                    max={maxPartySize}
                    onChange={changePartySize}
                    formatValue={(people) =>
                      people === 1 && personChosen && !selectedPersonId
                        ? t("booking.partyJustMe")
                        : t("booking.partyCount", { count: people })
                    }
                    decrementLabel={t("common.decrease")}
                    incrementLabel={t("common.increase")}
                  />
                  <Text style={[s.note, local.centerText]}>
                    {t(isRide ? "booking.partyMaxRide" : "booking.partyMax", { count: maxPartySize })}
                  </Text>
                  {/* The pilot vehicles have no child seat (founder,
                      2026-12-04), and a child under 135 cm may only travel
                      in one. Said here, before the client counts on it. */}
                  {isRide ? <Text style={[s.note, local.centerText]}>{t("booking.childSeatNote")}</Text> : null}
                </View>

                {/* A Protect Ride mission is one agent with the vehicle: how
                    many agents and what they wear are questions for Escort
                    and Hourly only. */}
                {isRide ? null : (
                  <>
                    <View>
                      <Text style={s.label}>{t("booking.agentCountQuestion")}</Text>
                      <Counter
                        value={agentCount}
                        min={1}
                        max={maxAgentCount}
                        onChange={(agents) => {
                          setAgentCountTouched(true);
                          setAgentCount(agents);
                        }}
                        decrementLabel={t("common.decrease")}
                        incrementLabel={t("common.increase")}
                      />
                      <Text style={[s.note, local.centerText]}>
                        {t("booking.recommendation", {
                          people: t("booking.peopleFor", { count: partySize }),
                          agents: t("booking.agentsRecommended", { count: recommendedAgentsFor(partySize) }),
                        })}
                      </Text>
                    </View>

                    {/* F4 recalibrated (2026-08-07, audit-findings.md): founder
                        decision — the entire agent-preference selector is
                        removed from the pilot UI (this supersedes the prior
                        2026-08-03 decision to remove only "female"). The
                        column/enum stay in the data model; every mission is
                        submitted with agent_preference: "any" (see goToQuote).
                        Comes back as a real, client-facing selector with Drum
                        Sigur in Wave 2. */}
                    <View>
                      <Text style={s.label}>{t("booking.dress")}</Text>
                      <View style={s.row}>
                        {(["formal", "casual", "discreet"] as const).map((dress) => (
                          <Chip
                            key={dress}
                            label={
                              dress === "formal"
                                ? t("booking.dressFormal")
                                : dress === "casual"
                                  ? t("booking.dressCasual")
                                  : t("booking.dressCivil")
                            }
                            selected={dressCode === dress}
                            onPress={() => setDressCode(dress)}
                          />
                        ))}
                      </View>
                    </View>
                  </>
                )}
              </View>
            ) : null}

    </>
  );

  return (
    <View style={s.container}>
      <TopBar
        title={stepTitle}
        topInset={insets.top}
        leading={
          step === "payment" ? undefined : (
            <BackButton label={t("common.back")} onPress={goBack}>
              <Ionicons name="chevron-back" size={18} color={tokens.color.semantic.textSecondary} />
            </BackButton>
          )
        }
      />
      <Stepper steps={stepPosition.total} current={stepPosition.current} />
      <ScrollView contentContainerStyle={[s.scroll, s.scrollStep]} keyboardShouldPersistTaps="handled">

        {step === "where" && (
          <>
            {/* "Traseu" belongs to a ride. An Escort or a Dedicated agent
                has one place, and its card or its field says what it is. */}
            {isRide ? <Text style={s.label}>{t("booking.route")}</Text> : null}
            {rebook !== "none" ? (
              <Text style={s.note} accessibilityLiveRegion="polite">
                {t(
                  rebook === "loading"
                    ? "booking.againLoading"
                    : rebook === "done"
                      ? "booking.againDone"
                      : "booking.againPartial"
                )}
              </Text>
            ) : null}
            {/* A ride starts from where the client is going (audit of
                2026-12-11: B1): the pickup below fills in by itself
                when their position is known well enough. Always in this
                order, so that nothing moves under a finger when the
                position arrives a second later. */}
            {isRide ? (
              <AddressField
                dot="dim"
                placeholder={t("booking.destPh")}
                value={destination}
                onChange={setDestination}
                place={destinationPlace}
                onPlaceChange={setDestinationPlace}
                details="note"
              />
            ) : null}
            {/* Saved places, the station and the airport, the latest
                destinations (B7); once a destination is confirmed, the
                offer to save it. */}
            {isRide ? (
              <PlaceShortcuts city={PILOT_CITY} destination={destination} onPick={setDestination} part="shortcuts" />
            ) : null}
            {/* A ride: the pickup is where the phone is, said on one row. The
                field and the map with the pin open only when the client
                wants another place, or when the phone gives no position
                (2026-12-22: the first screen asked too much at once). */}
            {pickupCompact ? (
              <View style={s.card}>
               <View style={local.pickupRow}>
                <View style={local.pickupRowText}>
                  <Text style={s.label}>{t(isRide ? "booking.pickupRowLabel" : "booking.meetRowLabel")}</Text>
                  <Text style={s.cardTitle} numberOfLines={2}>
                    {!isAddressReady(pickup)
                      ? t("booking.pickupRowLocating")
                      : pinInfo?.near
                        ? t("booking.pickupRowNear", { address: pickupAddress })
                        : pickupAddress}
                  </Text>
                  {isAddressReady(pickup) ? (
                    <Text style={s.note}>{t(pinInfo?.near ? "booking.pickupRowOwnNear" : "booking.pickupRowOwn")}</Text>
                  ) : null}
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("booking.pickupRowChangeLabel")}
                  hitSlop={10}
                  onPress={() => setPickupEditing(true)}
                >
                  <Text style={local.pickupChange}>{t("booking.pickupRowChange")}</Text>
                </Pressable>
               </View>
                {/* What no map knows about the place, right with the address
                    (2026-12-22: it sat on the next screen, away from it). */}
                {isAddressReady(pickup) ? (
                  <PlaceDetailsOnRequest
                    mode="place"
                    value={pickupPlace}
                    onChange={editPickupPlace}
                    remembered={pickupRemembered}
                  />
                ) : null}
              </View>
            ) : (
            <AddressField
              dot="gold"
              placeholder={t(isRide ? "booking.pickupPh" : "booking.meetPh")}
              value={pickup}
              onChange={setPickup}
              place={pickupPlace}
              onPlaceChange={editPickupPlace}
              placeRemembered={pickupRemembered}
              onFocus={handlePickupFocus}
              details="place"
              below={
                usePicker ? (
                  <View style={{ marginTop: tokens.spacing[2], gap: tokens.spacing[2] }}>
                    <PickupMap
                      height={280}
                      moveTo={pickerJump}
                      ownPosition={ownPosition}
                      route={pickerShowsRoute ? routeForMap : null}
                      onAdjustPickupPress={adjustPickupOnMap}
                      onMoveStart={() => {
                        pickerTouched.current = true;
                        setPickerMoved(true);
                        setPlaceLookup("none");
                      }}
                      onCenterChange={onPickerCenterChange}
                      onMyLocationPress={onMyLocationPress}
                      onAvailabilityChange={onPickerAvailability}
                      labels={{
                        ...mapLabels(t),
                        myLocation: t("booking.mapMyLocation"),
                        pin: t("booking.mapPin"),
                        adjustPickup: t("booking.mapAdjustPickup"),
                        routeOrigin: t("booking.mapRouteOrigin"),
                        routeDestination: t("booking.mapRouteDestination"),
                      }}
                    />
                    {pickerAvailable && pickerShowsRoute ? (
                      <Text style={s.note}>{t("booking.mapRouteHint")}</Text>
                    ) : pickerAvailable ? (
                      <>
                        {pickupPlaceId && !pickerMoved ? (
                          // The address field may have scrolled off above
                          // the map: what was confirmed is said here too.
                          <Text style={s.note}>
                            {t(
                              pickupFromLocation
                                ? pinInfo?.near
                                  ? placeKey("booking.mapOwnPlaceNearHint")
                                  : placeKey("booking.mapOwnPlaceHint")
                                : pickupPinned && pinInfo?.near
                                  ? "booking.mapConfirmedNearHint"
                                  : "booking.mapConfirmedHint",
                              { address: pickupAddress }
                            )}
                          </Text>
                        ) : (
                          <Text style={s.note}>
                            {t(
                              // The pin was moved: the button below confirms
                              // the place under it. Not moved, and nothing
                              // confirmed: how to say where, by what we know
                              // of the client's position.
                              pickerMoved
                                ? "booking.mapPinHint"
                                : locatingAddress || gpsStatus === "idle"
                                  ? placeKey("booking.mapMoveHint")
                                  : ownPosition
                                    ? placeKey("booking.mapApproxHint")
                                    : placeKey("booking.mapNoLocation")
                            )}
                          </Text>
                        )}
                        {placeLookup !== "none" ? (
                          <Text style={s.error}>
                            {t(placeLookup === "noAddress" ? "booking.mapNoAddress" : "booking.mapLookupError")}
                          </Text>
                        ) : null}
                        {/* One way to confirm at a time (audit of
                            2026-12-11: B2): the button belongs to a pin
                            that was moved. A place typed and picked from
                            the list, or the client's own position, is
                            confirmed already. */}
                        {pickerMoved ? (
                          <Button
                            variant={pickupPlaceId ? "ghost" : "primary"}
                            label={t(
                              confirmingPlace
                                ? "booking.mapConfirming"
                                : pickupPlaceId
                                  ? "booking.mapConfirmNew"
                                  : placeKey("booking.mapConfirm")
                            )}
                            loading={confirmingPlace}
                            disabled={!pickerCenter || confirmingPlace}
                            onPress={confirmPlaceOnMap}
                          />
                        ) : null}
                        {/* The pin was brought back but not moved: the
                            way to the destination is one tap away. */}
                        {adjustingPickup && routeForMap && pickupPlaceId && !pickerMoved ? (
                          <Button
                            variant="ghost"
                            label={t("booking.mapShowRoute")}
                            onPress={() => setAdjustingPickup(false)}
                          />
                        ) : null}
                      </>
                    ) : null}
                  </View>
                ) : null
              }
              hint={
                locatingAddress ? (
                  <Text style={s.note}>{t("booking.locatingAddress")}</Text>
                ) : locationHintKey === "booking.locating" ? (
                  <Text style={s.note}>{t(locationHintKey)}</Text>
                ) : locationHintKey ? (
                  <>
                    <Pressable
                      onPress={onLocationHintPress}
                      accessibilityRole="button"
                      accessibilityState={locationRefusedByBrowser ? { expanded: locationHelpOpen } : undefined}
                    >
                      <Text style={[s.note, { textDecorationLine: "underline" }]}>{t(locationHintKey)}</Text>
                    </Pressable>
                    {locationRefusedByBrowser && locationHelpOpen ? (
                      <View style={[s.card, { gap: 8 }]}>
                        <Text style={s.cardTitle}>{t("booking.locationHelpTitle")}</Text>
                        <Text style={s.cardDesc}>{t("booking.locationHelpStep1")}</Text>
                        <Text style={s.cardDesc}>{t("booking.locationHelpStep2")}</Text>
                        <Text style={s.note}>{t("booking.locationHelpAfter")}</Text>
                        <Pressable style={s.ghostButton} onPress={retryAfterHelp} accessibilityRole="button">
                          <Text style={s.ghostButtonText}>{t("booking.locationHelpRetry")}</Text>
                        </Pressable>
                      </View>
                    ) : null}
                  </>
                ) : null
              }
            />
            )}
            {isRide ? (
              <>
                {distanceLoading ? (
                  <Text style={s.note}>{t("booking.distanceCalculating")}</Text>
                ) : distanceKm ? (
                  // Priced by zone: the client is told the zone, which is
                  // what sets the price. The kilometres only pick it. With
                  // the price itself next to "Continuă", the zone is said
                  // there.
                  rideBasePreview ? null : routeZone ? (
                    <Text style={s.note}>
                      {t("booking.zoneComputed", {
                        zone: t(routeZone.key === "metro" ? "quote.zoneMetro" : "quote.zoneCity", { city: PILOT_CITY }),
                      })}
                    </Text>
                  ) : outsideServiceArea ? null : (
                    <Text style={s.note}>{t("booking.distanceComputed", { km: distanceKm })}</Text>
                  )
                ) : distanceError ? (
                  <Text style={s.note}>{t("booking.distanceUnavailable")}</Text>
                ) : null}
                {/* The way there, on a map of its own only where the
                    pickup map is not on screen (the installed app, a
                    browser without the real map): there it is the only
                    map. In a browser the pickup map shows it. */}
                {!(usePicker && pickerAvailable === true && !pickupCompact) &&
                routePreview?.origin &&
                routePreview.destination ? (
                  <Map
                    height={180}
                    labels={mapLabels(t)}
                    markers={[
                      { id: "origin", kind: "origin", lat: routePreview.origin.lat, lng: routePreview.origin.lng },
                      {
                        id: "destination",
                        kind: "destination",
                        lat: routePreview.destination.lat,
                        lng: routePreview.destination.lng,
                      },
                    ]}
                    encodedPolyline={routePreview.polyline}
                  />
                ) : null}
              </>
            ) : (
              <View>
                <Text style={s.label}>
                  {t(serviceKey === "escort" ? "booking.durationEscort" : "booking.durationHourly", { hours: hourlyMinHours })}
                </Text>
                {serviceKey === "escort" ? (
                  <View style={s.row}>
                    {escortChoices.map((hours) => (
                      <Chip
                        key={hours}
                        label={t("quote.minuteCount", { count: hours * 60 })}
                        selected={durationHours === hours}
                        onPress={() => setDurationHours(hours)}
                      />
                    ))}
                    {/* The link to the next step up: past the longest
                        Escort it is a Dedicated agent, cheaper by the hour. */}
                    <Chip
                      label={t("booking.durationLonger")}
                      selected={false}
                      onPress={() => router.replace("/booking/hourly")}
                    />
                  </View>
                ) : (
                  <Counter
                    value={durationHours}
                    min={serviceKey === "hourly" ? hourlyMinHours : MIN_DURATION[serviceKey]}
                    max={MAX_DURATION[serviceKey]}
                    onChange={(hours) => {
                      durationUnchosen.current = false;
                      setDurationHours(hours);
                    }}
                    formatValue={(hours) => `${hours} h`}
                    decrementLabel={t("common.decrease")}
                    incrementLabel={t("common.increase")}
                  />
                )}
                <Text style={s.note}>
                  {t(serviceKey === "escort" ? "booking.durationNoteEscort" : "booking.durationNoteHourly", {
                    hours: hourlyMinHours,
                  })}
                </Text>
              </View>
            )}
            <Text style={s.note}>{t("booking.zoneNote")}</Text>

            {/* This screen asks where (and, by time, how long); when and
                for whom are on the next one, for every service. */}
            {outsideServiceArea ? (
              <Text style={s.error}>{t("booking.outsideServiceArea")}</Text>
            ) : !canContinueWhere ? (
              <Text style={s.note}>{t("booking.confirmAddressesHint")}</Text>
            ) : null}
            {error ? <Text style={s.error}>{error}</Text> : null}
            <View style={s.grow} />
            <BookingFooter
              label={t("common.continue")}
              disabled={!canContinueWhere}
              price={isRide ? (rideBasePreview ? priceText(rideBasePreview.total) : null) : (footerPrice?.price ?? null)}
              priceCaption={isRide ? ridePriceCaption : (footerPrice?.priceCaption ?? null)}
              priceLabel={
                isRide
                  ? rideBasePreview
                    ? t("booking.priceSoFar", { price: priceText(rideBasePreview.total), caption: ridePriceCaption ?? "" })
                    : undefined
                  : footerPrice?.priceLabel
              }
              onPress={() => {
                if (!canContinueWhere) return;
                setError(null);
                setStep(nextBookingStep(serviceKey, "where") ?? "review");
              }}
            />
          </>
        )}

        {step === "options" && isRide && (
          <>
            {/* Where from and where to, said back once, with the way to change them. */}
            <Card>
              <BookingReviewRow
                label={t("booking.reviewFrom")}
                value={pickupAddress}
                note={pickupDetails || null}
                changeLabel={t("booking.reviewChange")}
                onChange={() => {
                  setError(null);
                  setPickupEditing(true);
                  setStep("where");
                }}
              />
              <BookingReviewRow
                label={t("booking.reviewTo")}
                value={destinationAddress}
                note={destinationDetails || null}
                changeLabel={t("booking.reviewChange")}
                onChange={() => changeFromReview(null)}
                last
              />
            </Card>

            <Text style={s.label}>{t("booking.optionsHeading")}</Text>
            <RideOptions
              value={rideOptions}
              onChange={setRideOptions}
              rates={{
                // The way back costs the following leg of the zone of
                // its own length: back to another address that zone
                // may differ from the one of the way out.
                roundTripFee: routeZone
                  ? ((returnZone ?? routeZone).nextLegPrice ?? (returnZone ?? routeZone).priceDay)
                  : null,
                // No amount while the other address is not measured:
                // the one of the way out could be the wrong one.
                roundTripFeePending: returnAsked && returnZone === null,
                waitFreeMinutes,
                waitPerMinuteRate,
                accompanyFee,
                accompanyIncludedMinutes,
                accompanyHourlyThresholdMinutes,
                routeStopFee,
                routeStopMaxMinutes,
                waitMaxMinutes,
                accompanyMaxMinutes,
              }}
              roundTripDetails={
                <View
                  style={local.returnChoice}
                  accessibilityRole="radiogroup"
                  accessibilityLabel={t("booking.returnWhere")}
                >
                  <Text style={s.label}>{t("booking.returnWhere")}</Text>
                  <Pressable
                    style={s.row}
                    accessibilityRole="radio"
                    accessibilityLabel={t("booking.returnSame")}
                    accessibilityState={{ checked: !returnElsewhere }}
                    aria-checked={!returnElsewhere}
                    onPress={() => setReturnElsewhere(false)}
                  >
                    <Ionicons
                      name={!returnElsewhere ? "radio-button-on" : "radio-button-off"}
                      size={18}
                      color={tokens.color.base.goldHi}
                    />
                    <Text style={s.chipText}>{t("booking.returnSame")}</Text>
                  </Pressable>
                  <Pressable
                    style={s.row}
                    accessibilityRole="radio"
                    accessibilityLabel={t("booking.returnOther")}
                    accessibilityState={{ checked: returnElsewhere }}
                    aria-checked={returnElsewhere}
                    onPress={() => setReturnElsewhere(true)}
                  >
                    <Ionicons
                      name={returnElsewhere ? "radio-button-on" : "radio-button-off"}
                      size={18}
                      color={tokens.color.base.goldHi}
                    />
                    <Text style={s.chipText}>{t("booking.returnOther")}</Text>
                  </Pressable>
                  {returnElsewhere ? (
                    <>
                      <AddressField
                        dot="gold"
                        placeholder={t("booking.returnPh")}
                        value={returnTo}
                        onChange={setReturnTo}
                        place={EMPTY_PLACE_DETAILS}
                        onPlaceChange={() => undefined}
                        details="none"
                      />
                      {returnOutside ? (
                        <Text style={s.error}>{t("booking.returnOutside")}</Text>
                      ) : returnFailed ? (
                        <Text style={s.error}>{t("booking.returnFailed")}</Text>
                      ) : returnPlaceId !== null && returnMeasured === null ? (
                        <Text style={s.note}>{t("booking.returnMeasuring")}</Text>
                      ) : returnKm !== null ? (
                        <Text style={s.note}>{t("booking.returnMeasured")}</Text>
                      ) : null}
                    </>
                  ) : null}
                </View>
              }
            />

            {whenAndWho}

            <PlaceShortcuts city={PILOT_CITY} destination={destination} onPick={setDestination} part="save" />

            {error ? <Text style={s.error}>{error}</Text> : null}
            <View style={s.grow} />
            {waitsForPerson ? <Text style={[s.note, local.centerText]}>{t("booking.forWhomUnanswered")}</Text> : null}
            {/* The way back to another address needs that address,
                measured and inside the area, before anything is priced. */}
            {!returnReady && !returnOutside && !returnFailed ? (
              <Text style={[s.note, local.centerText]}>{t("booking.returnNeeded")}</Text>
            ) : null}
            <BookingFooter
              label={t("common.continue")}
              disabled={waitsForPerson || !returnReady}
              price={fullPreview && returnReady ? priceText(fullPreview.total) : null}
              priceCaption={ridePriceCaption}
              priceLabel={
                fullPreview
                  ? t("booking.priceSoFar", { price: priceText(fullPreview.total), caption: ridePriceCaption ?? "" })
                  : undefined
              }
              onPress={() => {
                if (waitsForPerson || !returnReady) return;
                // A time picked a while ago may have slipped too close:
                // say so and open the choice again.
                const { error: scheduleError } = resolveScheduledAt();
                if (scheduleError) {
                  setError(scheduleError);
                  setOpenSection("when");
                  return;
                }
                setError(null);
                setStep("review");
              }}
            />
          </>
        )}

        {step === "mobility" && serviceKey !== "protect_ride" && (
          <>
            {/* The second screen of an Escort or a Dedicated agent, in the
                form of a ride's (2026-12-22): how you travel, each way with
                what it adds to the price; when; for whom; the price next
                to the button. */}
            <Text style={s.label}>{t("booking.mobilityHeading")}</Text>
            <OptionCard
              title={t("booking.vehProtego")}
              description={t("booking.vehProtegoDesc")}
              price={
                vehicleExtra !== null && vehicleExtra > 0.005
                  ? t("booking.vehExtra", { fee: formatMoneyShort(vehicleExtra) })
                  : undefined
              }
              selected={mobility === "protego_vehicle"}
              onPress={() => setMobility("protego_vehicle")}
            />

            {overOneVehicle ? (
              <Text style={s.error}>
                {t("booking.vehicleSeats", {
                  seats: PROTEGO_VEHICLE_SEATS,
                  total: vehicleOccupants(partySize, agentCount),
                })}
              </Text>
            ) : null}

            {mobility === "protego_vehicle" && <Text style={s.note}>{t("booking.childSeatNote")}</Text>}

            <OptionCard
              title={t("booking.vehClient")}
              description={t("booking.vehClientDesc")}
              selected={mobility === "client_vehicle"}
              onPress={() => setMobility("client_vehicle")}
            />
            {/* What a choice asks for opens right under that choice
                (founder, 2026-12-23): these sat below "Pe jos". */}
            {mobility === "client_vehicle" && (
              <View style={s.card} accessibilityRole="radiogroup" accessibilityLabel={t("booking.whoDrives")}>
                <Text style={s.cardTitle}>{t("booking.whoDrives")}</Text>
                <Pressable
                  style={s.row}
                  accessibilityRole="radio"
                  accessibilityLabel={t("booking.agentDrives")}
                  accessibilityState={{ checked: clientDrives === false }}
                  aria-checked={clientDrives === false}
                  onPress={() => setClientDrives(false)}
                >
                  <Ionicons
                    name={clientDrives === false ? "radio-button-on" : "radio-button-off"}
                    size={18}
                    color={tokens.color.base.goldHi}
                  />
                  <Text style={s.chipText}>{t("booking.agentDrives")}</Text>
                </Pressable>
                <Pressable
                  style={s.row}
                  accessibilityRole="radio"
                  accessibilityLabel={t("booking.clientDrives")}
                  accessibilityState={{ checked: clientDrives === true }}
                  aria-checked={clientDrives === true}
                  onPress={() => setClientDrives(true)}
                >
                  <Ionicons
                    name={clientDrives === true ? "radio-button-on" : "radio-button-off"}
                    size={18}
                    color={tokens.color.base.goldHi}
                  />
                  <Text style={s.chipText}>{t("booking.clientDrives")}</Text>
                </Pressable>
                {clientDrives === true ? <Text style={s.cardDesc}>{t("booking.clientDrivesDesc")}</Text> : null}
              </View>
            )}

            {mobility === "client_vehicle" && clientDrives === false && (
              <View style={s.card}>
                <Text style={s.cardTitle}>{t("booking.clientVehTitle")}</Text>
                <Text style={s.cardDesc}>{t("booking.clientVehRules")}</Text>
                <Pressable style={s.row} onPress={() => setVehicleConsent((v) => !v)}>
                  <Ionicons
                    name={vehicleConsent ? "checkbox" : "square-outline"}
                    size={18}
                    color={tokens.color.base.goldHi}
                  />
                  <Text style={s.chipText}>{t("booking.vehConsent")}</Text>
                </Pressable>
                <Pressable style={s.row} onPress={() => setVehicleInsurance((v) => !v)}>
                  <Ionicons
                    name={vehicleInsurance ? "checkbox" : "square-outline"}
                    size={18}
                    color={tokens.color.base.goldHi}
                  />
                  <Text style={s.chipText}>{t("booking.vehInsurance")}</Text>
                </Pressable>
                <Pressable style={s.row} onPress={() => setVehicleSignature((v) => !v)}>
                  <Ionicons
                    name={vehicleSignature ? "checkbox" : "square-outline"}
                    size={18}
                    color={tokens.color.base.goldHi}
                  />
                  <Text style={s.chipText}>{t("booking.vehSignature")}</Text>
                </Pressable>
              </View>
            )}

            <OptionCard
              title={t("booking.onFoot")}
              description={t("booking.onFootDesc")}
              selected={mobility === "on_foot"}
              onPress={() => setMobility("on_foot")}
            />

            {whenAndWho}

            {error ? <Text style={s.error}>{error}</Text> : null}
            {mobility === null ? (
              <Text style={s.note}>{t("booking.chooseMobilityHint")}</Text>
            ) : mobility === "client_vehicle" && clientDrives === null ? (
              <Text style={s.note}>{t("booking.chooseDriverHint")}</Text>
            ) : mobility === "client_vehicle" && !canContinueMobility ? (
              <Text style={s.note}>{t("booking.confirmVehicleHint")}</Text>
            ) : null}
            <View style={s.grow} />
            {/* Opened as "for someone else": no going on until the
                client has said for whom. */}
            {waitsForPerson ? <Text style={[s.note, local.centerText]}>{t("booking.forWhomUnanswered")}</Text> : null}
            <BookingFooter
              label={t("common.continue")}
              disabled={!canContinueMobility || waitsForPerson}
              price={footerPrice?.price ?? null}
              priceCaption={footerPrice?.priceCaption ?? null}
              priceLabel={footerPrice?.priceLabel}
              onPress={() => {
                if (!canContinueMobility || waitsForPerson) return;
                // A time picked a while ago may have slipped too close:
                // say so and open the choice again.
                const { error: scheduleError } = resolveScheduledAt();
                if (scheduleError) {
                  setError(scheduleError);
                  setOpenSection("when");
                  return;
                }
                setError(null);
                setStep("review");
              }}
            />
          </>
        )}

        {step === "review" && (
          <>
            {/* What was chosen on the way here, said back, each with a
                way to go and change it (audit of 2026-12-11: G1). */}
            <Card>
              {isRide ? (
                <>
                  {/* A ride said everything on the two screens before:
                      here it is read back on two rows, not asked again. */}
                  <BookingReviewRow
                    label={t("booking.reviewRoute")}
                    value={`${pickupAddress} → ${destinationAddress}`}
                    changeLabel={t("booking.reviewChange")}
                    onChange={() => changeFromReview(null)}
                  />
                  <BookingReviewRow
                    label={t("booking.reviewChoices")}
                    value={[whenLabel, peopleLabel, ...rideOptionsChosen].join(" · ")}
                    changeLabel={t("booking.reviewChange")}
                    onChange={() => {
                      setError(null);
                      setOpenSection(null);
                      setStep("options");
                    }}
                    last
                  />
                </>
              ) : (
                <>
                  <BookingReviewRow
                    label={t("booking.reviewPlace")}
                    value={pickupAddress}
                    note={pickupDetails || null}
                    changeLabel={t("booking.reviewChange")}
                    onChange={() => changeFromReview(null)}
                  />
                  <BookingReviewRow
                    label={t("booking.reviewDuration")}
                    value={
                      serviceKey === "escort"
                        ? t("quote.minuteCount", { count: durationHours * 60 })
                        : `${durationHours} h`
                    }
                    changeLabel={t("booking.reviewChange")}
                    onChange={() => changeFromReview(null)}
                  />
                  {/* How, when and for whom were said on one screen: they
                      are read back on one row, with one way back to it. */}
                  <BookingReviewRow
                    label={t("booking.reviewChoices")}
                    value={[
                      t(
                        mobility === "protego_vehicle"
                          ? "booking.vehProtego"
                          : mobility === "client_vehicle"
                            ? clientDrives === true
                              ? "booking.reviewClientDrives"
                              : "booking.reviewAgentDrives"
                            : "booking.onFoot"
                      ),
                      whenLabel,
                      peopleLabel,
                    ].join(" · ")}
                    changeLabel={t("booking.reviewChange")}
                    onChange={() => {
                      setError(null);
                      setOpenSection(null);
                      setStep("mobility");
                    }}
                    last
                  />
                </>
              )}
            </Card>

            <View>
              <Text style={s.label}>{t("booking.threatQ")}</Text>
              <View style={s.row}>
                <Chip label={t("booking.no")} selected={hasKnownThreat === false} onPress={() => setHasKnownThreat(false)} />
                <Chip label={t("booking.yes")} selected={hasKnownThreat === true} onPress={() => setHasKnownThreat(true)} />
              </View>
              <Text style={[s.note, local.underQuestion]}>{t("booking.threatHint")}</Text>
            </View>

            {isRide && !contextOpen ? (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: false }}
                aria-expanded={false}
                onPress={() => setContextOpen(true)}
                hitSlop={6}
              >
                <Text style={local.knownContextChange}>{t("booking.contextAdd")}</Text>
              </Pressable>
            ) : null}
            {isRide && !contextOpen ? null : (
            <>
            <View>
              <Text style={s.label}>{t("booking.kindQ")}</Text>
              {showContextKindQuestion ? (
                <View style={s.row}>
                  {(["usual", "stranger", "atm", "club"] as const).map((kind) => (
                    <Chip key={kind} label={t(CONTEXT_KIND_LABEL[kind])} selected={contextKind === kind} onPress={() => setContextKind(kind)} />
                  ))}
                </View>
              ) : (
                <View style={local.knownContext}>
                  <Text style={local.knownContextText}>{t(CONTEXT_KIND_LABEL[contextKind])}</Text>
                  <Pressable onPress={() => setChangingContextKind(true)} accessibilityRole="button" hitSlop={8}>
                    <Text style={local.knownContextChange}>{t("booking.kindChange")}</Text>
                  </Pressable>
                </View>
              )}
            </View>
            <TextInput
              style={s.input}
              placeholder={t("booking.detailsPh")}
              placeholderTextColor={tokens.color.semantic.textTertiary}
              accessibilityLabel={t("booking.detailsPh")}
              value={contextDetails}
              onChangeText={setContextDetails}
            />
            </>
            )}

            {/* The price, with every line of it, before the one button.
                Worked out here from the same settings the server uses;
                what is held is always the server's own figure, shown
                again on the card screen if it is any different. */}
            {fullPreview ? (
              <>
                <QuoteBox
                  eyebrow={`${t(SERVICE_TITLE_KEY[serviceKey])} · ${PILOT_CITY}`}
                  total={fullPreview.total}
                  currency="RON"
                  // Protect Ride is sold at a fixed price per zone: what is
                  // charged at the end is this total. The services sold by
                  // time are charged for the time used, so theirs is an
                  // estimate.
                  note={t(isRide ? "quote.fixedNote" : "quote.estimateNote")}
                  lines={fullPreview.quote.lines}
                  formatLineLabel={(label, line) =>
                    formatQuoteLineLabel(label, t, {
                      distanceKm,
                      agentCount,
                      hours: durationHours,
                      city: PILOT_CITY,
                      line,
                      isNight: fullPreview.isNight,
                    })
                  }
                  includedLabel={t("quote.included")}
                />
                {fullPreview.isNight ? (
                  <View style={local.nightRow}>
                    <Ionicons name="moon-outline" size={15} color={tokens.color.base.goldHi} />
                    <Text style={[s.note, local.nightText]}>{t("quote.nightNote")}</Text>
                  </View>
                ) : null}
                {isRide ? null : (
                  <Text style={s.note}>
                    {extensionCoef > 1
                      ? t("quote.extendPolicySurcharge", {
                          pct: String(Math.round((extensionCoef - 1) * 10000) / 100).replace(".", ","),
                        })
                      : t("quote.extendPolicy")}
                  </Text>
                )}
                {previewReserve > 0 ? (
                  <Text style={s.note}>
                    {t("quote.reserveNote", {
                      minutes: t("quote.minuteCount", { count: Math.round(holdExtraHours * 60) }),
                      amount: formatMoney(previewReserve),
                    })}
                  </Text>
                ) : null}
              </>
            ) : null}

            {/* The cancellation rule (closed decision 22) on one row,
                with its figures; the whole rule opens from it. */}
            {cancelTerms ? (
              <View>
                <Pressable
                  accessibilityRole="button"
                  // Both spellings: the web build reads only the aria-* one.
                  accessibilityState={{ expanded: cancelTermsOpen }}
                  aria-expanded={cancelTermsOpen}
                  onPress={() => setCancelTermsOpen((open) => !open)}
                  style={local.cancelRow}
                >
                  <Text style={[s.note, local.cancelText]}>
                    {t(whenChoice === "now" ? "booking.cancelShortNow" : "booking.cancelShortScheduled", {
                      min: cancelTerms.freeMinutes,
                      pct: Math.round(cancelTerms.feePct * 100),
                      minimum: formatMoneyShort(cancelTerms.feeMinimum),
                    })}
                  </Text>
                  <Ionicons
                    name={cancelTermsOpen ? "chevron-up" : "chevron-down"}
                    size={14}
                    color={tokens.color.semantic.textTertiary}
                  />
                </Pressable>
                {cancelTermsOpen ? (
                  <Text style={s.note}>
                    {t(whenChoice === "now" ? "quote.cancelTermsNow" : "quote.cancelTermsScheduled", {
                      min: cancelTerms.freeMinutes,
                      pct: Math.round(cancelTerms.feePct * 100),
                      minimum: formatMoney(cancelTerms.feeMinimum),
                    })}
                  </Text>
                ) : null}
              </View>
            ) : null}

            {error ? <Text style={s.error}>{error}</Text> : null}

            {/* The identity check, once, before the first mission. */}
            {identity.state === "none" || identity.state === "rejected" ? (
              <View style={local.identityGate}>
                <Banner
                  tone="warn"
                  title={t(identity.state === "rejected" ? "booking.identityRejectedTitle" : "booking.identityNeededTitle")}
                >
                  {identity.state === "rejected"
                    ? identity.note
                      ? t("idv.rejectedBodyReason", { reason: identity.note })
                      : t("idv.rejectedBody")
                    : t("booking.identityNeededBody")}
                </Banner>
                <Button
                  label={t(identity.state === "rejected" ? "booking.identityRejectedCta" : "booking.identityNeededCta")}
                  variant="ghost"
                  onPress={() => router.push("/verify-identity")}
                />
              </View>
            ) : null}
            {identity.state === "pending" ? (
              <Banner tone="review" title={t("booking.identityPendingTitle")}>
                {t(expectsReview ? "booking.identityPendingThreatBody" : "booking.identityPendingBody")}
              </Banner>
            ) : null}

            <View style={s.grow} />
            {isThreatAnswered(hasKnownThreat) ? null : (
              <Text style={[s.note, local.centerText]}>{t("booking.threatUnanswered")}</Text>
            )}
            {/* One button, and it says what it does (G2): with a known
                threat nothing is held and a dispatcher calls first. */}
            <BookingFooter
              label={
                expectsReview
                  ? t("booking.reviewSendCta")
                  : fullPreview
                    ? t("pay.holdCta", { amount: formatMoneyShort(fullPreview.hold) })
                    : t("booking.reviewNoPriceCta")
              }
              busy={busy}
              disabled={
                !isThreatAnswered(hasKnownThreat) ||
                identity.state === null ||
                !mayCompleteBooking(identity.state, expectsReview)
              }
              onPress={() => goToQuote(expectsReview || !fullPreview ? null : fullPreview.hold)}
            />
            <Text style={[s.note, local.centerText]}>
              {t(
                expectsReview
                  ? "booking.reviewSendNote"
                  : fullPreview
                    ? "booking.reviewHoldNote"
                    : "booking.reviewNoPriceNote"
              )}
            </Text>
          </>
        )}

        {step === "payment" && missionId && (
          <>
            {/* The review said one amount and the server holds another,
                or the review had no price to say: the server's offer is
                shown in full before anything is held, and the card form
                waits for a tap. */}
            {priceChanged ? (
              <Banner tone="info">
                {t("pay.priceChanged", { amount: formatMoney(serverHold ?? 0) })}
              </Banner>
            ) : null}
            {priceChanged || holdSaid === null ? (
              <QuoteBox
                eyebrow={`${t(SERVICE_TITLE_KEY[serviceKey])} · ${PILOT_CITY}`}
                total={quoteTotal ?? 0}
                currency="RON"
                note={t(isRide ? "quote.fixedNote" : "quote.estimateNote")}
                lines={quoteLines}
                formatLineLabel={(label, line) =>
                  formatQuoteLineLabel(label, t, {
                    distanceKm,
                    agentCount,
                    hours: durationHours,
                    city: PILOT_CITY,
                    line,
                    isNight: quoteIsNight,
                  })
                }
                includedLabel={t("quote.included")}
              />
            ) : null}
            <PaymentStep
              missionId={missionId}
              amount={serverHold}
              reserveAmount={reserveAmount}
              reserveMinutes={Math.round(holdExtraHours * 60)}
              autoStart={holdSaid !== null && !priceChanged}
              onPhaseChange={setPaymentPhase}
              // The card is held and the mission confirmed: from here
              // on it is followed on its own screen. "replace", so that
              // "back" does not return to a finished payment.
              onSuccess={() => router.replace(`/mission/${missionId}`)}
            />
            {/* Offered only while no payment is in flight and nothing can
                be held on the card (see PaymentPhase). */}
            {paymentPhase === "idle" ? <AbandonBooking missionId={missionId} onAbandoned={leaveAfterAbandon} /> : null}
          </>
        )}
      </ScrollView>
    </View>
  );
}

/** The four kinds of trip, as the client reads them. */
const CONTEXT_KIND_LABEL: Record<ContextKind, string> = {
  usual: "booking.kindUsual",
  stranger: "booking.kindStranger",
  atm: "booking.kindAtm",
  club: "booking.kindClub",
};

const local = StyleSheet.create({
  // The identity notice and the button that leads to the photos.
  identityGate: { gap: tokens.spacing[2] },
  returnChoice: { marginTop: tokens.spacing[2], gap: tokens.spacing[1] },
  // The pickup of a ride, on one row with "Schimbă".
  pickupRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.spacing[3],
  },
  pickupRowText: {
    flex: 1,
    gap: 2,
  },
  pickupChange: {
    ...ui(700),
    fontSize: tokens.typography.size.small,
    color: tokens.color.base.goldHi,
  },
  // The two labels under the addresses: when, and for whom.
  summaryRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: tokens.spacing[2],
  },
  // The choices a label opens, in a card of their own.
  sectionCard: {
    gap: tokens.spacing[4],
  },
  // The kind of trip a situation already said, with a way to change it.
  knownContext: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: tokens.spacing[3],
  },
  knownContextText: {
    ...ui(600),
    flex: 1,
    color: tokens.color.semantic.textPrimary,
    fontSize: tokens.typography.size.body,
  },
  knownContextChange: {
    ...ui(700),
    color: tokens.color.base.goldHi,
    fontSize: tokens.typography.size.caption,
  },
  // A note that belongs to the chips right above it.
  underQuestion: {
    marginTop: tokens.spacing[2],
  },
  // The cancellation rule in one row that opens.
  cancelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.spacing[2],
    minHeight: 36,
  },
  cancelText: {
    flex: 1,
  },
  // The night tariff, said in words under the offer.
  nightRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.spacing[2],
  },
  nightText: {
    flex: 1,
    color: tokens.color.base.goldHi,
  },
  // Design `.big-ok`: the gold-tinted disc above a result headline.
  disc: {
    width: 78,
    height: 78,
    borderRadius: 39,
    alignSelf: "center",
    alignItems: "center",
    justifyContent: "center",
    marginTop: tokens.spacing[6],
    backgroundColor: tokens.color.semantic.accentSoft,
    borderWidth: tokens.border.width,
    borderColor: tokens.color.base.lineGold,
  },
  // StatusPill hugs the left by design (alignSelf); a row centres it.
  center: {
    flexDirection: "row",
    justifyContent: "center",
  },
  centerText: {
    textAlign: "center",
  },
  // "Persoană nouă": a quiet row under the saved people, not a button
  // competing with the step's gold one.
  addRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.spacing[2],
    paddingVertical: tokens.spacing[3],
    paddingHorizontal: tokens.spacing[4],
    borderWidth: tokens.border.width,
    borderColor: tokens.color.semantic.border,
    borderStyle: "dashed",
    borderRadius: tokens.radius.md,
  },
  addRowText: {
    ...ui(600),
    fontSize: tokens.typography.size.body,
    color: tokens.color.semantic.textSecondary,
  },
  formActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: tokens.spacing[2],
  },
});
