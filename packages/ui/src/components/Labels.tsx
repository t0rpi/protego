import { Text, type StyleProp, type TextStyle } from "react-native";
import { tokens } from "../tokens";
import { tracking, ui } from "../typography";

interface LabelProps {
  children: string;
  style?: StyleProp<TextStyle>;
}

/** Design `.pg-seg` — the small grey caps label above a group of controls. */
export function SectionLabel({ children, style }: LabelProps) {
  return (
    <Text
      style={[
        {
          ...ui(700),
          fontSize: tokens.typography.size.caption,
          letterSpacing: tracking(0.14, tokens.typography.size.caption),
          textTransform: "uppercase",
          color: tokens.color.semantic.textTertiary,
        },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

/** Design `.pg-eyebrow` — the gold caps line above a headline or total. */
export function Eyebrow({ children, style }: LabelProps) {
  return (
    <Text
      style={[
        {
          ...ui(800),
          fontSize: tokens.typography.size.micro,
          letterSpacing: tracking(0.18, tokens.typography.size.micro),
          textTransform: "uppercase",
          color: tokens.color.base.gold,
        },
        style,
      ]}
    >
      {children}
    </Text>
  );
}
