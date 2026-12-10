import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/ui';
import { useTheme } from '@/theme';

import type { EngineSnapshot } from '../engine';
import { formatRemaining } from '../use-cbt-engine';
import type { Lang } from './question-view';

interface HeaderProps {
  title: string;
  remaining: number | null;
  level: 'normal' | 'warning' | 'danger';
  bilingual: boolean;
  lang: Lang;
  onLang: (l: Lang) => void;
  onPalette?: () => void;
  /** Answered (incl. answered & marked) / total, shown on the palette opener. */
  answered: number;
  total: number;
  onSubmit: () => void;
}

export function ExamHeader({ title, remaining, level, bilingual, lang, onLang, onPalette, answered, total, onSubmit }: HeaderProps) {
  const { colors, spacing, radius, typography } = useTheme();
  const timerBg = level === 'danger' ? colors.danger : level === 'warning' ? colors.warningSoft : colors.elevated;
  const timerFgKey = level === 'danger' ? 'onPrimary' : level === 'warning' ? 'warning' : 'text';
  const timerFg = colors[timerFgKey];
  const pill = [styles.chip, { borderRadius: radius.pill, paddingHorizontal: spacing.md }];
  return (
    <View style={[styles.header, { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderColor: colors.border, backgroundColor: colors.surface }]}>
      <Text numberOfLines={1} style={[typography.callout, { color: colors.text, flex: 1 }]}>
        {title}
      </Text>
      {remaining != null ? (
        <View
          accessible
          accessibilityRole="timer"
          accessibilityLabel={`Time remaining ${formatRemaining(remaining)}`}
          style={[pill, styles.inline, { backgroundColor: timerBg, borderColor: timerBg }]}>
          <Icon name="time-outline" size={16} color={timerFgKey} />
          <Text testID="cbt-timer" style={[typography.mono, { color: timerFg }]}>
            {formatRemaining(remaining)}
          </Text>
        </View>
      ) : null}
      {bilingual ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={lang === 'en' ? 'Switch to Hindi' : 'Switch to English'}
          onPress={() => onLang(lang === 'en' ? 'hi' : 'en')}
          style={[pill, { borderColor: colors.borderStrong }]}>
          <Text style={[typography.callout, { color: colors.text }]}>{lang === 'en' ? 'EN' : 'हिं'}</Text>
        </Pressable>
      ) : null}
      {onPalette ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open question palette, ${answered} of ${total} answered`}
          onPress={onPalette}
          style={[pill, styles.inline, { borderColor: colors.borderStrong }]}>
          <Icon name="grid-outline" size={16} color="text" />
          <Text style={[typography.callout, { color: colors.text, fontVariant: ['tabular-nums'] }]}>
            {answered}/{total}
          </Text>
        </Pressable>
      ) : null}
      <Pressable accessibilityRole="button" onPress={onSubmit} style={[pill, { backgroundColor: colors.primarySoft, borderColor: colors.primarySoft }]}>
        <Text style={[typography.callout, { color: colors.onPrimarySoft, fontWeight: '600' }]}>Submit</Text>
      </Pressable>
    </View>
  );
}

/** Save status + offline / maintenance / rejected notices. Never hides that answers are unsaved. */
export function SyncBanner({ s, timeUnconfirmed = false }: { s: EngineSnapshot; timeUnconfirmed?: boolean }) {
  const { colors, spacing, typography } = useTheme();
  let text: string;
  let tone: 'ok' | 'warn' | 'bad';
  if (timeUnconfirmed) {
    const status = !s.online ? ` You are offline; ${s.pendingCount} answer(s) not yet saved.` : s.pendingCount ? ` ${s.pendingCount} answer(s) not yet saved.` : '';
    text = `Time may be up. Confirming with the server; answers count only if time was left.${status}`;
    tone = 'warn';
  } else if (s.maintenance) {
    text = `Server maintenance. Keep answering; ${s.pendingCount} answer(s) will be saved when it is back.`;
    tone = 'warn';
  } else if (!s.online) {
    text = `You are offline. Keep answering. ${s.pendingCount} answer(s) not yet saved.`;
    tone = 'warn';
  } else if (s.pendingCount > 0) {
    text = s.syncing ? `Saving ${s.pendingCount} answer(s)…` : `${s.pendingCount} answer(s) not yet saved. Retrying…`;
    tone = s.syncing ? 'ok' : 'warn';
  } else {
    text = 'All answers saved';
    tone = 'ok';
  }
  const bg = tone === 'ok' ? colors.surface : colors.warningSoft;
  const fg = tone === 'ok' ? colors.textMuted : colors.warning;
  return (
    <View>
      <View testID="sync-status" accessibilityLiveRegion="polite" style={{ backgroundColor: bg, paddingHorizontal: spacing.lg, paddingVertical: spacing.xs }}>
        <Text style={[typography.footnote, { color: fg }]}>{text}</Text>
      </View>
      {s.rejected.length ? (
        <View accessibilityRole="alert" style={{ backgroundColor: colors.dangerSoft, paddingHorizontal: spacing.lg, paddingVertical: spacing.xs }}>
          <Text style={[typography.footnote, { color: colors.danger }]}>
            {s.rejected.length} answer change(s) were not accepted by the server (for example, made after time was up). They are listed on the submit screen.
          </Text>
        </View>
      ) : null}
    </View>
  );
}

export function SectionTabs({ sections, active, onSelect }: { sections: { name: string; first: number }[]; active: string | null; onSelect: (index: number) => void }) {
  const { colors, spacing, radius, typography } = useTheme();
  if (sections.length < 2) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm }}>
      {sections.map((sec) => {
        const on = sec.name === active;
        return (
          <Pressable
            key={sec.name}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            onPress={() => onSelect(sec.first)}
            style={{ minHeight: 36, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radius.pill, backgroundColor: on ? colors.primarySoft : colors.elevated }}>
            <Text style={[typography.callout, { color: on ? colors.onPrimarySoft : colors.text }]}>{sec.name}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  chip: { minHeight: 44, justifyContent: 'center', borderWidth: 1 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 4 },
});
