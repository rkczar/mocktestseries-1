import { router } from 'expo-router';
import { Alert, Platform, View } from 'react-native';

import { AppText, Badge, Button, Card, EmptyState, ErrorState, errorMessage, Icon, ListGroup, ListItem, Screen, SectionHeader, SkeletonList } from '@/components/ui';
import { useActiveExamId, useConfig, useEntitlements, usePlans, useStartTrial } from '@/features/data/hooks';
import { storeSku, useStoreBilling } from '@/features/purchases/store-billing';
import { fmtDate } from '@/lib/format';
import { serverNow } from '@/lib/server-clock';
import { useTheme } from '@/theme';

const SOURCE: Record<string, string> = { WEB: 'Website', APPLE: 'App Store', GOOGLE: 'Google Play', TRIAL: 'Free trial', ADMIN: 'Granted' };

export default function Premium() {
  const t = useTheme();
  const config = useConfig();
  const ent = useEntitlements();
  const plans = usePlans();
  const examId = useActiveExamId();
  const trial = useStartTrial();
  const storeEnabled = config.data?.features.storePurchases ?? false;

  // iOS: only products sold through the App Store are shown (App Review 3.1.1). No web checkout inside the app.
  const visiblePlans = (plans.data?.plans ?? []).filter((p) => (Platform.OS === 'ios' ? !!p.storeProductIds.apple : true));
  const billing = useStoreBilling(visiblePlans, storeEnabled);
  const status = billing.state;

  const restore = async () => {
    const r = await ent.refetch();
    if (!storeEnabled) {
      Alert.alert(
        'Restore purchases',
        r.data?.hasFullAccess
          ? 'Your premium access is active on this account.'
          : Platform.OS === 'ios'
            ? 'No active plan was found on this account.'
            : 'Plans bought on mocktestseries.in unlock automatically when you sign in with the same account. In-app store purchases are coming soon.',
      );
      return;
    }
    try {
      const res = await billing.restore();
      const failed = res?.results.filter((x) => !x.ok) ?? [];
      Alert.alert(
        'Restore purchases',
        failed.length
          ? `Some purchases could not be restored: ${failed.map((x) => x.message).join(' ')}`
          : res?.entitlements.hasFullAccess
            ? 'Your premium access is active on this account.'
            : 'No store purchases were found for this account.',
      );
    } catch (e) {
      Alert.alert('Restore purchases', errorMessage(e));
    }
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
          {!ent.data.hasFullAccess && ent.data.trialEligible && (
            <>
              <Button label="Start free trial" fullWidth loading={trial.isPending} onPress={() => trial.mutate(examId)} accessibilityHint="Starts your free trial for the active exam" />
              {trial.isError && (
                <AppText variant="footnote" color="danger" accessibilityRole="alert">
                  {errorMessage(trial.error)}
                </AppText>
              )}
            </>
          )}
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
            {storeEnabled && storeSku(p) && billing.prices[storeSku(p)!] ? (
              <Button
                label={`Buy for ${billing.prices[storeSku(p)!]}`}
                fullWidth
                loading={status.kind === 'buying' && status.productId === p.productId}
                disabled={status.kind === 'buying'}
                onPress={() => void billing.buy(p)}
                accessibilityHint={`Buys ${p.name} through ${Platform.OS === 'ios' ? 'the App Store' : 'Google Play'}`}
              />
            ) : (
              <Button label="In-app purchase coming soon" disabled fullWidth variant="secondary" accessibilityHint="Store purchases are not available yet" />
            )}
          </Card>
        ))
      )}

      {status.kind === 'pending' || status.kind === 'cancelled' || status.kind === 'success' || status.kind === 'error' ? (
        <AppText variant="footnote" color={status.kind === 'error' ? 'danger' : 'textMuted'} align="center" accessibilityRole="alert">
          {status.kind === 'pending'
            ? 'Payment pending. Premium unlocks as soon as the store confirms it.'
            : status.kind === 'cancelled'
              ? 'Purchase cancelled. You were not charged.'
              : status.kind === 'success'
                ? 'Purchase confirmed. Premium is unlocked on this account.'
                : status.message}
        </AppText>
      ) : null}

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

      <ListGroup>
        <ListItem icon="receipt-outline" title="Payment history" subtitle="Orders and payments on your account" onPress={() => router.push('/payments')} />
      </ListGroup>
      <Button label="Restore purchases" icon="refresh" variant="ghost" fullWidth onPress={restore} loading={ent.isRefetching || billing.restoring} />
      <AppText variant="footnote" color="textMuted" align="center">
        {/* iOS (App Store 3.1.1): no mention of buying elsewhere. */}
        {Platform.OS === 'ios' ? 'Plans on your account unlock here automatically.' : 'Bought a plan on mocktestseries.in? It unlocks here automatically on the same account.'}
      </AppText>
    </Screen>
  );
}
