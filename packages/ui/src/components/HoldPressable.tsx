import { Pressable, type PressableProps } from "react-native";
import { webOnly } from "../web";

/**
 * A Pressable for press-and-hold (SOS: three seconds, release = cancel).
 *
 * In a phone's browser a long touch is also the browser's own gesture.
 * About half a second in it opens its long-press menu or selects the
 * word under the finger, and a finger that slides a little starts a
 * page scroll. Each of those takes the touch away from the page: the
 * press ends (`onPressOut`) and the hold never reaches its time. A mouse
 * does none of this, so a desktop check never sees it (found on a real
 * phone on 2026-12-22: the SOS countdown would not run).
 *
 * What this adds to a plain Pressable, on the web only:
 * - `onLongPress`: with one set, react-native-web refuses the browser's
 *   long-press menu for a touch and keeps the press alive;
 * - `userSelect: none` (and the iOS callout off): nothing under the
 *   finger can be selected;
 * - `touchAction: none`: a touch that starts here never scrolls or
 *   zooms the page.
 *
 * Every hold in the apps goes through this component (the lint rule in
 * apps/mobile refuses `onPressOut` on a plain Pressable).
 */
export function HoldPressable({ style, onLongPress, ...props }: PressableProps) {
  return (
    <Pressable
      {...props}
      onLongPress={onLongPress ?? keepPress}
      style={typeof style === "function" ? (state) => [style(state), holdStyle] : [style, holdStyle]}
    />
  );
}

function keepPress() {
  // Nothing to do: its presence is what keeps the press (see above).
}

const holdStyle = webOnly({
  userSelect: "none",
  WebkitTouchCallout: "none",
  touchAction: "none",
});
