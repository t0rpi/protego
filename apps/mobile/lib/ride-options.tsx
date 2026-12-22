import { Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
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
  open: boolean;
  onToggle: () => void;
}

/**
 * The paid options of a Protect Ride, behind one row (audit of
 * 2026-12-11, proposal E1): closed, the row names what can be added, or
 * what has been; open, each option is there with its price. Most rides
 * need none of them, so they no longer take a screen of their own.
 */
export function RideOptions({ value, onChange, rates, open, onToggle }: RideOptionsProps) {
  const { t } = useTranslation();
  const offersRoundTrip = rates.roundTripFee !== null;
  const offersRouteStop = rates.routeStopFee !== null;

  // An option that stopped being offered (the route changed and has no
  // zone yet) does not count as chosen.
  const roundTrip = offersRoundTrip && value.roundTrip;
  const routeStop = offersRouteStop && value.routeStop;

  const chosen: string[] = [];
  if (roundTrip) chosen.push(t("booking.optionRoundTrip"));
  if (value.wait) chosen.push(t("booking.optionWaitMinutes", { minutes: value.waitMinutes }));
  if (value.accompany) chosen.push(t("booking.optionAccompanyMinutes", { minutes: value.accompanyMinutes }));
  if (routeStop) chosen.push(t("booking.optionRouteStop"));

  const offered: string[] = [];
  if (offersRoundTrip) offered.push(t("booking.optionRoundTrip"));
  offered.push(t("booking.optionWait"), t("booking.optionAccompany"));
  if (offersRouteStop) offered.push(t("booking.optionRouteStop"));

  const summary =
    chosen.length > 0
      ? t("booking.optionsAdded", { list: chosen.join(", ") })
      : t("booking.optionsAdd", { list: offered.join(", ") });

  return (
    <View style={styles.block}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={summary}
        // Both spellings: the web build reads only the aria-* one.
        accessibilityState={{ expanded: open }}
        aria-expanded={open}
        onPress={onToggle}
        style={[styles.row, open || chosen.length > 0 ? styles.rowActive : null]}
      >
        <Ionicons
          name={chosen.length > 0 ? "checkmark-circle-outline" : "add-circle-outline"}
          size={20}
          color={tokens.color.base.goldHi}
        />
        <Text style={styles.rowText}>{summary}</Text>
        <Ionicons name={open ? "chevron-up" : "chevron-down"} size={16} color={tokens.color.semantic.textTertiary} />
      </Pressable>

      {open ? (
        <View style={styles.options}>
          {offersRoundTrip ? (
            <Option
              title={t("booking.roundTripTitle")}
              selected={roundTrip}
              onPress={() => onChange({ ...value, roundTrip: !roundTrip })}
            >
              <Text style={s.cardDesc}>{t("booking.roundTripDesc")}</Text>
              <Text style={styles.price}>
                {t("booking.roundTripRateNote", { fee: formatMoneyShort(rates.roundTripFee ?? 0) })}
              </Text>
            </Option>
          ) : null}

          <Option
            title={t("booking.waitTitle")}
            selected={value.wait}
            onPress={() => onChange({ ...value, wait: !value.wait })}
          >
            <Text style={s.cardDesc}>{t("booking.waitDesc")}</Text>
            {rates.waitPerMinuteRate !== null ? (
              <Text style={styles.price}>
                {t("booking.waitRateNote", { included: rates.waitFreeMinutes, rate: rates.waitPerMinuteRate })}
              </Text>
            ) : null}
          </Option>
          {value.wait ? (
            <Counter
              value={Math.min(value.waitMinutes, rates.waitMaxMinutes ?? NO_CEILING_MINUTES)}
              min={0}
              max={rates.waitMaxMinutes ?? NO_CEILING_MINUTES}
              step={5}
              onChange={(minutes) => onChange({ ...value, waitMinutes: minutes })}
              formatValue={(minutes) => `${minutes} min`}
              decrementLabel={t("common.decrease")}
              incrementLabel={t("common.increase")}
            />
          ) : null}
          {value.wait && rates.waitMaxMinutes !== null && value.waitMinutes >= rates.waitMaxMinutes ? (
            <Text style={s.note}>{t("booking.optionMaxNote", { max: rates.waitMaxMinutes })}</Text>
          ) : null}

          <Option
            title={t("booking.accompanyTitle")}
            selected={value.accompany}
            onPress={() => onChange({ ...value, accompany: !value.accompany })}
          >
            <Text style={s.cardDesc}>{t("booking.accompanyDesc")}</Text>
            {rates.accompanyFee !== null ? (
              <Text style={styles.price}>
                {t("booking.accompanyRateNote", {
                  fee: rates.accompanyFee,
                  included: rates.accompanyIncludedMinutes,
                  rate: rates.waitPerMinuteRate ?? 0,
                })}
              </Text>
            ) : null}
          </Option>
          {value.accompany ? (
            <>
              <Counter
                value={Math.min(value.accompanyMinutes, rates.accompanyMaxMinutes ?? NO_CEILING_MINUTES)}
                min={5}
                max={rates.accompanyMaxMinutes ?? NO_CEILING_MINUTES}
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

          {offersRouteStop ? (
            <Option
              title={t("booking.routeStopTitle")}
              selected={routeStop}
              onPress={() => onChange({ ...value, routeStop: !routeStop })}
            >
              <Text style={s.cardDesc}>{t("booking.routeStopDesc")}</Text>
              <Text style={styles.price}>
                {t("booking.routeStopRateNote", {
                  fee: rates.routeStopFee ?? 0,
                  minutes: rates.routeStopMaxMinutes ?? 10,
                })}
              </Text>
            </Option>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** One option: a card that is ticked or not, its price in gold under the text. */
function Option({
  title,
  selected,
  onPress,
  children,
}: {
  title: string;
  selected: boolean;
  onPress: () => void;
  children: React.ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={title}
      accessibilityState={{ checked: selected }}
      aria-checked={selected}
      onPress={onPress}
      style={[s.card, selected && s.cardSelected]}
    >
      <View style={styles.optionTitle}>
        <Ionicons name={selected ? "checkbox" : "square-outline"} size={18} color={tokens.color.base.goldHi} />
        <Text style={[s.cardTitle, styles.optionTitleText]}>{title}</Text>
      </View>
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  block: {
    gap: tokens.spacing[2],
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.spacing[3],
    minHeight: tokens.spacing.tapMin,
    paddingVertical: tokens.spacing[3],
    paddingHorizontal: tokens.spacing[4],
    borderRadius: tokens.radius.md,
    borderWidth: tokens.border.width,
    borderColor: tokens.color.semantic.border,
    backgroundColor: tokens.color.semantic.surfaceCard,
  },
  rowActive: {
    borderColor: tokens.color.base.gold,
  },
  rowText: {
    ...ui(600),
    flex: 1,
    fontSize: tokens.typography.size.small,
    lineHeight: tokens.typography.size.small * tokens.typography.lineHeight.note,
    color: tokens.color.semantic.textPrimary,
  },
  options: {
    gap: 10,
  },
  optionTitle: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.spacing[2],
  },
  optionTitleText: {
    flex: 1,
  },
  // What the option costs: the one line of a card the eye should find.
  price: {
    ...ui(700),
    fontSize: 12.5,
    color: tokens.color.base.goldHi,
  },
});
