import type { TestCard } from '@mts/api-contracts';
import { Pressable, View } from 'react-native';

import { AppText, Card, Chip, Icon, TextField } from '@/components/ui';
import { useTheme } from '@/theme';

import {
  ANSWER_MODE_OPTIONS, COUNT_PRESETS, FORMAL_TIME_MODES, MAX_CUSTOM_DURATION_MINUTES, MAX_SUBJECT_TEST_QUESTIONS, PRACTICE_TIME_MODES,
  TIME_MODE_LABELS, timeHint, type SetupState,
} from './test-setup';

function Choice({ label, hint, selected, onPress }: { label: string; hint: string; selected: boolean; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={label}
      accessibilityHint={hint}
      style={{ flexDirection: 'row', gap: t.spacing.sm, minHeight: t.layout.minTouch, paddingVertical: t.spacing.xs, alignItems: 'flex-start' }}>
      <Icon name={selected ? 'radio-button-on' : 'radio-button-off'} color={selected ? 'primary' : 'textMuted'} />
      <View style={{ flex: 1 }}>
        <AppText variant="subhead" weight="600">
          {label}
        </AppText>
        <AppText variant="footnote" color="textMuted">
          {hint}
        </AppText>
      </View>
    </Pressable>
  );
}

/** Pre-test setup (website test-mode-fields.tsx): answer review mode first; Exam Mode then asks for a duration. */
export function AttemptSetup({ test, setup, onChange, configurable, topicSelected }: {
  test: TestCard; setup: SetupState; onChange: (s: SetupState) => void; configurable: boolean; topicSelected: boolean;
}) {
  const t = useTheme();
  const subject = test.kind === 'SUBJECT';
  const set = (p: Partial<SetupState>) => onChange({ ...setup, ...p });
  const n = Number(setup.count);
  const questionCount = subject ? (Number.isInteger(n) && n > 0 ? n : 0) : test.questionCount;

  return (
    <Card style={{ gap: t.spacing.md }}>
      {subject ? (
        <View style={{ gap: t.spacing.sm }}>
          <AppText variant="headline" accessibilityRole="header">
            Question Count
          </AppText>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.spacing.sm }}>
            {COUNT_PRESETS.map((p) => (
              <Chip key={p} label={String(p)} selected={setup.count === String(p)} onPress={() => set({ count: String(p) })} />
            ))}
          </View>
          <TextField
            label={`Custom (1–${MAX_SUBJECT_TEST_QUESTIONS})`}
            keyboardType="number-pad"
            value={setup.count}
            maxLength={3}
            onChangeText={(v) => set({ count: v.replace(/[^0-9]/g, '') })}
          />
          {!topicSelected && test.questionCount > 0 && questionCount > test.questionCount ? (
            <AppText variant="footnote" color="textMuted">
              Only {test.questionCount} questions are available. The test will use {test.questionCount}.
            </AppText>
          ) : null}
        </View>
      ) : null}

      {configurable ? (
        <>
          <View style={{ gap: t.spacing.xs }} accessibilityRole="radiogroup">
            <AppText variant="headline" accessibilityRole="header">
              How do you want to review answers?
            </AppText>
            {ANSWER_MODE_OPTIONS.map((m) => (
              <Choice key={m.value} label={m.label} hint={m.hint} selected={setup.answerMode === m.value} onPress={() => set({ answerMode: m.value })} />
            ))}
          </View>
          {setup.answerMode === 'EXAM' ? (
            <View style={{ gap: t.spacing.xs }} accessibilityRole="radiogroup">
              <AppText variant="headline" accessibilityRole="header">
                Choose test duration
              </AppText>
              {(subject ? PRACTICE_TIME_MODES : FORMAL_TIME_MODES).map((m) => (
                <Choice key={m} label={TIME_MODE_LABELS[m]} hint={timeHint(m, questionCount, test.durationMinutes)} selected={setup.durationMode === m} onPress={() => set({ durationMode: m })} />
              ))}
              {setup.durationMode === 'CUSTOM' ? (
                <TextField
                  label={`Minutes total (1–${MAX_CUSTOM_DURATION_MINUTES})`}
                  keyboardType="number-pad"
                  value={setup.customMinutes}
                  maxLength={3}
                  onChangeText={(v) => set({ customMinutes: v.replace(/[^0-9]/g, '') })}
                />
              ) : null}
            </View>
          ) : null}
          <AppText variant="footnote" color="textMuted">
            {setup.answerMode === 'PRACTICE'
              ? 'Select an option to check your answer. Once checked, that answer is locked. You then see the correct answer and explanation before moving on. There is no time limit.'
              : 'The timer starts when you press Start Test and cannot be paused. The test auto-submits when time runs out. Answers and explanations are shown in Review after the test.'}
          </AppText>
        </>
      ) : null}
    </Card>
  );
}
