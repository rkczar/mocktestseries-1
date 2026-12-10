import type { EntitlementSummary } from '@mts/api-contracts';
import { router } from 'expo-router';
import { View } from 'react-native';

import { AppText, Badge, Card, Icon } from '@/components/ui';
import { fmtDate } from '@/lib/format';
import { useTheme } from '@/theme';

export function PremiumCard({ premium }: { premium: EntitlementSummary }) {
  const t = useTheme();
  const active = premium.plans.find((p) => p.source !== 'TRIAL') ?? premium.plans[0];
  const title = premium.hasFullAccess ? 'Premium active' : premium.trialEligible ? 'Free trial available' : 'Unlock all tests';
  const body = premium.hasFullAccess
    ? `${active?.name ?? 'Full access'}${active?.validUntil ? ` · valid till ${fmtDate(active.validUntil)}` : ''}`
    : premium.trialEligible
      ? 'Try every full mock and PYQ paper free for a limited time.'
      : 'Full mocks, all PYQs, detailed analysis and rank.';
  return (
    <Card onPress={() => router.push('/premium')} accessibilityLabel={`${title}. ${body}`} accessibilityHint="Opens premium plans" style={{ backgroundColor: premium.hasFullAccess ? t.colors.card : t.colors.premiumSoft, borderColor: premium.hasFullAccess ? t.colors.border : t.colors.premium }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.md }}>
        <View style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors[premium.hasFullAccess ? 'premiumSoft' : 'card'] }}>
          <Icon name={premium.hasFullAccess ? 'shield-checkmark' : 'diamond-outline'} size={24} color="premium" />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <View style={{ flexDirection: 'row', gap: t.spacing.sm, alignItems: 'center' }}>
            <AppText variant="headline">{title}</AppText>
            {active?.source === 'TRIAL' ? <Badge label="Trial" tone="premium" /> : premium.hasFullAccess ? <Badge label="Premium" tone="premium" /> : null}
          </View>
          <AppText variant="footnote" color="textMuted">
            {body}
          </AppText>
        </View>
        <Icon name="chevron-forward" size={18} color="textSubtle" />
      </View>
    </Card>
  );
}
