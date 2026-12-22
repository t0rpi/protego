// https://docs.expo.dev/guides/using-eslint/
const expoConfig = require("eslint-config-expo/flat");

module.exports = [
  ...expoConfig,
  {
    ignores: ["dist/*", ".expo/*"],
  },
  {
    // Press-and-hold (the SOS buttons). In a phone's browser a plain
    // Pressable loses a long touch to the browser's own long-press, so
    // the hold never completes: use HoldPressable from @protego/ui.
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXOpeningElement[name.name='Pressable'] > JSXAttribute[name.name='onPressOut']",
          message:
            "A hold on a plain Pressable is cut short by a phone browser's long-press. Use HoldPressable from @protego/ui.",
        },
      ],
    },
  },
];
