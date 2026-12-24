import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { formatMoneyShort } from "@protego/domain";
import { Counter, tokens, ui } from "@protego/ui";
import { bookingStyles as s } from "./booking-styles";

/** What a Protect Ride booking can add to the ride itself. */
export interface RideOptionsValue {
  /** The way back with the same agent. */
  roundTrip: boolean;
  /** The agent waits at the destination. */
  wait: boolean;
  waitMinutes: number;
  /** The agent comes in with the client. */
  accompany: boolean;
  accompanyMinutes: number;
  /** One short stop on the way. */
  routeStop: boolean;
}

export const NO_RIDE_OPTIONS: RideOptionsValue = {
  roundTrip: false,
  wait: false,
  waitMinutes: 10,
  accompany: false,
  accompanyMinutes: 15,
  routeStop: false,
};

/**
 * What each option costs, read from pricing_config by the booking and
 * only shown here. Null on a fee means the option is not offered (the
 * way back needs a known zone, the stop needs a configured price).
 */
export interface RideOptionRates {
  roundTripFee: number | null;
  /** The way back ends at an address not measured yet: no amount can be said for it. */
  roundTripFeePending?: boolean;
  waitFreeMinutes: number;
  waitPerMinuteRate: number | null;
  accompanyFee: number | null;
  accompanyIncludedMinutes: number;
  accompanyHourlyThresholdMinutes: number;
  routeStopFee: number | null;
  routeStopMaxMinutes: number | null;
  /**
   * The longest wait and the longest stay inside that can be booked as
   * an option (pricing_config; null = no ceiling). Past it the client
   * needs an Escort, whose price is by the hour (price audit P13).
   */
  waitMaxMinutes: number | null;
  accompanyMaxMinutes: number | null;
}

/** With no ceiling set the counters still stop somewhere. */
const NO_CEILING_MINUTES = 600;

interface RideOptionsProps {
  value: RideOptionsValue;
  onChange: (next: RideOptionsValue) => void;
  rates: RideOptionRates;
  /** What the booking asks under the way back once it is chosen: where it ends. */
  roundTripDetails?: React.ReactNode;
}

/**
 * The paid options of a Protect Ride, in plain sight: one row each, with
 * what it costs and a switch (2026-12-22). They used to sit behind one
 * folded row on the last screen, with no price until it was opened; the
 * founder, walking through the booking as a client: "the options are too
 * hidden". They are what someone chooses us for instead of a taxi.
 */
