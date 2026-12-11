import type { AiExplainRequest, AiVariantsRequest, AiVariantsResponse, AskAiResponse } from '@mts/api-contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';

import { AppText, Button, Chip, Icon, errorMessage } from '@/components/ui';
import { ApiRequestError, apiFetch } from '@/lib/api';
import { useTheme } from '@/theme';

import { ExplanationView } from './explanation-view';
import { QuestionVariantsList } from './question-variants';

/**
 * The website's Ask AI block for one reviewed question (web/components/student/explanation-panel.tsx#useAskAi):
 * two buttons — "Ask AI" and "AI Question Variant" — opening one AI area in two views.
 * Results are cached per question + language in React Query, so moving between
 * questions (or remounting the card) never asks or charges again.
 */

type View_ = 'explanation' | 'variants';
const AUTO_RETRY_DELAYS_MS = [2500, 4000]; // website: a couple of gentle retries while another request finishes generating
/** Only "generation in progress" (409 retryable) is retried automatically, like the website. */
const retry = (n: number, e: unknown) => n < AUTO_RETRY_DELAYS_MS.length && e instanceof ApiRequestError && e.status === 409 && e.retryable;
const common = { staleTime: Infinity, gcTime: 60 * 60_000, retry, retryDelay: (n: number) => AUTO_RETRY_DELAYS_MS[n] ?? 4000, refetchOnWindowFocus: false, refetchOnReconnect: false } as const;

export const aiExplainKey = (questionId: string, lang: string) => ['ai', 'explain', questionId, lang] as const;
export const aiVariantsKey = (questionId: string, lang: string) => ['ai', 'variants', questionId, lang] as const;

/** Website usage line (AiUsageNotice) from the server's remaining count; null = unlimited. */
function usageText(remaining: number | null): string {
  if (remaining === null) return 'Unlimited AI';
  if (remaining === 0) return "You've used today's AI allowance — it resets at midnight (IST).";
  if (remaining <= 5) return `Only ${remaining} AI ${remaining === 1 ? 'use' : 'uses'} remaining today`;
  return `${remaining} AI uses remaining today`;
}

/** Daily limit (429, not retryable) gets the website's reset hint; retryable / network errors get a Retry button. */
function ErrorBox({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const t = useTheme();
  const limit = error instanceof ApiRequestError && error.code === 'RATE_LIMITED' && !error.retryable;
  const canRetry = !(error instanceof ApiRequestError) || error.retryable || error.code === 'NETWORK';
  return (
    <View style={{ gap: t.spacing.sm }}>
      <AppText variant="subhead" color="danger" accessibilityRole="alert">
        {errorMessage(error)}
      </AppText>
      {limit ? (
        <AppText variant="footnote" color="textMuted">
          You&apos;ve used your daily AI allowance. Free uses reset at midnight (IST).
        </AppText>
      ) : null}
      {canRetry ? <Button label="Retry" icon="refresh-outline" variant="secondary" onPress={onRetry} style={{ alignSelf: 'flex-start' }} /> : null}
    </View>
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.spacing.sm, padding: t.spacing.md, borderRadius: t.radius.md, backgroundColor: t.colors.primarySoft }} accessibilityLiveRegion="polite" testID="ai-panel">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.xs }}>
        <Icon name="sparkles-outline" size={18} color="onPrimarySoft" />
        <AppText variant="callout" color="onPrimarySoft" weight="600" accessibilityRole="header">
          {title}
        </AppText>
      </View>
      {children}
    </View>
  );
}

function Pending({ label }: { label: string }) {
  return (
    <AppText variant="subhead" color="textMuted" accessibilityRole="progressbar">
      {label}
    </AppText>
  );
}

