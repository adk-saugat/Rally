import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

const LENGTH = 6;

type CodeInputProps = {
  label: string;
  /** Digits only, up to 6. */
  value: string;
  onChange: (digits: string) => void;
  /** Called once the sixth digit is entered. */
  onComplete?: (digits: string) => void;
  editable?: boolean;
  autoFocus?: boolean;
};

/**
 * Six boxes shown as XXX-XXX. One invisible text field sits on top and takes the
 * typing, so the number pad, backspace and pasting "482-913" all just work.
 */
export default function CodeInput({
  label,
  value,
  onChange,
  onComplete,
  editable = true,
  autoFocus = false,
}: CodeInputProps) {
  const [focused, setFocused] = useState(false);

  function change(text: string) {
    const digits = text.replace(/\D/g, '').slice(0, LENGTH);
    onChange(digits);
    if (digits.length === LENGTH && digits !== value) onComplete?.(digits);
  }

  function box(index: number) {
    const digit = value[index] ?? '';
    const active = focused && editable && index === Math.min(value.length, LENGTH - 1);
    return (
      <View
        key={index}
        style={[styles.box, digit !== '' && styles.boxFilled, active && styles.boxActive]}
      >
        <Text style={styles.digit}>{digit}</Text>
      </View>
    );
  }

  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.row}>
        {[0, 1, 2].map(box)}
        <Text style={styles.dash}>–</Text>
        {[3, 4, 5].map(box)}
        <TextInput
          accessibilityLabel={`${label}, 6 digits`}
          value={value}
          onChangeText={change}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          keyboardType="number-pad"
          autoComplete="off"
          autoCorrect={false}
          caretHidden
          editable={editable}
          autoFocus={autoFocus}
          style={styles.hidden}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  field: { marginTop: 24 },
  label: { marginBottom: 9, fontSize: 14, fontWeight: '600', color: '#233E33' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  box: {
    flex: 1,
    maxWidth: 48,
    aspectRatio: 0.82,
    borderWidth: 1,
    borderColor: '#CCD3C5',
    borderRadius: 12,
    backgroundColor: '#FDFCF8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxFilled: { borderColor: '#86A760' },
  boxActive: { borderColor: '#294E3B', borderWidth: 2 },
  digit: { fontSize: 24, fontWeight: '700', color: '#233E33' },
  dash: { fontSize: 24, fontWeight: '700', color: '#75806D', marginHorizontal: 2 },
  // Covers the boxes so a tap anywhere focuses it; nearly transparent so paste still works.
  hidden: { ...StyleSheet.absoluteFill, opacity: 0.02, color: 'transparent' },
});