export function RideOptions({ value, onChange, rates, roundTripDetails }: RideOptionsProps) {
  const { t } = useTranslation();
  const offersRoundTrip = rates.roundTripFee !== null;
  const offersRouteStop = rates.routeStopFee !== null;

  // An option that stopped being offered (the route changed and has no
  // zone yet) does not count as chosen.
  const roundTrip = offersRoundTrip && value.roundTrip;
  const routeStop = offersRouteStop && value.routeStop;
  const waitMax = rates.waitMaxMinutes ?? NO_CEILING_MINUTES;
  const accompanyMax = rates.accompanyMaxMinutes ?? NO_CEILING_MINUTES;

  return (
    <View style={styles.options}>
      {offersRoundTrip ? (
        <Option
          title={t("booking.roundTripTitle")}
          description={t("booking.roundTripDesc")}
          price={
            rates.roundTripFeePending
              ? t("booking.roundTripRatePending")
              : t("booking.roundTripRateNote", { fee: formatMoneyShort(rates.roundTripFee ?? 0) })
          }
          selected={roundTrip}
          onPress={() => onChange({ ...value, roundTrip: !roundTrip })}
        >
          {roundTrip ? roundTripDetails : null}
        </Option>
      ) : null}

      <Option
        title={t("booking.accompanyTitle")}
        description={t("booking.accompanyDesc")}
        price={
          rates.accompanyFee !== null
            ? t("booking.accompanyRateNote", {
                fee: rates.accompanyFee,
                included: rates.accompanyIncludedMinutes,
                rate: rates.waitPerMinuteRate ?? 0,
              })
            : null
        }
        selected={value.accompany}
        onPress={() => onChange({ ...value, accompany: !value.accompany })}
      >
        {value.accompany ? (
          <>
            <Counter
              value={Math.min(value.accompanyMinutes, accompanyMax)}
              min={5}
              max={accompanyMax}
              step={5}
              onChange={(minutes) => onChange({ ...value, accompanyMinutes: minutes })}
              formatValue={(minutes) => `${minutes} min`}
              decrementLabel={t("common.decrease")}
              incrementLabel={t("common.increase")}
            />
            {rates.accompanyMaxMinutes !== null && value.accompanyMinutes >= rates.accompanyMaxMinutes ? (
              <Text style={s.note}>{t("booking.optionMaxNote", { max: rates.accompanyMaxMinutes })}</Text>
            ) : value.accompanyMinutes >= rates.accompanyHourlyThresholdMinutes ? (
              <Text style={s.note}>
                {t("booking.accompanyHourlySuggestion", { min: rates.accompanyHourlyThresholdMinutes })}
              </Text>
            ) : null}
          </>
        ) : null}
      </Option>

      <Option
        title={t("booking.waitTitle")}
        description={t("booking.waitDesc")}
        price={
          rates.waitPerMinuteRate !== null
            ? t("booking.waitRateNote", { included: rates.waitFreeMinutes, rate: rates.waitPerMinuteRate })
            : null
        }
        selected={value.wait}
        onPress={() => onChange({ ...value, wait: !value.wait })}
      >
        {value.wait ? (
          <>
            <Counter
              value={Math.min(value.waitMinutes, waitMax)}
              min={0}
              max={waitMax}
              step={5}
              onChange={(minutes) => onChange({ ...value, waitMinutes: minutes })}
              formatValue={(minutes) => `${minutes} min`}
              decrementLabel={t("common.decrease")}
              incrementLabel={t("common.increase")}
            />
            {rates.waitMaxMinutes !== null && value.waitMinutes >= rates.waitMaxMinutes ? (
              <Text style={s.note}>{t("booking.optionMaxNote", { max: rates.waitMaxMinutes })}</Text>
            ) : null}
          </>
        ) : null}
      </Option>

      {offersRouteStop ? (
        <Option
          title={t("booking.routeStopTitle")}
          description={t("booking.routeStopDesc")}
          price={t("booking.routeStopRateNote", {
            fee: rates.routeStopFee ?? 0,
            minutes: rates.routeStopMaxMinutes ?? 10,
          })}
          selected={routeStop}
          onPress={() => onChange({ ...value, routeStop: !routeStop })}
        />
      ) : null}
    </View>
  );
}

/**
 * One option: what it is, what it costs (in gold), and a switch. The
 * whole row is the switch; what an option needs once it is on (how many
 * minutes) opens under it.
 */
function Option({
  title,
  description,
  price,
  selected,
  onPress,
  children,
}: {
  title: string;
  description: string;
  price: string | null;
  selected: boolean;
  onPress: () => void;
  children?: React.ReactNode;
}) {
  return (
    <View style={[s.card, styles.option, selected && s.cardSelected]}>
      <Pressable
        accessibilityRole="switch"
        accessibilityLabel={title}
        accessibilityState={{ checked: selected }}
        // Both spellings: the web build reads only the aria-* one.
        aria-checked={selected}
        onPress={onPress}
        style={styles.optionHead}
      >
        <View style={styles.optionTexts}>
          <Text style={s.cardTitle}>{title}</Text>
          <Text style={s.cardDesc}>{description}</Text>
          {price ? <Text style={styles.price}>{price}</Text> : null}
        </View>
        <View style={[styles.switchTrack, selected && styles.switchTrackOn]}>
          <View style={[styles.switchKnob, selected && styles.switchKnobOn]} />
        </View>
      </Pressable>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  options: {
    gap: 10,
  },
  option: {
    gap: tokens.spacing[3],
  },
  optionHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.spacing[3],
    minHeight: tokens.spacing.tapMin,
  },
  optionTexts: {
    flex: 1,
    gap: 2,
  },
  switchTrack: {
    width: 44,
    height: 26,
    borderRadius: 13,
    padding: 3,
    backgroundColor: tokens.color.semantic.border,
  },
  switchTrackOn: {
    backgroundColor: tokens.color.base.gold,
  },
  switchKnob: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: tokens.color.semantic.textTertiary,
  },
  switchKnobOn: {
    marginLeft: 18,
    backgroundColor: tokens.color.semantic.textOnGold,
  },
  // What the option costs: the one line of a card the eye should find.
  price: {
    ...ui(700),
    fontSize: 12.5,
    color: tokens.color.base.goldHi,
  },
});
