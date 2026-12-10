import { Pressable, View } from 'react-native';
import type { ReactNode } from 'react';

import { useTheme, type ColorTokens } from '@/theme';

import { Icon, type IconName } from './icon';
import { AppText } from './text';

export function ListItem({ title, subtitle, icon, iconColor = 'textMuted', right, onPress, destructive, accessibilityHint, selected, chevron = !!onPress }: {
  title: string;
  subtitle?: string | null;
  icon?: IconName;
  iconColor?: keyof ColorTokens;
  right?: ReactNode;
  onPress?: () => void;
  destructive?: boolean;
  accessibilityHint?: string;
  /** Radio-style rows (theme picker): screen readers announce "selected". */
  selected?: boolean;
  chevron?: boolean;
}) {
  const t = useTheme();
  const content = (
    <>
      {icon && <Icon name={icon} size={22} color={destructive ? 'danger' : iconColor} />}
      <View style={{ flex: 1, gap: 2 }}>
        <AppText variant="body" color={destructive ? 'danger' : 'text'}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="footnote" color="textMuted">
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {right}
      {chevron && <Icon name="chevron-forward" size={18} color="textSubtle" />}
    </>
  );
  const style = { flexDirection: 'row' as const, alignItems: 'center' as const, gap: t.spacing.md, minHeight: 52, paddingVertical: t.spacing.sm, paddingHorizontal: t.spacing.lg };
  // A row holding its own control (Switch, Remove) must not merge it away from VoiceOver/TalkBack.
  if (!onPress) return <View style={style} accessible={!right} accessibilityLabel={[title, subtitle].filter(Boolean).join(', ')}>{content}</View>;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={[title, subtitle].filter(Boolean).join(', ')}
      accessibilityHint={accessibilityHint}
      accessibilityState={selected === undefined ? undefined : { selected }}
      style={({ pressed }) => [style, pressed && { backgroundColor: t.colors.elevated }]}>
      {content}
    </Pressable>
  );
}

/** Grouped list container (iOS inset-grouped / Material list card). */
export function ListGroup({ children, title }: { children: ReactNode; title?: string }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.spacing.sm }}>
      {title && (
        <AppText variant="caption" color="textMuted" style={{ paddingHorizontal: t.spacing.xs, textTransform: 'uppercase' }} accessibilityRole="header">
          {title}
        </AppText>
      )}
      <View style={{ backgroundColor: t.colors.card, borderRadius: t.radius.lg, borderWidth: 1, borderColor: t.colors.border, overflow: 'hidden' }}>{children}</View>
    </View>
  );
}
