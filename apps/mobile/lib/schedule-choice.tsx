import { useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { isSameDay, scheduleDays, scheduleSlots } from "@protego/domain";
import { Chip } from "@protego/ui";
import { bookingStyles as s } from "./booking-styles";
import { formatDayLabel, formatTime } from "./format";

/** How many days ahead a booking can be scheduled, today included. */
export const SCHEDULE_DAYS = 7;
/** Times are offered every half hour. */
export const SCHEDULE_STEP_MINUTES = 30;
/** The soonest time on the list; anything sooner is "Acum" or "În 30 min". */
export const SCHEDULE_LEAD_MINUTES = 60;

interface ScheduleChoiceProps {
  /** The time picked so far, or null. */
  value: Date | null;
  onChange: (slot: Date | null) => void;
}

/**
 * A day and a time picked from two short lists (audit of 2026-12-11,
 * proposal C1): it replaces typing "2026-12-15 18:30" into a box. The
 * lists start from the device's own clock each time the screen draws,
 * so a time that has passed is no longer offered.
 */
export function ScheduleChoice({ value, onChange }: ScheduleChoiceProps) {
  const { t } = useTranslation();
  const now = new Date();
  const days = scheduleDays(now, SCHEDULE_DAYS);
  // The day shown is the picked time's own, or the one tapped last.
  const [tappedDay, setTappedDay] = useState<Date | null>(null);
  const day = value ?? tappedDay ?? days[0] ?? now;
  const slots = scheduleSlots(day, now, SCHEDULE_STEP_MINUTES, SCHEDULE_LEAD_MINUTES);

  return (
    <View style={styles.choice}>
      <Text style={s.label}>{t("booking.scheduleDay")}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
        {days.map((option, index) => (
          <Chip
            key={option.getTime()}
            label={
              index === 0 ? t("booking.today") : index === 1 ? t("booking.tomorrow") : formatDayLabel(option)
            }
            selected={isSameDay(option, day)}
            onPress={() => {
              setTappedDay(option);
              // Another day: the time has to be picked again.
              if (value && !isSameDay(option, value)) onChange(null);
            }}
          />
        ))}
      </ScrollView>
      <Text style={s.label}>{t("booking.scheduleTime")}</Text>
      {slots.length === 0 ? (
        <Text style={s.note}>{t("booking.scheduleNoSlots")}</Text>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
          {slots.map((slot) => (
            <Chip
              key={slot.getTime()}
              label={formatTime(slot)}
              selected={value !== null && value.getTime() === slot.getTime()}
              onPress={() => onChange(slot)}
            />
          ))}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  choice: {
    gap: 6,
  },
  strip: {
    gap: 8,
    paddingBottom: 4,
  },
});
