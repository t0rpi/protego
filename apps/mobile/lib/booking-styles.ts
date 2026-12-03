import { StyleSheet } from "react-native";
import { tokens, tracking, ui, webOnly } from "@protego/ui";

/**
 * The style sheet the booking wizard, the mission screens, the payment
 * step and all the agent screens still share. Each entry now follows the
 * matching class in the design's component CSS
 * (design/claude-design-export/tokens/components.css) — the `.pg-*` name
 * is given next to it — so these screens get the design's type and
 * controls at once, before each one is rebuilt on @protego/ui components.
 *
 * Text entries pick their weight through the font family (`ui(700)`) and
 * never set `fontWeight` as well; see @protego/ui's typography.ts.
 */
export const bookingStyles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: tokens.color.semantic.surfaceApp,
  },
  scroll: {
    paddingHorizontal: tokens.spacing.gutter,
    paddingTop: tokens.spacing[5],
    paddingBottom: tokens.spacing[10],
    gap: 14,
  },
  // A wizard step: the content fills the screen so the spacer below can
  // push the step's button to the bottom, as in the design (`.grow` +
  // `.cta`); on a long step the button simply follows the content.
  scrollStep: {
    flexGrow: 1,
    paddingTop: tokens.spacing[1],
    paddingBottom: tokens.spacing[4],
  },
  grow: {
    flexGrow: 1,
    minHeight: tokens.spacing[2],
  },
  stack: {
    gap: 10,
  },
  // .pg-eyebrow
  stepLabel: {
    ...ui(800),
    color: tokens.color.base.gold,
    fontSize: tokens.typography.size.micro,
    letterSpacing: tracking(0.18, tokens.typography.size.micro),
    textTransform: "uppercase",
  },
  title: {
    ...ui(800),
    color: tokens.color.semantic.textPrimary,
    fontSize: tokens.typography.size.h2,
    lineHeight: tokens.typography.size.h2 * tokens.typography.lineHeight.tight,
  },
  intro: {
    ...ui(400),
    color: tokens.color.semantic.textSecondary,
    fontSize: tokens.typography.size.body,
    lineHeight: tokens.typography.size.body * tokens.typography.lineHeight.body,
  },
  // .pg-seg — the small caps label above a control or a group
  label: {
    ...ui(700),
    color: tokens.color.semantic.textTertiary,
    fontSize: tokens.typography.size.caption,
    letterSpacing: tracking(0.14, tokens.typography.size.caption),
    textTransform: "uppercase",
    marginBottom: tokens.spacing[2],
  },
  // .pg-field
  input: {
    ...ui(500),
    borderWidth: tokens.border.width,
    borderColor: tokens.color.semantic.border,
    borderRadius: tokens.radius.md,
    color: tokens.color.semantic.textPrimary,
    backgroundColor: tokens.color.semantic.surfaceCard,
    paddingHorizontal: tokens.spacing[4],
    paddingVertical: 14,
    fontSize: tokens.typography.size.body,
    minHeight: 50,
    // The browser's own focus rectangle; these fields mark focus themselves.
    ...webOnly({ outlineStyle: "none" }),
  },
  // .pg-card
  card: {
    borderWidth: tokens.border.width,
    borderColor: tokens.color.semantic.border,
    borderRadius: tokens.radius.lg,
    backgroundColor: tokens.color.semantic.surfaceCard,
    padding: tokens.spacing[4],
    gap: tokens.spacing[2],
  },
  cardSelected: {
    borderColor: tokens.color.base.gold,
    backgroundColor: tokens.color.semantic.accentSoft,
  },
  cardTitle: {
    ...ui(700),
    color: tokens.color.semantic.textPrimary,
    fontSize: tokens.typography.size.body,
  },
  cardDesc: {
    ...ui(400),
    color: tokens.color.semantic.textSecondary,
    fontSize: 12.5,
    lineHeight: 12.5 * tokens.typography.lineHeight.body,
  },
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: tokens.spacing[2],
  },
  // .pg-chip
  chip: {
    borderWidth: tokens.border.width,
    borderColor: tokens.color.semantic.border,
    borderRadius: tokens.radius.pill,
    backgroundColor: tokens.color.semantic.surfaceCard,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  chipSelected: {
    borderColor: tokens.color.base.gold,
    backgroundColor: tokens.color.semantic.accentSoft,
  },
  chipText: {
    ...ui(600),
    color: tokens.color.semantic.textPrimary,
    fontSize: tokens.typography.size.small,
  },
  // .pg-btn
  button: {
    backgroundColor: tokens.color.base.gold,
    ...webOnly({ backgroundImage: tokens.gradient.gold.css }),
    borderRadius: tokens.radius.md,
    paddingHorizontal: tokens.spacing[5],
    alignItems: "center",
    justifyContent: "center",
    minHeight: 54,
  },
  buttonDisabled: {
    opacity: 0.35,
  },
  buttonText: {
    ...ui(800),
    color: tokens.color.semantic.textOnGold,
    fontSize: 16,
    letterSpacing: 0.3,
  },
  // .pg-btn--ghost
  ghostButton: {
    backgroundColor: tokens.color.semantic.surfaceCard,
    borderWidth: tokens.border.width,
    borderColor: tokens.color.semantic.border,
    borderRadius: tokens.radius.md,
    paddingHorizontal: tokens.spacing[5],
    alignItems: "center",
    justifyContent: "center",
    minHeight: 54,
  },
  ghostButtonText: {
    ...ui(600),
    color: tokens.color.semantic.textPrimary,
    fontSize: 16,
    letterSpacing: 0.3,
  },
  // .pg-rowline
  quoteLine: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: tokens.spacing[3],
    paddingVertical: 11,
    borderBottomWidth: tokens.border.width,
    borderBottomColor: tokens.color.semantic.border,
  },
  quoteLineLabel: {
    ...ui(400),
    flexShrink: 1,
    color: tokens.color.semantic.textSecondary,
    fontSize: 14.5,
  },
  quoteLineAmount: {
    ...ui(500),
    color: tokens.color.semantic.textPrimary,
    fontSize: 14.5,
  },
  // The big number: a total, or the mission verification code.
  quoteTotal: {
    ...ui(800),
    color: tokens.color.base.goldHi,
    fontSize: tokens.typography.size.num,
    letterSpacing: -0.5,
  },
  // .pg-note
  note: {
    ...ui(400),
    color: tokens.color.semantic.textTertiary,
    fontSize: 12.5,
    lineHeight: 12.5 * tokens.typography.lineHeight.note,
  },
  // .pg-fielderr
  error: {
    ...ui(500),
    color: tokens.color.base.danger,
    fontSize: tokens.typography.size.caption,
    lineHeight: tokens.typography.size.caption * tokens.typography.lineHeight.note,
  },
  // "În verificare": calm gold, never the error colour.
  reviewPill: {
    ...ui(700),
    color: tokens.color.status.review,
    fontSize: 12.5,
  },
});
