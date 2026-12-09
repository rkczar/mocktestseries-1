import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/theme';

import type { AnswerValue, CbtQuestion, Reveal } from '../engine';
import { ZoomableImage } from './zoomable-image';

export type Lang = 'en' | 'hi';

interface Props {
  question: CbtQuestion;
  number: number;
  answer: AnswerValue | undefined;
  lang: Lang;
  practice: boolean;
  /** Practice: the answer was committed (waiting for / showing the reveal). */
  committed: boolean;
  reveal: Reveal | null;
  disabled: boolean;
  onSelect: (label: string) => void;
  onToggleLabel: (labels: string[]) => void;
}

export function QuestionView({ question, number, answer, lang, practice, committed, reveal, disabled, onSelect, onToggleLabel }: Props) {
  const theme = useTheme();
  const { colors, spacing, radius, typography } = theme;
  const multi = question.questionType === 'MULTIPLE_CORRECT';
  const hi = lang === 'hi' ? question.hi : undefined;
  const withdrawn = question.withdrawn === true;
  const locked = disabled || withdrawn || (practice && committed);
  // Practice + multiple-correct: toggles stay local until "Check answer" commits the set.
  const [draft, setDraft] = useState<string[]>(answer?.labels ?? []);
  const chosen = multi ? (practice && !committed ? draft : (answer?.labels ?? [])) : [];
  const correctSet = new Set(reveal ? (reveal.correctLabels ?? [reveal.correctLabel]) : []);

  const press = (label: string) => {
    if (locked) return;
    if (!multi) return onSelect(label);
    const next = chosen.includes(label) ? chosen.filter((l) => l !== label) : [...chosen, label].sort();
    if (practice) setDraft(next);
    else onToggleLabel(next);
  };

  return (
    <View style={{ gap: spacing.md }}>
      <View style={styles.row}>
        <Text style={[typography.headline, { color: colors.text }]} accessibilityRole="header">
          Question {number}
        </Text>
        <Text style={[typography.caption, { color: colors.textMuted }]}>
          {multi ? 'One or more correct' : question.questionType === 'MATCH_THE_FOLLOWING' ? 'Match the following' : 'Single correct'}
        </Text>
      </View>

      {withdrawn ? (
        <View style={[styles.note, { backgroundColor: colors.warningSoft, borderColor: colors.warning, borderRadius: radius.md }]} accessibilityRole="alert">
          <Text style={[typography.subhead, { color: colors.text }]}>
            This question was withdrawn in the official answer key. It is shown as printed and cannot be answered. It does not count towards your score.
          </Text>
        </View>
      ) : null}

      <Text style={[typography.question, { color: colors.text }]} selectable={false}>
        {hi?.text || question.text}
      </Text>
      {question.imageUrl ? <ZoomableImage uri={question.imageUrl} label={`Figure for question ${number}`} /> : null}

      <View style={{ gap: spacing.sm }} accessibilityRole={multi ? undefined : 'radiogroup'}>
        {question.options.map((opt) => {
          const selected = multi ? chosen.includes(opt.label) : answer?.selected === opt.label;
          const isCorrect = reveal ? correctSet.has(opt.label) : false;
          const wrongPick = reveal ? selected && !isCorrect : false;
          const border = isCorrect ? colors.success : wrongPick ? colors.danger : selected ? colors.primary : colors.border;
          const bg = isCorrect ? colors.successSoft : wrongPick ? colors.dangerSoft : selected ? colors.primarySoft : colors.card;
          return (
            <Pressable
              key={opt.label}
              testID={`option-${opt.label}`}
              onPress={() => press(opt.label)}
              disabled={locked}
              accessibilityRole={multi ? 'checkbox' : 'radio'}
              accessibilityState={{ checked: selected, disabled: locked }}
              accessibilityLabel={`Option ${opt.label}: ${hi?.options[opt.label] || opt.text}${isCorrect ? ', correct answer' : ''}`}
              style={({ pressed }) => [
                styles.option,
                { borderColor: border, backgroundColor: pressed && !locked ? colors.elevated : bg, borderRadius: radius.md, padding: spacing.md, minHeight: 56 },
              ]}>
              <View
                style={[
                  styles.bullet,
                  { borderColor: selected ? colors.primary : colors.borderStrong, backgroundColor: selected ? colors.primary : 'transparent', borderRadius: multi ? 6 : 999 },
                ]}>
                <Text style={[typography.callout, { color: selected ? colors.onPrimary : colors.text }]}>{opt.label}</Text>
              </View>
              <View style={{ flex: 1, gap: spacing.sm }}>
                {(hi?.options[opt.label] || opt.text) ? (
                  <Text style={[typography.body, { color: colors.text }]}>{hi?.options[opt.label] || opt.text}</Text>
                ) : null}
                {opt.imageUrl ? <ZoomableImage uri={opt.imageUrl} label={`Figure for option ${opt.label}`} /> : null}
              </View>
            </Pressable>
          );
        })}
      </View>

      {practice && multi && !committed && !withdrawn ? (
        <Pressable
          accessibilityRole="button"
          disabled={draft.length === 0 || disabled}
          onPress={() => onToggleLabel(draft)}
          style={[styles.check, { backgroundColor: draft.length ? colors.primary : colors.elevated, borderRadius: radius.md }]}>
          <Text style={[typography.headline, { color: draft.length ? colors.onPrimary : colors.textMuted }]}>Check answer</Text>
        </Pressable>
      ) : null}

      {practice && committed && !reveal ? (
        <Text style={[typography.subhead, { color: colors.textMuted }]} accessibilityLiveRegion="polite">
          Answer locked. Checking with the server…
        </Text>
      ) : null}

      {reveal ? <RevealBlock reveal={reveal} answer={answer} multi={multi} /> : null}
    </View>
  );
}

function RevealBlock({ reveal, answer, multi }: { reveal: Reveal; answer: AnswerValue | undefined; multi: boolean }) {
  const { colors, spacing, radius, typography } = useTheme();
  const correct = multi
    ? [...(answer?.labels ?? [])].sort().join(',') === [...(reveal.correctLabels ?? [])].sort().join(',')
    : answer?.selected === reveal.correctLabel;
  const correctText = multi ? (reveal.correctLabels ?? []).join(', ') : reveal.correctLabel;
  return (
    <View
      testID="reveal-result"
      accessibilityLiveRegion="polite"
      style={{ gap: spacing.sm, padding: spacing.md, borderRadius: radius.md, backgroundColor: correct ? colors.successSoft : colors.dangerSoft }}>
      <Text style={[typography.headline, { color: correct ? colors.success : colors.danger }]}>
        {correct ? 'Correct' : `Incorrect. Correct answer: ${correctText}`}
      </Text>
      {reveal.explanation ? <Text style={[typography.body, { color: colors.text }]}>{reveal.explanation}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  note: { borderWidth: 1, padding: 12 },
  option: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, borderWidth: 1.5 },
  bullet: { width: 32, height: 32, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  check: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
});
