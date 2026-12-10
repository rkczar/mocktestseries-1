import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useTheme, type Theme } from '@/theme';

import { paletteCounts, paletteStatus, type AnswerValue, type CbtQuestion, type PaletteStatus } from '../engine';

export const PALETTE_LABELS: Record<PaletteStatus, string> = {
  answered: 'Answered',
  'not-answered': 'Not answered',
  marked: 'Marked for review',
  'answered-marked': 'Answered & marked',
  'not-visited': 'Not visited',
  withdrawn: 'Withdrawn (not scored)',
};

export function paletteColors(theme: Theme, status: PaletteStatus) {
  const c = theme.colors;
  switch (status) {
    case 'answered':
      return { bg: c.primary, fg: c.onPrimary, border: c.primary };
    case 'answered-marked': // amber pill + green dot (rendered by the cell/legend)
    case 'marked':
      return { bg: c.warningSoft, fg: c.warning, border: c.warningSoft };
    case 'not-answered':
      return { bg: c.card, fg: c.danger, border: c.danger };
    case 'withdrawn':
      return { bg: c.surface, fg: c.textMuted, border: c.borderStrong };
    default:
      return { bg: c.elevated, fg: c.textMuted, border: c.elevated };
  }
}

interface Props {
  questions: CbtQuestion[];
  answers: Record<string, AnswerValue>;
  visited: Record<string, true>;
  currentIndex: number;
  onSelect: (index: number) => void;
}

export function Palette({ questions, answers, visited, currentIndex, onSelect }: Props) {
  const theme = useTheme();
  const counts = paletteCounts(questions, answers, visited);
  const order: PaletteStatus[] = ['answered', 'not-answered', 'marked', 'answered-marked', 'not-visited', 'withdrawn'];
  return (
    <ScrollView contentContainerStyle={{ padding: theme.spacing.lg, gap: theme.spacing.lg }}>
      <View style={styles.legend} accessibilityRole="summary">
        {order
          .filter((s) => s !== 'withdrawn' || counts.withdrawn > 0)
          .map((s) => {
            const col = paletteColors(theme, s);
            return (
              <View
                key={s}
                testID={`legend-${s}`}
                style={[styles.legendItem, { backgroundColor: col.bg, borderColor: col.border, borderRadius: theme.radius.pill, borderStyle: s === 'withdrawn' ? 'dashed' : 'solid' }]}>
                <Text style={[theme.typography.footnote, { color: col.fg, fontWeight: '600' }]}>
                  {PALETTE_LABELS[s]} <Text style={{ fontVariant: ['tabular-nums'] }}>{counts[s]}</Text>
                </Text>
                {s === 'answered-marked' ? <MarkDot /> : null}
              </View>
            );
          })}
      </View>
      <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: theme.colors.border }} />
      <View style={styles.grid}>
        {questions.map((q, i) => {
          const status = paletteStatus(q, answers[q.questionId], !!visited[q.questionId]);
          const col = paletteColors(theme, status);
          const current = i === currentIndex;
          return (
            <Pressable
              key={q.questionId}
              testID={`palette-${i + 1}`}
              accessibilityRole="button"
              accessibilityLabel={`Question ${i + 1}, ${PALETTE_LABELS[status]}${current ? ', current' : ''}`}
              accessibilityState={{ selected: current }}
              onPress={() => onSelect(i)}
              style={[
                styles.cell,
                {
                  backgroundColor: col.bg,
                  borderColor: col.border,
                  borderWidth: 1,
                  // Current = text-colour ring OUTSIDE the cell, on the sheet background (text/background and
                  // text/card are contrast-tested in every theme); a ring on the filled pill vanished (QA3 P2-1).
                  ...(current ? { outlineColor: theme.colors.text, outlineWidth: 2, outlineOffset: 1, outlineStyle: 'solid' as const } : {}),
                  borderRadius: theme.radius.pill,
                  borderStyle: status === 'withdrawn' ? 'dashed' : 'solid',
                },
              ]}>
              <Text style={[theme.typography.callout, { color: col.fg, fontVariant: ['tabular-nums'], textDecorationLine: status === 'withdrawn' ? 'line-through' : 'none' }]}>
                {i + 1}
              </Text>
              {status === 'answered-marked' ? <MarkDot /> : null}
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
  );
}

/** "Answered & marked" marker: small primary dot on the pill's top-right edge. */
function MarkDot() {
  const { colors } = useTheme();
  return <View style={[styles.dot, { backgroundColor: colors.primary, borderColor: colors.card }]} />;
}

const styles = StyleSheet.create({
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  legendItem: { minHeight: 32, paddingHorizontal: 12, borderWidth: 1, justifyContent: 'center' },
  dot: { position: 'absolute', top: -2, right: -2, width: 10, height: 10, borderRadius: 5, borderWidth: 2 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  cell: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
});
