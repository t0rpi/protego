import { Text, type StyleProp, type TextStyle } from "react-native";
import { tokens } from "../tokens";
import { display, tracking } from "../typography";

interface WordmarkProps {
  /** 19 in screen headers, 34 on the splash. */
  size?: number;
  style?: StyleProp<TextStyle>;
}

/**
 * Design `.pg-wordmark` — "PROTEGO" in Cinzel, the only place besides
 * agent monograms where Cinzel is allowed (HANDOFF §2). The left padding
 * equals the letter-spacing on purpose: tracking adds space after the
 * last letter too, and without the matching padding the word sits
 * visibly off-centre.
 */
export function Wordmark({ size = 19, style }: WordmarkProps) {
  const spacing = tracking(size >= 28 ? 0.34 : 0.3, size);
  return (
    <Text
      accessibilityRole="header"
      style={[
        {
          ...display(600),
          fontSize: size,
          letterSpacing: spacing,
          paddingLeft: spacing,
          color: tokens.color.base.goldHi,
        },
        style,
      ]}
    >
      PROTEGO
    </Text>
  );
}