export function AskAi({ attemptId, questionId, lang, explanation, variants }: { attemptId: string; questionId: string; lang: 'en' | 'hi'; explanation: boolean; variants: boolean }) {
  const t = useTheme();
  const qc = useQueryClient();
  const eKey = aiExplainKey(questionId, lang);
  const vKey = aiVariantsKey(questionId, lang);
  // A remounted card reopens whatever this question already has.
  const [view, setView] = useState<View_ | null>(() => (qc.getQueryData(eKey) ? 'explanation' : qc.getQueryData(vKey) ? 'variants' : null));
  // Website "Explain it:" styles: null = Default; each style is cached per question+lang+style like the website.
  const [style, setStyle] = useState<string | null>(null);
  const ask = useQuery({
    ...common,
    queryKey: eKey,
    enabled: explanation && view === 'explanation',
    queryFn: ({ signal }) => apiFetch<AskAiResponse>('/ai/explain', { method: 'POST', body: { attemptId, questionId, lang } satisfies AiExplainRequest, signal }),
  });
  const styled = useQuery({
    ...common,
    queryKey: [...eKey, style] as const,
    enabled: explanation && view === 'explanation' && style !== null,
    queryFn: ({ signal }) => apiFetch<AskAiResponse>('/ai/explain', { method: 'POST', body: { attemptId, questionId, lang, variantId: style! } satisfies AiExplainRequest, signal }),
  });
  const vars = useQuery({
    ...common,
    queryKey: vKey,
    enabled: variants && view === 'variants',
    queryFn: ({ signal }) => apiFetch<AiVariantsResponse>('/ai/variants', { method: 'POST', body: { attemptId, questionId, lang } satisfies AiVariantsRequest, signal }),
  });
  if (!explanation && !variants) return null;

  const toggle = (v: View_) => setView((cur) => (cur === v ? null : v));
  const remaining = view === 'variants' ? vars.data?.remainingToday : (style ? styled.data?.remainingToday : undefined) ?? ask.data?.remainingToday;

  let panel: ReactNode = null;
  if (view === 'explanation' && explanation) {
    panel = (
      <Panel title="AI Explanation">
        {ask.data?.content && ask.data.styles?.length ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: t.spacing.xs }} testID="explain-styles">
            <AppText variant="caption" color="textMuted">
              Explain it:
            </AppText>
            <Chip label="Default" selected={style === null} disabled={styled.isFetching && style !== null} onPress={() => setStyle(null)} testID="explain-style-default" />
            {ask.data.styles.map((s) => (
              <Chip key={s.id} label={styled.isFetching && style === s.id ? `${s.label}…` : s.label} selected={style === s.id} disabled={styled.isFetching && style !== null} onPress={() => setStyle(s.id)} testID={`explain-style-${s.id}`} />
            ))}
          </View>
        ) : null}
        {style !== null && ask.data?.content ? (
          styled.data?.content ? (
            <>
              {styled.data.isStale ? (
                <AppText variant="footnote" color="warning">
                  This question was updated after this explanation was generated — it may be outdated.
                </AppText>
              ) : null}
              <ExplanationView content={styled.data.content} />
            </>
          ) : styled.isError && !styled.isFetching ? (
            <ErrorBox error={styled.error} onRetry={() => styled.refetch()} />
          ) : (
            <Pending label="Generating AI explanation…" />
          )
        ) : ask.data?.content ? (
          <>
            {ask.data.isStale ? (
              <AppText variant="footnote" color="warning">
                This question was updated after this explanation was generated — it may be outdated.
              </AppText>
            ) : null}
            <ExplanationView content={ask.data.content} />
          </>
        ) : ask.data ? (
          // Older server without structured content: its plain-text rendering.
          <AppText variant="question" selectable>
            {ask.data.answer}
          </AppText>
        ) : ask.isError && !ask.isFetching ? (
          <ErrorBox error={ask.error} onRetry={() => ask.refetch()} />
        ) : (
          <Pending label="Generating AI explanation…" />
        )}
      </Panel>
    );
  } else if (view === 'variants' && variants) {
    panel = (
      <Panel title="AI Question Variant">
        {vars.data ? (
          vars.data.variants.length ? (
            <QuestionVariantsList variants={vars.data.variants} requested={vars.data.requested} />
          ) : (
            <View style={{ gap: t.spacing.sm }}>
              <AppText variant="subhead" color="textMuted">
                No sufficiently different practice questions could be generated this time.
              </AppText>
              <Button label="Try again" icon="refresh-outline" variant="secondary" loading={vars.isFetching} onPress={() => vars.refetch()} style={{ alignSelf: 'flex-start' }} />
            </View>
          )
        ) : vars.isError && !vars.isFetching ? (
          <ErrorBox error={vars.error} onRetry={() => vars.refetch()} />
        ) : (
          <Pending label="Generating unique practice questions…" />
        )}
      </Panel>
    );
  }

  return (
    <View style={{ gap: t.spacing.sm }} testID="ai-actions">
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.spacing.sm }}>
        {explanation ? (
          <Button label={ask.isFetching ? 'Generating…' : 'Ask AI'} icon="sparkles-outline" variant="secondary" loading={ask.isFetching} onPress={() => toggle('explanation')} accessibilityHint="Shows the AI explanation for this question" testID="ask-ai-button" />
        ) : null}
        {variants ? (
          <Button label={vars.isFetching ? 'Generating…' : 'AI Question Variant'} icon="sparkles-outline" variant="secondary" loading={vars.isFetching} onPress={() => toggle('variants')} accessibilityHint="Practice similar questions on the same concept" testID="ai-variant-button" />
        ) : null}
      </View>
      {remaining !== undefined ? (
        <AppText variant="caption" color={remaining !== null && remaining <= 5 ? 'warning' : 'textMuted'} testID="ai-usage">
          {usageText(remaining)}
        </AppText>
      ) : null}
      {panel}
    </View>
  );
}
