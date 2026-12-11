import { View } from 'react-native';

import { AppText, Badge, Card, EmptyState, ErrorState, Screen, SkeletonList } from '@/components/ui';
import { usePaymentHistory } from '@/features/data/hooks';
import { fmtDate } from '@/lib/format';
import { useTheme } from '@/theme';

const inr = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** Read-only: the website's Payments & Invoices list (no purchase flow, no invoice download). */
export default function Payments() {
  const t = useTheme();
  const q = usePaymentHistory();
  if (q.isPending) return <Screen><SkeletonList rows={4} height={90} /></Screen>;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return (
    <Screen onRefresh={() => q.refetch()} refreshing={q.isRefetching}>
      {q.data.payments.length === 0 ? (
        <EmptyState icon="receipt-outline" title="No payments yet" message="Your order and payment history will show here." />
      ) : (
        q.data.payments.map((p) => (
          <Card key={p.id} style={{ gap: t.spacing.xs }} accessibilityLabel={`${p.productName}, ${inr(p.amountPaise)}, ${p.statusLabel}`}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: t.spacing.sm }}>
              <AppText variant="headline" style={{ flex: 1 }}>
                {p.productName}
              </AppText>
              <Badge label={p.statusLabel} tone={p.status === 'PAID' ? 'success' : undefined} />
            </View>
            <AppText variant="footnote" color="textMuted">
              {p.orderNumber} · {fmtDate(p.createdAt)}
              {p.method ? ` · ${p.method.toUpperCase()}` : ''}
            </AppText>
            <AppText variant="subhead">
              Paid {inr(p.amountPaise)}
              {p.discountPaise > 0 ? ` (price ${inr(p.mrpPaise)}, discount ${inr(p.discountPaise)}${p.couponCode ? `, ${p.couponCode}` : ''})` : ''}
            </AppText>
          </Card>
        ))
      )}
    </Screen>
  );
}
