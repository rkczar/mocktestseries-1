import type { SavedQuestionItem } from '@mts/api-contracts';
import { Stack, router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { RichHtml } from '@/components/rich-html';
import { AppText, Button, Card, Chip, EmptyState, ErrorState, Icon, Screen, SkeletonList } from '@/components/ui';
import { useExams } from '@/features/data/hooks';
import { renderedText } from '@/features/results/rich-text';
import { useSavedQuestions } from '@/features/study/hooks';
import { ReportButton, SaveButton } from '@/features/study/question-actions';
import { useTheme } from '@/theme';

/** Website Saved Questions: answer key + explanation only when the server marks it revealed. */
function SavedCard({ q }: { q: SavedQuestionItem }) {
  const t = useTheme();
  const meta = [q.examName, q.subjectName, q.topicName].filter(Boolean).join(' · ');
  return (
    <Card style={{ gap: t.spacing.md }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: t.spacing.sm }}>
        <AppText variant="caption" color="textMuted" style={{ flex: 1 }}>
          {meta}
        </AppText>
        <AppText variant="caption" color="textMuted">
          {q.code}
        </AppText>
      </View>
      {q.lockReason === 'PREMIUM_LOCKED' ? (
        <View style={{ gap: t.spacing.sm }}>
          <View style={{ flexDirection: 'row', gap: t.spacing.sm }}>
            <Icon name="lock-closed-outline" size={18} color="primary" />
            <AppText variant="subhead" color="textMuted" style={{ flex: 1 }}>
              This question is from a Premium test. Upgrade to Premium to view it with its answer and explanation.
            </AppText>
          </View>
          <Button label="See Premium" variant="secondary" onPress={() => router.push('/premium')} />
        </View>
      ) : (
        <>
          <RichHtml html={q.rich?.textHtml} text={q.text} />
          <View style={{ gap: t.spacing.xs }}>
            {q.options.map((o) => (
              <View
                key={o.label}
                accessible
                accessibilityLabel={`Option ${o.label}${o.isCorrect ? ', correct answer' : ''}`}
                style={{ flexDirection: 'row', gap: t.spacing.sm, padding: t.spacing.sm, borderRadius: t.radius.md, borderWidth: 1, borderColor: o.isCorrect ? t.colors.success : t.colors.border, backgroundColor: o.isCorrect ? t.colors.successSoft : t.colors.card }}>
                <AppText variant="callout" weight="700">
                  {o.label}.
                </AppText>
                <View style={{ flex: 1 }}>
                  <RichHtml html={q.rich?.optionHtml[o.label]} text={o.text} />
                </View>
                {o.isCorrect ? <Icon name="checkmark-circle" color="success" /> : null}
              </View>
            ))}
          </View>
          {q.answerRevealed ? (
            q.explanation?.body ? (
              <View style={{ gap: t.spacing.xs, padding: t.spacing.md, borderRadius: t.radius.md, backgroundColor: t.colors.infoSoft }}>
                <AppText variant="callout" color="info" weight="600">
                  Explanation
                </AppText>
                <RichHtml html={q.explanation.body.format === 'RICH_V1' ? q.explanation.body.html : null} text={renderedText(q.explanation.body)} />
              </View>
            ) : null
          ) : (
            <AppText variant="footnote" color="textMuted">
              {q.lockReason === 'IN_PROGRESS' ? 'Answer unlocks after you submit the test.' : q.lockReason === 'RESULT_HELD' ? 'Answer unlocks when the result is released.' : 'Answer not available for this question.'}
            </AppText>
          )}
        </>
      )}
      <View style={{ flexDirection: 'row', gap: t.spacing.sm }}>
        <SaveButton questionId={q.id} initialSaved />
        {q.lockReason === 'PREMIUM_LOCKED' ? null : <ReportButton questionId={q.id} />}
      </View>
    </Card>
  );
}

export default function SavedQuestions() {
  const t = useTheme();
  const enrolled = (useExams().data?.exams ?? []).filter((e) => e.enrolled);
  const [examId, setExamId] = useState<string | null>(null);
  const q = useSavedQuestions(examId);
  const list = q.data?.questions ?? [];
  return (
    <>
      <Stack.Screen options={{ title: 'Saved questions' }} />
      <Screen onRefresh={() => q.refetch()} refreshing={q.isRefetching}>
        <AppText variant="subhead" color="textMuted">
          Questions you bookmarked for later review.
        </AppText>
        {enrolled.length > 1 ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.spacing.sm }}>
            <Chip label="All exams" selected={!examId} onPress={() => setExamId(null)} />
            {enrolled.map((e) => (
              <Chip key={e.id} label={e.shortName ?? e.name} selected={examId === e.id} onPress={() => setExamId(e.id)} />
            ))}
          </View>
        ) : null}
        {q.isPending ? (
          <SkeletonList rows={3} height={200} />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : list.length === 0 ? (
          <EmptyState icon="bookmark-outline" title="No saved questions yet" message="Tap Save on any question in a test or review to keep it here." />
        ) : (
          list.map((x) => <SavedCard key={x.id} q={x} />)
        )}
      </Screen>
    </>
  );
}
