import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/theme';

import type { PaletteStatus, RejectedAnswer } from '../engine';

interface Props {
  visible: boolean;
  counts: Record<PaletteStatus, number>;
  pendingCount: number;
  online: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function SubmitSheet({ visible, counts, pendingCount, online, onCancel, onConfirm }: Props) {
  const { colors, spacing, radius, typography } = useTheme();
  const answered = counts.answered + counts['answered-marked'];
  const scored = Object.values(counts).reduce((a, b) => a + b, 0) - counts.withdrawn;
  const rows: [string, number][] = [
    ['Answered', answered],
    ['Not answered', counts['not-answered'] + counts['not-visited'] + counts.marked],
    ['Marked for review', counts.marked + counts['answered-marked']],
    ['Not visited', counts['not-visited']],
  ];
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onCancel}>
      <View style={[styles.scrim, { backgroundColor: colors.overlay }]}>
        <View style={{ backgroundColor: colors.card, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, padding: spacing.xl, gap: spacing.md }}>
          <Text style={[typography.title2, { color: colors.text }]} accessibilityRole="header">
            Submit test?
          </Text>
          <Text style={[typography.body, { color: colors.textMuted }]}>
            You have answered {answered} of {scored} questions.{counts.withdrawn ? ` ${counts.withdrawn} withdrawn question(s) are not scored.` : ''}
          </Text>
          {rows.map(([label, n]) => (
            <View key={label} style={styles.row}>
              <Text style={[typography.body, { color: colors.text }]}>{label}</Text>
              <Text style={[typography.headline, { color: colors.text }]}>{n}</Text>
            </View>
          ))}
          {pendingCount > 0 ? (
            <View accessibilityRole="alert" style={{ backgroundColor: colors.warningSoft, borderRadius: radius.md, padding: spacing.md }}>
              <Text style={[typography.subhead, { color: colors.warning }]}>
                {pendingCount} answer(s) are not saved yet{online ? '' : ' because you are offline'}. They will be sent with your submission; keep the app open until it is confirmed.
              </Text>
            </View>
          ) : null}
          <View style={[styles.row, { gap: spacing.md }]}>
            <Pressable accessibilityRole="button" onPress={onCancel} style={[styles.btn, { borderColor: colors.border, borderRadius: radius.md }]}>
              <Text style={[typography.headline, { color: colors.text }]}>Keep answering</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              testID="confirm-submit"
              onPress={onConfirm}
              style={[styles.btn, { backgroundColor: colors.primary, borderColor: colors.primary, borderRadius: radius.md }]}>
              <Text style={[typography.headline, { color: colors.onPrimary }]}>Submit</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

/** Full-screen state: submitting / time up / other device / maintenance / load failure / unsaved-answers notice. */
export function StatusScreen({
  title,
  body,
  rejected,
  numberOf,
  action,
  secondary,
}: {
  title: string;
  body: string;
  rejected?: RejectedAnswer[];
  numberOf?: (questionId: string) => number;
  action?: { label: string; onPress: () => void };
  secondary?: { label: string; onPress: () => void };
}) {
  const { colors, spacing, radius, typography } = useTheme();
  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: spacing.xl, gap: spacing.lg }}>
      <Text style={[typography.title1, { color: colors.text }]} accessibilityRole="header">
        {title}
      </Text>
      <Text style={[typography.body, { color: colors.textMuted }]} accessibilityLiveRegion="polite">
        {body}
      </Text>
      {rejected?.length ? (
        <View style={{ backgroundColor: colors.dangerSoft, borderRadius: radius.md, padding: spacing.md, gap: spacing.xs }}>
          <Text style={[typography.headline, { color: colors.danger }]}>Answers the server did not accept</Text>
          {rejected.map((r, i) => (
            <Text key={i} style={[typography.subhead, { color: colors.text }]}>
              Question {numberOf?.(r.change.questionId) || '?'}: {r.change.selectedLabels?.join(', ') || r.change.selected || 'cleared'} ({rejectReason(r.code)})
            </Text>
          ))}
        </View>
      ) : null}
      {action ? (
        <Pressable accessibilityRole="button" onPress={action.onPress} style={[styles.btn, { backgroundColor: colors.primary, borderColor: colors.primary, borderRadius: radius.md, flex: 0 }]}>
          <Text style={[typography.headline, { color: colors.onPrimary }]}>{action.label}</Text>
        </Pressable>
      ) : null}
      {secondary ? (
        <Pressable accessibilityRole="button" onPress={secondary.onPress} style={[styles.btn, { borderColor: colors.border, borderRadius: radius.md, flex: 0 }]}>
          <Text style={[typography.headline, { color: colors.text }]}>{secondary.label}</Text>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

function rejectReason(code: string): string {
  switch (code) {
    case 'EXPIRED':
      return 'time was already up';
    case 'ALREADY_SUBMITTED':
      return 'the test was already submitted';
    case 'OTHER_DEVICE':
      return 'the test is open on another device';
    default:
      return code.toLowerCase().replace(/_/g, ' ');
  }
}

const styles = StyleSheet.create({
  scrim: { flex: 1, justifyContent: 'flex-end' },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  btn: { flex: 1, minHeight: 52, alignItems: 'center', justifyContent: 'center', borderWidth: 1, paddingHorizontal: 16 },
});
