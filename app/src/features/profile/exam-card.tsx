import type { ExamSummary } from '@mts/api-contracts';
import { Pressable, View } from 'react-native';

import { AppText, Icon } from '@/components/ui';
import { fmtDate } from '@/lib/format';
import { useTheme } from '@/theme';

export type ExamCardState = 'active' | 'enrolled' | 'available';

export const examDateLine = (e: ExamSummary) => (e.examDate ? `Exam date: ${fmtDate(e.examDate)}` : e.examDateNote);

/** Stitch "Choose your exam" card. The whole card is the single touch target; the right-side action is visual only. */
export function ExamCard({ exam, state, onPress, disabled }: { exam: ExamSummary; state: ExamCardState; onPress: () => void; disabled?: boolean }) {
  const t = useTheme();
  const c = t.colors;
  const active = state === 'active';
  const date = examDateLine(exam);
  const action = state === 'enrolled' ? 'Switch' : state === 'available' ? 'Enroll' : null;
  const label = [exam.name, date, active ? 'Active exam' : null].filter(Boolean).join(', ');

  return (
    <Pressable
      onPress={active ? undefined : onPress}
      disabled={active || disabled}
      accessibilityRole={active ? undefined : 'button'}
      accessibilityLabel={action ? `${action === 'Enroll' ? 'Enroll in' : 'Switch to'} ${exam.name}${date ? `, ${date}` : ''}` : label}
      accessibilityHint={state === 'available' ? 'Enrolls and makes this your active exam' : state === 'enrolled' ? 'Makes this your active exam' : undefined}
      accessibilityState={{ selected: active, disabled: !!disabled && !active }}
      style={({ pressed }) => [
        {
          flexDirection: 'row',
          alignItems: 'center',
          gap: t.spacing.md,
          minHeight: 72,
          // border grows 1 -> 2 when active; padding compensates so text does not shift
          padding: t.spacing.lg - (active ? 2 : 1),
          borderRadius: t.radius.lg,
          backgroundColor: active ? c.primarySoft : c.card,
          opacity: pressed ? 0.85 : 1,
          borderWidth: active ? 2 : 1,
          borderColor: active ? c.primary : c.border,
          ...(active ? null : t.elevation(1)),
        },
      ]}>
      <View style={{ flex: 1, gap: t.spacing.xs }}>
        <AppText variant="headline" color={active ? 'onPrimarySoft' : 'text'}>
          {exam.name}
        </AppText>
        {date ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.xs }}>
            <Icon name="calendar-outline" size={16} color={active ? 'onPrimarySoft' : 'textMuted'} />
            <AppText variant="footnote" color={active ? 'onPrimarySoft' : 'textMuted'} style={{ flexShrink: 1, fontVariant: ['tabular-nums'] }}>
              {date}
            </AppText>
          </View>
        ) : null}
      </View>
      {active ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.xs, backgroundColor: c.primary, borderRadius: t.radius.pill, paddingHorizontal: t.spacing.md, paddingVertical: t.spacing.xs }}>
          <Icon name="checkmark-circle-outline" size={16} color="onPrimary" />
          <AppText variant="caption" color="onPrimary" weight="600">
            Active
          </AppText>
        </View>
      ) : state === 'available' ? (
        <View style={{ backgroundColor: c.primarySoft, borderRadius: t.radius.md, paddingHorizontal: t.spacing.lg, minHeight: 44, justifyContent: 'center' }}>
          <AppText variant="callout" color="onPrimarySoft" weight="600">
            Enroll
          </AppText>
        </View>
      ) : (
        <AppText variant="callout" color="primary" weight="600" style={{ paddingHorizontal: t.spacing.sm }}>
          Switch
        </AppText>
      )}
    </Pressable>
  );
}
