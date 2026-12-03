import { ActivityIndicator, Pressable, Text, type PressableProps, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import { tokens } from "../tokens";
import { ui } from "../typography";
import { webOnly } from "../web";

export type ButtonVariant = "primary" | "ghost" | "danger";
export type ButtonSize = "md" | "sm";

interface ButtonProps extends Omit<PressableProps, "style"> {
  label: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * design/HANDOFF.md §3 Button (`.pg-btn`): primary = gold, ghost = card
 * surface with a border and plain text, danger = red. Full width by
 * default (the mobile CTA), `sm` hugs its label. States: pressed (scale
 * .985), disabled (.35), loading. "Max UN buton gold per ecran" is a
 * per-screen composition rule, not enforceable by this component itself.
 */
export function Button({ label, variant = "primary", size = "md", loading, disabled, style, ...pressableProps }: ButtonProps) {
  const isDisabled = disabled || loading;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      disabled={isDisabled}
      style={({ pressed }: { pressed: boolean }) => [
        buttonBaseStyle(variant, size),
        pressed && !isDisabled ? { transform: [{ scale: tokens.motion.pressScale }] } : null,
        disabled ? { opacity: 0.35 } : null,
        loading ? { opacity: 0.8 } : null,
        style,
      ]}
      {...pressableProps}
    >
      {loading ? (
        <ActivityIndicator color={variant === "ghost" ? tokens.color.base.gold : variant === "danger" ? "#fff" : tokens.color.semantic.textOnGold} />
      ) : (
        <Text style={textStyle(variant, size)}>{label}</Text>
      )}
    </Pressable>
  );
}

function buttonBaseStyle(variant: ButtonVariant, size: ButtonSize): ViewStyle {
  const base: ViewStyle =
    size === "sm"
      ? {
          minHeight: tokens.spacing.tapMin,
          paddingHorizontal: tokens.spacing[4],
          borderRadius: 13,
          alignSelf: "flex-start",
        }
      : {
          minHeight: 54,
          paddingHorizontal: tokens.spacing[5],
          borderRadius: tokens.radius.md,
          alignSelf: "stretch",
        };
  const layout: ViewStyle = { ...base, alignItems: "center", justifyContent: "center", flexDirection: "row" };

  if (variant === "primary") {
    return { ...layout, backgroundColor: tokens.color.base.gold, ...webOnly({ backgroundImage: tokens.gradient.gold.css }) };
  }
  if (variant === "danger") {
    return { ...layout, backgroundColor: tokens.color.base.danger };
  }
  return {
    ...layout,
    backgroundColor: tokens.color.semantic.surfaceCard,
    borderWidth: tokens.border.width,
    borderColor: tokens.color.semantic.border,
  };
}

function textStyle(variant: ButtonVariant, size: ButtonSize): TextStyle {
  return {
    ...ui(variant === "ghost" ? 600 : 800),
    fontSize: size === "sm" ? 14 : 16,
    letterSpacing: 0.3,
    color:
      variant === "ghost"
        ? tokens.color.semantic.textPrimary
        : variant === "danger"
          ? "#fff"
          : tokens.color.semantic.textOnGold,
  };
}
