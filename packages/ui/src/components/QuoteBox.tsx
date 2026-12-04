import { StyleSheet, Text, View } from "react-native";
import { formatMoney } from "@protego/domain";
import { tokens } from "../tokens";
import { tracking, ui } from "../typography";
import { webOnly } from "../web";
import { RowLine } from "./Card";

interface QuoteLineData {
  label: string;
  amount: number;
  /** Set by compute_quote() on the lines it applies to; used to word the label. */
  zone?: string;
  blocks?: number;
  block_minutes?: number;
}

interface QuoteBoxProps {
  eyebrow: string;
  total: number;
  currency: string;
  note?: string;
  lines: QuoteLineData[];
  formatLineLabel?: (label: string, line: QuoteLineData) => string;
  /** Shown instead of "0,00 lei" on a line that is part of the price. */
  includedLabel?: string;
}

/**
 * design/HANDOFF.md §3 QuoteBox — 40px/800 total, ALWAYS followed by
 * the full RowLine breakdown (business-rules.md §2: "Totalul apare doar
 * împreună cu defalcarea completă"). Values are never hardcoded — every
 * caller passes compute_quote()'s own numbers.
 */
export function QuoteBox({ eyebrow, total, currency, note, lines, formatLineLabel, includedLabel }: QuoteBoxProps) {
  return (
    <View style={styles.container}>
      <Text style={styles.eyebrow}>{eyebrow}</Text>
      <Text style={styles.total}>
        {formatMoney(total)} {currency === "RON" ? "lei" : currency}
      </Text>
      {note ? <Text style={styles.note}>{note}</Text> : null}
      <View style={styles.lines}>
        {lines.map((line, index) => (
          <RowLine
            key={`${line.label}-${index}`}
            label={formatLineLabel ? formatLineLabel(line.label, line) : line.label}
            value={includedLabel && line.amount === 0 ? includedLabel : `${formatMoney(line.amount)} lei`}
            last={index === lines.length - 1}
          />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // `.pg-quotebox`: gold-edged, warm-tinted; the total is the moment of
  // transparency (40px / 800), the breakdown always follows it.
  container: {
    backgroundColor: tokens.color.semantic.surfaceCard,
    ...webOnly({ backgroundImage: tokens.gradient.quote.css }),
    borderRadius: tokens.radius.xl,
    borderWidth: tokens.border.width,
    borderColor: tokens.color.semantic.borderGold,
    padding: tokens.spacing[5],
  },
  eyebrow: {
    ...ui(800),
    color: tokens.color.base.gold,
    fontSize: tokens.typography.size.micro,
    textTransform: "uppercase",
    letterSpacing: tracking(0.18, tokens.typography.size.micro),
  },
  total: {
    ...ui(800),
    color: tokens.color.semantic.textPrimary,
    fontSize: tokens.typography.size.num,
    letterSpacing: -0.5,
    marginTop: tokens.spacing[2],
  },
  note: {
    ...ui(400),
    color: tokens.color.semantic.textTertiary,
    fontSize: 12.5,
    lineHeight: 12.5 * tokens.typography.lineHeight.note,
    marginTop: tokens.spacing[2],
  },
  lines: {
    marginTop: tokens.spacing[4],
    borderTopWidth: tokens.border.width,
    borderTopColor: tokens.color.semantic.border,
  },
});
