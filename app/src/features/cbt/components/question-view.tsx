import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { RichHtml, richHtmlToText } from '@/components/rich-html';
import { Badge, Button, Icon } from '@/components/ui';
import { useTheme } from '@/theme';

import { isAnswered, type AnswerValue, type CbtQuestion, type Reveal } from '../engine';
import { ZoomableImage } from './zoomable-image';

export type Lang = 'en' | 'hi';

interface Props {
  question: CbtQuestion;
  number: number;
  total: number;
  /** The engine reports no unsent answers (all answers on this phone reached the server). */
  saved: boolean;
  answer: AnswerValue | undefined;
  lang: Lang;
  practice: boolean;
  /** Practice: the answer was committed (waiting for / showing the reveal). */
  committed: boolean;
  reveal: Reveal | null;
  disabled: boolean;
  onSelect: (label: string) => void;
  onToggleLabel: (labels: string[]) => void;
  /** Question tools row (difficulty, Save, Report), like the web player header. */
  actions?: ReactNode;
}

export function QuestionView({ question, number, total, saved, answer, lang, practice, committed, reveal, disabled, onSelect, onToggleLabel, actions }: Props) {
  const theme = useTheme();
  const { colors, spacing, radius, typography, layout } = theme;
  const multi = question.questionType === 'MULTIPLE_CORRECT';
  const hi = lang === 'hi' ? question.hi : undefined;
  // Hindi when chosen (and present); server KaTeX html when that language has it, else the plain text path.
  const rich = hi ? hi.rich : question.rich;
  const optHtml = (label: string) => rich?.optionHtml[label] || null;
  const optText = (label: string, fallback: string) => hi?.options[label] || fallback;
  const optLabel = (label: string, fallback: string) => (optHtml(label) ? richHtmlToText(optHtml(label)!) : optText(label, fallback));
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
        <Text
          style={[typography.headline, { color: colors.text, fontVariant: ['tabular-nums'] }]}
          accessibilityRole="header"
          accessibilityLabel={`Question ${number} of ${total}`}>
          Q {number} of {total}
        </Text>
        {question.section ? <Badge tone="primary" label={question.section} /> : null}
      </View>
      <Text style={[typography.caption, { color: colors.textMuted }]}>
        {multi ? 'One or more correct' : question.questionType === 'MATCH_THE_FOLLOWING' ? 'Match the following' : 'Single correct'}
      </Text>
      {actions}

      {withdrawn ? (
        <View style={[styles.note, { backgroundColor: colors.warningSoft, borderColor: colors.warning, borderRadius: radius.md }]} accessibilityRole="alert">
          <Text style={[typography.subhead, { color: colors.text }]}>
            This question was withdrawn in the official answer key. It is shown as printed and cannot be answered. It does not count towards your score.
          </Text>
        </View>
      ) : null}

      <View style={[{ backgroundColor: colors.card, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border }, theme.elevation(1)]}>
        <RichHtml html={rich?.textHtml} text={hi?.text || question.text} testID="question-stem" />
        {question.imageUrl ? <ZoomableImage uri={question.imageUrl} label={`Figure for question ${number}`} /> : null}
        {question.match
          ? (
              [
                ['List I', question.match.listI],
                ['List II', question.match.listII],
              ] as const
            ).map(([title, items]) => (
              <View key={title} style={{ gap: spacing.xs }}>
                <Text style={[typography.caption, { color: colors.textMuted, fontWeight: '700' }]}>{title}</Text>
                {items.map((it) => (
                  <View key={it.key} style={styles.matchRow}>
                    <Text style={[typography.question, { color: colors.text }]}>{it.key}.</Text>
                    <View style={{ flex: 1 }}>
                      <RichHtml html={it.body.format === 'RICH_V1' ? it.body.html : null} text={it.body.format === 'PLAIN' ? it.body.text : ''} />
                    </View>
                  </View>
                ))}
              </View>
            ))
          : null}
      </View>

      <View style={{ gap: spacing.sm }} accessibilityRole={multi ? undefined : 'radiogroup'}>
        {question.options.map((opt) => {
          const selected = multi ? chosen.includes(opt.label) : answer?.selected === opt.label;
          const isCorrect = reveal ? correctSet.has(opt.label) : false;
          const wrongPick = reveal ? selected && !isCorrect : false;
          const border = isCorrect ? colors.success : wrongPick ? colors.danger : selected ? colors.primary : colors.border;
          const bg = isCorrect ? colors.successSoft : wrongPick ? colors.dangerSoft : selected ? colors.primarySoft : colors.card;
          const bw = selected || isCorrect || wrongPick ? 2 : 1;
          return (
            <Pressable
              key={opt.label}
              testID={`option-${opt.label}`}
              onPress={() => press(opt.label)}
              disabled={locked}
              accessibilityRole={multi ? 'checkbox' : 'radio'}
              accessibilityState={{ checked: selected, disabled: locked }}
              accessibilityLabel={`Option ${opt.label}: ${optLabel(opt.label, opt.text)}${isCorrect ? ', correct answer' : ''}`}
              style={({ pressed }) => [
                styles.option,
                {
                  borderColor: border,
                  borderWidth: bw,
                  backgroundColor: pressed && !locked ? colors.elevated : bg,
                  borderRadius: radius.md,
                  minHeight: layout.optionMinHeight,
                  // Subtract the extra border so text does not shift when a row becomes selected.
                  paddingHorizontal: spacing.lg - (bw - 1),
                  paddingVertical: spacing.md - (bw - 1),
                },
              ]}>
              <View
                style={[
                  styles.bullet,
                  { backgroundColor: selected ? colors.primary : colors.elevated, borderRadius: multi ? radius.sm : radius.pill },
                ]}>
                <Text style={[typography.callout, { color: selected ? colors.onPrimary : colors.textMuted }]}>{opt.label}</Text>
              </View>
              <View style={{ flex: 1, gap: spacing.sm }}>
                {optHtml(opt.label) || optText(opt.label, opt.text) ? (
                  // Display only: touches fall through to the native option button, which also carries the spoken label.
                  <View style={{ pointerEvents: 'none' }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                    <RichHtml html={optHtml(opt.label)} text={optText(opt.label, opt.text)} fit testID={`option-${opt.label}-content`} />
                  </View>
                ) : null}
                {opt.imageUrl ? <ZoomableImage uri={opt.imageUrl} label={`Figure for option ${opt.label}`} /> : null}
              </View>
            </Pressable>
          );
        })}
      </View>

      {practice && multi && !committed && !withdrawn ? (
        <Button label="Check answer" size="lg" fullWidth disabled={draft.length === 0 || disabled} onPress={() => onToggleLabel(draft)} />
      ) : null}

      {saved && !practice && !withdrawn && isAnswered(answer) ? (
        <View style={styles.saved} testID="answer-saved">
          <Icon name="checkmark-circle-outline" size={16} color="success" />
          <Text style={[typography.footnote, { color: colors.success }]}>Saved</Text>
        </View>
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
  option: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  bullet: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  saved: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  matchRow: { flexDirection: 'row', gap: 6 },
});
