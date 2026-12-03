import { useState } from "react";
import { StyleSheet, Text, TextInput, View, type TextInputProps } from "react-native";
import { tokens } from "../tokens";
import { ui } from "../typography";
import { webOnly } from "../web";

interface FieldProps extends TextInputProps {
  dot?: "gold" | "dim";
  error?: string;
  label?: string;
}

/**
 * design/HANDOFF.md §3 Field (`.pg-field`) — states default /
 * focus (gold border) / error (red border + message). `dot` = route
 * origin/destination marker (gold = origin, dim = destination).
 */
export function Field({ dot, error, label, style, onFocus, onBlur, ...inputProps }: FieldProps) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.container}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <View style={[styles.inputRow, focused ? styles.inputRowFocused : null, error ? styles.inputRowError : null]}>
        {dot ? <View style={[styles.dot, { backgroundColor: dot === "gold" ? tokens.color.base.gold : tokens.color.semantic.textTertiary }]} /> : null}
        <TextInput
          placeholderTextColor={tokens.color.semantic.textTertiary}
          style={[styles.input, style]}
          onFocus={(event) => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            onBlur?.(event);
          }}
          {...inputProps}
        />
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 6,
  },
  label: {
    ...ui(500),
    color: tokens.color.semantic.textSecondary,
    fontSize: tokens.typography.size.caption,
  },
  inputRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.spacing[3],
    backgroundColor: tokens.color.semantic.surfaceCard,
    borderWidth: tokens.border.width,
    borderColor: tokens.color.semantic.border,
    borderRadius: tokens.radius.md,
    paddingHorizontal: tokens.spacing[4],
    minHeight: 50,
  },
  inputRowFocused: {
    borderColor: tokens.color.base.gold,
  },
  inputRowError: {
    borderColor: tokens.color.base.danger,
  },
  dot: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
  },
  input: {
    ...ui(500),
    flex: 1,
    color: tokens.color.semantic.textPrimary,
    fontSize: tokens.typography.size.body,
    paddingVertical: 14,
    ...webOnly({ outlineStyle: "none" }),
  },
  error: {
    ...ui(500),
    color: tokens.color.base.danger,
    fontSize: tokens.typography.size.caption,
    marginHorizontal: 2,
  },
});
