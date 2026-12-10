import { Alert, Platform, View } from 'react-native';

import { AppText, Badge, Button, Card, EmptyState, ErrorState, Icon, ListGroup, ListItem, Screen, SectionHeader, SkeletonList } from '@/components/ui';
import { useConfig, useEntitlements, usePlans } from '@/features/data/hooks';
import { fmtDate } from '@/lib/format';
import { serverNow } from '@/lib/server-clock';
import { useTheme } from '@/theme';

const SOURCE: Record<string, string> = { WEB: 'Website', APPLE: 'App Store', GOOGLE: 'Google Play', TRIAL: 'Free trial', ADMIN: 'Granted' };

export default function Premium() {
  const t = useTheme();
  const config = useConfig();
  const ent = useEntitlements();
  const plans = usePlans();
  const storeEnabled = config.data?.features.storePurchases ?? false;

  // iOS: only products sold through the App Store are shown (App Review 3.1.1). No web checkout inside the app.
  const visiblePlans = (plans.data?.plans ?? []).filter((p) => (Platform.OS === 'ios' ? !!p.storeProductIds.apple : true));

  const restore = async () => {
    const r = await ent.refetch();
    if (!storeEnabled) {
      Alert.alert(
        'Restore purchases',
        r.data?.hasFullAccess
          ? 'Your premium access is active on this account.'
          : 'Plans bought on mocktestseries.in unlock automatically when you sign in with the same account. In-app store purchases are coming soon.',
      );
      return;
    }
    // shortcut: store billing SDK not integrated yet; when it is, re-send owned receipts to POST /purchases/verify here.
    Alert.alert('Restore purchases', 'Store purchase restore is coming soon. Your account was refreshed.');
  };

  return (
    <Screen onRefresh={() => Promise.all([ent.refetch(), plans.refetch()])} refreshing={ent.isRefetching}>
      {ent.isPending ? (
        <SkeletonList rows={2} height={100} />
      ) : ent.isError ? (
        <ErrorState error={ent.error} onRetry={() => ent.refetch()} />
      ) : (
        <Card style={{ gap: t.spacing.sm, backgroundColor: ent.data.hasFullAccess ? t.colors.card : t.colors.premiumSoft, borderColor: ent.data.hasFullAccess ? t.colors.border : t.colors.premium }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.md }}>
            <View style={{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: ent.data.hasFullAccess ? t.colors.premiumSoft : t.colors.card }}>
              <Icon name={ent.data.hasFullAccess ? 'shield-checkmark' : 'diamond-outline'} size={26} color="premium" />
            </View>
            <View style={{ flex: 1 }}>
              {ent.data.hasFullAccess ? (
                <AppText variant="caption" color="textMuted">
                  Active membership
                </AppText>
              ) : null}
              <AppText variant="title2">{ent.data.hasFullAccess ? 'Premium is active' : 'You are on the free plan'}</AppText>
              <AppText variant="footnote" color="textMuted">
                {ent.data.hasFullAccess ? 'All full mocks, PYQs, analysis and ranks are unlocked.' : 'Free tests are open. Premium unlocks every paper and full analysis.'}
              </AppText>
            </View>
            {ent.data.hasFullAccess ? <Badge label="Active" tone="success" /> : null}
          </View>
          {!ent.data.hasFullAccess && ent.data.trialEligible && <Badge label="Free trial available" tone="premium" />}
        </Card>
      )}

      <SectionHeader title="Plans" />
      {plans.isPending ? (
        <SkeletonList rows={2} height={110} />
      ) : plans.isError ? (
        <ErrorState error={plans.error} onRetry={() => plans.refetch()} />
      ) : visiblePlans.length === 0 ? (
        <EmptyState icon="pricetags-outline" title="Plans coming soon" message="In-app plans will be available here shortly." />
      ) : (
        visiblePlans.map((p) => (
          <Card key={p.productId} style={{ gap: t.spacing.sm }}>
            <AppText variant="headline">{p.name}</AppText>
            {p.description ? (
              <AppText variant="subhead" color="textMuted">
                {p.description}
              </AppText>
            ) : null}
            <Button label={storeEnabled ? 'Coming soon' : 'In-app purchase coming soon'} disabled fullWidth variant="secondary" accessibilityHint="Store purchases are not available yet" />
          </Card>
        ))
      )}

      {ent.data && ent.data.plans.length > 0 && (
        <ListGroup title="Your purchases">
          {ent.data.plans.map((p) => (
            <ListItem
              key={`${p.productId}-${p.source}`}
              icon="receipt-outline"
              title={p.name}
              subtitle={`${SOURCE[p.source] ?? p.source} · ${p.validUntil ? `valid till ${fmtDate(p.validUntil)}` : 'no expiry'}`}
              right={!p.validUntil || Date.parse(p.validUntil) > serverNow() ? <Badge label="Active" tone="success" /> : <Badge label="Expired" />}
            />
          ))}
        </ListGroup>
      )}

      <Button label="Restore purchases" icon="refresh" variant="ghost" fullWidth onPress={restore} loading={ent.isRefetching} />
      <AppText variant="footnote" color="textMuted" align="center">
        Bought a plan on mocktestseries.in? It unlocks here automatically on the same account.
      </AppText>
    </Screen>
  );
}
