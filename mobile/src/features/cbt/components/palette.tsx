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
      return { bg: c.success, fg: c.onPrimary, border: c.success };
    case 'answered-marked':
      return { bg: c.info, fg: c.onPrimary, border: c.info };
    case 'marked':
      return { bg: c.warningSoft, fg: c.warning, border: c.warning };
    case 'not-answered':
      return { bg: c.dangerSoft, fg: c.danger, border: c.danger };
    case 'withdrawn':
      return { bg: c.surface, fg: c.textMuted, border: c.borderStrong };
    default:
      return { bg: c.card, fg: c.textMuted, border: c.border };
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
              <View key={s} style={styles.legendItem} testID={`legend-${s}`}>
                <View style={[styles.swatch, { backgroundColor: col.bg, borderColor: col.border, borderRadius: theme.radius.sm }]} />
                <Text style={[theme.typography.footnote, { color: theme.colors.text }]}>
                  {PALETTE_LABELS[s]} ({counts[s]})
                </Text>
              </View>
            );
          })}
      </View>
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
                  borderColor: current ? theme.colors.primary : col.border,
                  borderWidth: current ? 3 : 1,
                  borderRadius: theme.radius.sm,
                  borderStyle: status === 'withdrawn' ? 'dashed' : 'solid',
                },
              ]}>
              <Text style={[theme.typography.callout, { color: col.fg, textDecorationLine: status === 'withdrawn' ? 'line-through' : 'none' }]}>
                {i + 1}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  legend: { gap: 8 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  swatch: { width: 18, height: 18, borderWidth: 1 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  cell: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
});
