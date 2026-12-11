import type { ReportType } from '@mts/api-contracts';
import { useState } from 'react';
import { View } from 'react-native';

import { AppText, Button, Chip, Sheet, TextField, errorMessage } from '@/components/ui';
import { useConfig } from '@/features/data/hooks';
import { useTheme } from '@/theme';

import { useReportQuestion, useSetSaved } from './hooks';

/** Same choices and wording as the website ReportQuestionDialog. */
export const REPORT_TYPES: { value: ReportType; label: string }[] = [
  { value: 'WRONG_ANSWER', label: 'Wrong answer marked as correct' },
  { value: 'WRONG_QUESTION', label: "Wrong question (text/options don't make sense)" },
  { value: 'INCORRECT_EXPLANATION', label: 'Incorrect AI explanation' },
  { value: 'IMAGE_ISSUE', label: 'Image is missing or broken' },
  { value: 'OTHER', label: 'Other' },
];

/** Save / Saved toggle (web SaveQuestionButton): optimistic, rolls back on error. */
export function SaveButton({ questionId, initialSaved }: { questionId: string; initialSaved: boolean }) {
  const [saved, setSaved] = useState(initialSaved);
  const m = useSetSaved(questionId);
  const toggle = () => {
    const next = !saved;
    setSaved(next);
    m.mutate(next, { onError: () => setSaved(!next) });
  };
  return (
    <Button
      label={saved ? 'Saved' : 'Save'}
      icon={saved ? 'bookmark' : 'bookmark-outline'}
      variant={saved ? 'secondary' : 'ghost'}
      disabled={m.isPending}
      onPress={toggle}
      accessibilityHint={saved ? 'Removes this question from Saved Questions' : 'Adds this question to Saved Questions'}
      testID={`save-${questionId}`}
    />
  );
}

/** Report button + sheet (web ReportQuestionDialog flow). */
export function ReportButton({ questionId, attemptId }: { questionId: string; attemptId?: string }) {
  const t = useTheme();
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<ReportType>('OTHER');
  const [message, setMessage] = useState('');
  const m = useReportQuestion(questionId);
  const close = () => {
    setOpen(false);
    setType('OTHER');
    setMessage('');
    m.reset();
  };
  return (
    <>
      <Button label="Report" icon="flag-outline" variant="ghost" onPress={() => setOpen(true)} testID={`report-${questionId}`} />
      <Sheet visible={open} onClose={close} title="Report this question">
        {m.isSuccess ? (
          <View style={{ gap: t.spacing.md }}>
            <AppText variant="body" accessibilityLiveRegion="polite">
              Thanks — our team will review this question.
            </AppText>
            <Button label="Close" fullWidth onPress={close} />
          </View>
        ) : (
          <View style={{ gap: t.spacing.md }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.spacing.sm }}>
              {REPORT_TYPES.map((r) => (
                <Chip key={r.value} label={r.label} selected={type === r.value} onPress={() => setType(r.value)} />
              ))}
            </View>
            <TextField label="Details (optional)" value={message} onChangeText={setMessage} multiline maxLength={2000} placeholder="Tell us what's wrong" />
            {m.isError ? (
              <AppText variant="footnote" color="danger" accessibilityRole="alert">
                {errorMessage(m.error)}
              </AppText>
            ) : null}
            <Button label="Submit report" fullWidth loading={m.isPending} onPress={() => m.mutate({ reportType: type, message: message.trim() || undefined, attemptId })} testID="report-submit" />
          </View>
        )}
      </Sheet>
    </>
  );
}

/** Difficulty pill + Save + Report row, shown on every question like the web player header. */
export function QuestionActions({ questionId, attemptId, saved, difficulty }: { questionId: string; attemptId?: string; saved?: boolean; difficulty?: string }) {
  const t = useTheme();
  const savedOn = useConfig().data?.features?.savedQuestions !== false; // website setting via /config; missing = on
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: t.spacing.sm }}>
      {difficulty ? (
        <AppText variant="caption" weight="600" style={{ paddingHorizontal: t.spacing.sm, paddingVertical: 2, borderRadius: t.radius.pill, backgroundColor: t.colors.elevated }} accessibilityLabel={`Difficulty ${difficulty.toLowerCase()}`}>
          {difficulty}
        </AppText>
      ) : null}
      {savedOn ? <SaveButton key={questionId} questionId={questionId} initialSaved={!!saved} /> : null}
      <ReportButton questionId={questionId} attemptId={attemptId} />
    </View>
  );
}
