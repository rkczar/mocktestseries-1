import type { ReviewQuestion } from '@mts/api-contracts';
import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Button, Icon, Segmented, Sheet, type IconName } from '@/components/ui';
import { useTheme, type Theme } from '@/theme';

type Status = ReviewQuestion['status'];
type Filter = 'ALL' | Status;

// Same wording as the website review legend (attempt-review.tsx).
export const REVIEW_STATUS_LABEL: Record<Status, string> = { CORRECT: 'Correct', INCORRECT: 'Incorrect', UNATTEMPTED: 'Not answered', WITHDRAWN: 'Withdrawn' };
const ICON: Record<Status, IconName> = { CORRECT: 'checkmark', INCORRECT: 'close', UNATTEMPTED: 'remove', WITHDRAWN: 'alert' };
const ORDER: Status[] = ['CORRECT', 'INCORRECT', 'UNATTEMPTED', 'WITHDRAWN'];

/** Website colours: solid green/red for correct/incorrect, outlined for not answered, dashed for withdrawn. */
function cellColors(t: Theme, s: Status) {
  const c = t.colors;
  if (s === 'CORRECT') return { bg: c.success, fg: 'successSoft', border: c.success } as const;
  if (s === 'INCORRECT') return { bg: c.danger, fg: 'dangerSoft', border: c.danger } as const;
  return { bg: c.card, fg: 'textMuted', border: c.borderStrong } as const;
}

/** Counts per status (withdrawn only when present), like the website ReviewLegend. */
export function ReviewLegend({ questions }: { questions: ReviewQuestion[] }) {
  const t = useTheme();
  const count = (s: Status) => questions.filter((q) => q.status === s).length;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: t.spacing.lg, rowGap: t.spacing.xs }} testID="review-legend">
      {ORDER.filter((s) => s !== 'WITHDRAWN' || count(s) > 0).map((s) => {
        const col = cellColors(t, s);
        return (
          <View key={s} style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.xs }}>
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: col.bg, borderWidth: 1, borderColor: col.border, borderStyle: s === 'WITHDRAWN' ? 'dashed' : 'solid' }} />
            <AppText variant="caption" color="textMuted">
              {REVIEW_STATUS_LABEL[s]} ({count(s)})
            </AppText>
          </View>
        );
      })}
    </View>
  );
}

/** Persistent bottom bar: Questions (opens the grid), Previous / "Question n of N" / Next. Sits below the content, never over it. */
export function ReviewNavBar({ index, total, onPrev, onNext, onOpenGrid }: { index: number; total: number; onPrev: () => void; onNext: () => void; onOpenGrid: () => void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      testID="review-nav"
      style={{
        borderTopWidth: 1,
        borderTopColor: t.colors.border,
        backgroundColor: t.colors.card,
        paddingTop: t.spacing.sm,
        paddingBottom: insets.bottom + t.spacing.sm,
        paddingLeft: insets.left + t.spacing.lg,
        paddingRight: insets.right + t.spacing.lg,
      }}>
      <View style={{ width: '100%', maxWidth: t.layout.maxContentWidth, alignSelf: 'center', gap: t.spacing.sm }}>
        <Button label="Questions" icon="grid-outline" variant="ghost" onPress={onOpenGrid} accessibilityHint="Opens the question navigator" testID="review-open-grid" />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm }}>
          <Button label="Previous" icon="chevron-back" variant="secondary" onPress={onPrev} disabled={index <= 0} accessibilityHint="Previous question" testID="review-prev" />
          <AppText variant="callout" weight="600" align="center" style={{ flex: 1, fontVariant: ['tabular-nums'] }} testID="review-position" accessibilityLiveRegion="polite">
            Question {index + 1} of {total}
          </AppText>
          <Button label="Next" icon="chevron-forward" onPress={onNext} disabled={index >= total - 1} accessibilityHint="Next question" testID="review-next" />
        </View>
      </View>
    </View>
  );
}

/** Question grid in a bottom sheet: status colour + icon + label per cell; the filter only narrows the grid. */
export function ReviewNavigator({ visible, onClose, questions, current, onSelect }: { visible: boolean; onClose: () => void; questions: ReviewQuestion[]; current: number; onSelect: (i: number) => void }) {
  const t = useTheme();
  const [filter, setFilter] = useState<Filter>('ALL');
  return (
    <Sheet visible={visible} onClose={onClose} title={`Questions · ${current + 1} / ${questions.length}`}>
      <ReviewLegend questions={questions} />
      <Segmented
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'ALL', label: 'All' },
          { value: 'INCORRECT', label: 'Incorrect' },
          { value: 'UNATTEMPTED', label: 'Skipped' },
          { value: 'CORRECT', label: 'Correct' },
        ]}
      />
      <ScrollView contentContainerStyle={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.spacing.sm, paddingVertical: t.spacing.xs }}>
        {questions.map((q, i) => {
          if (filter !== 'ALL' && q.status !== filter) return null;
          const col = cellColors(t, q.status);
          const here = i === current;
          return (
            <Pressable
              key={q.questionId}
              testID={`review-cell-${i + 1}`}
              accessibilityRole="button"
              accessibilityLabel={`Go to question ${i + 1}, ${REVIEW_STATUS_LABEL[q.status].toLowerCase()}${here ? ', current' : ''}`}
              accessibilityState={{ selected: here }}
              onPress={() => {
                onSelect(i);
                onClose();
              }}
              style={{
                width: 48,
                height: 48,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: t.radius.md,
                backgroundColor: col.bg,
                borderWidth: 1,
                borderColor: col.border,
                borderStyle: q.status === 'WITHDRAWN' ? 'dashed' : 'solid',
                ...(here ? { outlineColor: t.colors.text, outlineWidth: 2, outlineOffset: 1, outlineStyle: 'solid' as const } : {}),
              }}>
              <AppText variant="callout" color={col.fg} weight="600" style={{ fontVariant: ['tabular-nums'], textDecorationLine: q.status === 'WITHDRAWN' ? 'line-through' : 'none' }}>
                {i + 1}
              </AppText>
              <View style={{ position: 'absolute', top: 2, right: 2 }}>
                <Icon name={ICON[q.status]} size={10} color={col.fg} />
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
      {filter !== 'ALL' && !questions.some((q) => q.status === filter) ? (
        <AppText variant="callout" color="textMuted">
          No questions in this filter.
        </AppText>
      ) : null}
    </Sheet>
  );
}
