import type { AskAiResponse, ReviewQuestion } from '@mts/api-contracts';
import { useMutation } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { memo } from 'react';
import { View } from 'react-native';

import { AppText, Badge, Button, Card, Icon, errorMessage, type Tone } from '@/components/ui';
import { apiFetch } from '@/lib/api';
import { useTheme } from '@/theme';

const STATUS: Record<ReviewQuestion['status'], { label: string; tone: Tone }> = {
  CORRECT: { label: 'Correct', tone: 'success' },
  INCORRECT: { label: 'Incorrect', tone: 'danger' },
  UNATTEMPTED: { label: 'Not attempted', tone: 'neutral' },
  WITHDRAWN: { label: 'Withdrawn', tone: 'warning' },
};

export const ReviewQuestionCard = memo(function ReviewQuestionCard({ q, attemptId, askAi }: { q: ReviewQuestion; attemptId: string; askAi: boolean }) {
  const t = useTheme();
  const correct = new Set(q.correctLabels ?? [q.correctLabel]);
  const chosen = new Set(q.selectedLabels ?? (q.selected ? [q.selected] : []));
  const ai = useMutation({ mutationFn: () => apiFetch<AskAiResponse>('/ai/explain', { method: 'POST', body: { attemptId, questionId: q.questionId } }) });

  return (
    <Card style={{ gap: t.spacing.md }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <AppText variant="caption" color="textMuted">
          Q{q.index + 1}
          {q.section ? ` · ${q.section}` : ''}
        </AppText>
        <Badge label={STATUS[q.status].label} tone={STATUS[q.status].tone} />
      </View>
      <AppText variant="question" selectable>
        {q.text}
      </AppText>
      {q.imageUrl ? <Image source={q.imageUrl} style={{ width: '100%', aspectRatio: 16 / 9 }} contentFit="contain" accessibilityLabel="Question figure" /> : null}
      <View style={{ gap: t.spacing.sm }}>
        {q.options.map((o) => {
          const isCorrect = correct.has(o.label);
          const isChosen = chosen.has(o.label);
          const bg = isCorrect ? t.colors.successSoft : isChosen ? t.colors.dangerSoft : t.colors.card;
          const border = isCorrect ? t.colors.success : isChosen ? t.colors.danger : t.colors.border;
          return (
            <View
              key={o.label}
              accessible
              accessibilityLabel={`Option ${o.label}: ${o.text}${isCorrect ? ', correct answer' : ''}${isChosen ? ', your answer' : ''}`}
              style={{ flexDirection: 'row', gap: t.spacing.md, padding: t.spacing.md, borderRadius: t.radius.md, borderWidth: 1, borderColor: border, backgroundColor: bg }}>
              <AppText variant="callout" weight="700" color={isCorrect ? 'success' : isChosen ? 'danger' : 'textMuted'}>
                {o.label}
              </AppText>
              <View style={{ flex: 1, gap: t.spacing.xs }}>
                <AppText variant="question">{o.text}</AppText>
                {o.imageUrl ? <Image source={o.imageUrl} style={{ width: '100%', aspectRatio: 2 }} contentFit="contain" accessibilityLabel={`Option ${o.label} figure`} /> : null}
              </View>
              {isCorrect ? <Icon name="checkmark-circle" color="success" /> : isChosen ? <Icon name="close-circle" color="danger" /> : null}
            </View>
          );
        })}
      </View>
      {q.explanation ? (
        <View style={{ gap: t.spacing.xs, padding: t.spacing.md, borderRadius: t.radius.md, backgroundColor: t.colors.infoSoft }}>
          <AppText variant="caption" color="info" weight="700">
            EXPLANATION
          </AppText>
          <AppText variant="question" selectable>
            {q.explanation}
          </AppText>
        </View>
      ) : null}
      {askAi && q.status !== 'WITHDRAWN' ? (
        ai.data ? (
          <View style={{ gap: t.spacing.xs, padding: t.spacing.md, borderRadius: t.radius.md, backgroundColor: t.colors.primarySoft }} accessibilityLiveRegion="polite">
            <AppText variant="caption" color="onPrimarySoft" weight="700">
              AI EXPLANATION
            </AppText>
            <AppText variant="question" selectable>
              {ai.data.answer}
            </AppText>
            {ai.data.remainingToday != null && (
              <AppText variant="caption" color="textMuted">
                {ai.data.remainingToday} AI explanations left today
              </AppText>
            )}
          </View>
        ) : (
          <>
            <Button label="Ask AI to explain" icon="sparkles-outline" variant="secondary" loading={ai.isPending} onPress={() => ai.mutate()} />
            {ai.isError && (
              <AppText variant="footnote" color="danger" accessibilityRole="alert">
                {errorMessage(ai.error)}
              </AppText>
            )}
          </>
        )
      ) : null}
    </Card>
  );
});
