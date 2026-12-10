import type { AskAiResponse, RichAsset, ReviewQuestion } from '@mts/api-contracts';
import { useMutation } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { memo } from 'react';
import { View } from 'react-native';

import { RichHtml } from '@/components/rich-html';
import { AppText, Badge, Button, Card, Icon, errorMessage, toneColors, type IconName, type Tone } from '@/components/ui';
import { apiFetch } from '@/lib/api';
import { useTheme } from '@/theme';

import { mediaUri, renderedText, richHtmlToText } from './rich-text';

export type Lang = 'en' | 'hi';

const Assets = ({ assets }: { assets: RichAsset[] }) =>
  assets.map((a) => (
    <Image key={a.url} source={mediaUri(a.url)} style={{ width: '100%', aspectRatio: a.width && a.height ? a.width / a.height : 16 / 9 }} contentFit="contain" accessibilityLabel={a.alt || 'Figure'} />
  ));

const STATUS: Record<ReviewQuestion['status'], { label: string; tone: Tone; icon: IconName }> = {
  CORRECT: { label: 'Correct', tone: 'success', icon: 'checkmark-circle-outline' },
  INCORRECT: { label: 'Incorrect', tone: 'danger', icon: 'close-circle-outline' },
  UNATTEMPTED: { label: 'Not attempted', tone: 'neutral', icon: 'remove-circle-outline' },
  WITHDRAWN: { label: 'Withdrawn', tone: 'warning', icon: 'alert-circle-outline' },
};

/** Status pill with a leading icon (Stitch review); Badge has no icon slot. */
function StatusPill({ status }: { status: ReviewQuestion['status'] }) {
  const t = useTheme();
  const { label, tone, icon } = STATUS[status];
  const [bg, fg] = toneColors(tone);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.xs, backgroundColor: t.colors[bg], borderRadius: t.radius.pill, paddingHorizontal: t.spacing.md, paddingVertical: t.spacing.xs }}>
      <Icon name={icon} size={14} color={fg} />
      <AppText variant="caption" color={fg} weight="600">
        {label}
      </AppText>
    </View>
  );
}

export const ReviewQuestionCard = memo(function ReviewQuestionCard({ q, attemptId, askAi, lang = 'en', active = true, total }: { q: ReviewQuestion; attemptId: string; askAi: boolean; lang?: Lang; /** On screen: only then mount formula WebViews. */ active?: boolean; /** Questions in the attempt, for "Q n of total". */ total?: number }) {
  const t = useTheme();
  // Same content as the exam: Hindi when chosen (and present), rich (formula) html when the question has it.
  const hi = lang === 'hi' ? q.hi : undefined;
  const rich = hi ? hi.rich : q.rich;
  const optPlain = (label: string, fallback: string) => hi?.options[label] || fallback;
  const optText = (label: string, fallback: string) => (rich?.optionHtml[label] ? richHtmlToText(rich.optionHtml[label]) : optPlain(label, fallback));
  const explBody = q.explanationRich?.body;
  const explanation = q.explanationRich ? renderedText(explBody) : q.explanation;
  const correct = new Set(q.correctLabels ?? [q.correctLabel]);
  const chosen = new Set(q.selectedLabels ?? (q.selected ? [q.selected] : []));
  const ai = useMutation({ mutationFn: () => apiFetch<AskAiResponse>('/ai/explain', { method: 'POST', body: { attemptId, questionId: q.questionId } }) });

  return (
    <Card style={{ gap: t.spacing.md }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: t.spacing.sm }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: t.spacing.sm, flexShrink: 1 }}>
          <AppText variant="headline" style={{ fontVariant: ['tabular-nums'] }}>
            Q {q.index + 1}
            {total ? ` of ${total}` : ''}
          </AppText>
          {q.section ? <Badge label={q.section} tone="primary" /> : null}
        </View>
        <StatusPill status={q.status} />
      </View>
      <RichHtml html={rich?.textHtml} text={hi?.text || q.text} active={active} testID={`review-${q.questionId}-stem`} />
      {q.imageUrl ? <Image source={mediaUri(q.imageUrl)} style={{ width: '100%', aspectRatio: 16 / 9 }} contentFit="contain" accessibilityLabel="Question figure" /> : null}
      {q.rich ? <Assets assets={q.rich.assets.filter((a) => !a.optionLabel)} /> : null}
      {q.match
        ? (
            [
              ['List I', q.match.listI],
              ['List II', q.match.listII],
            ] as const
          ).map(([title, items]) => (
            <View key={title} style={{ gap: t.spacing.xs, padding: t.spacing.md, borderRadius: t.radius.md, backgroundColor: t.colors.elevated }}>
              <AppText variant="caption" color="textMuted" weight="700" accessibilityRole="header">
                {title}
              </AppText>
              {items.map((it) => (
                <View key={it.key} style={{ gap: t.spacing.xs }}>
                  <View style={{ flexDirection: 'row', gap: t.spacing.xs }}>
                    <AppText variant="question">{it.key}.</AppText>
                    <View style={{ flex: 1 }}>
                      <RichHtml html={it.body.format === 'RICH_V1' ? it.body.html : null} text={it.body.format === 'PLAIN' ? it.body.text : ''} active={active} />
                    </View>
                  </View>
                  <Assets assets={it.assets} />
                </View>
              ))}
            </View>
          ))
        : null}
      <View style={{ gap: t.spacing.sm }}>
        {q.options.map((o) => {
          const isCorrect = correct.has(o.label);
          const isChosen = chosen.has(o.label);
          const marked = isCorrect || isChosen;
          const bg = isCorrect ? t.colors.successSoft : isChosen ? t.colors.dangerSoft : t.colors.card;
          const border = isCorrect ? t.colors.success : isChosen ? t.colors.danger : t.colors.border;
          const fg = isCorrect ? 'success' : 'danger';
          const note = [isCorrect && 'Correct answer', isChosen && 'Your answer'].filter(Boolean).join(' · ');
          return (
            <View
              key={o.label}
              accessible
              accessibilityLabel={`Option ${o.label}: ${optText(o.label, o.text)}${isCorrect ? ', correct answer' : ''}${isChosen ? ', your answer' : ''}`}
              // border 1 -> 2 when marked; padding compensates so content does not shift
              style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.md, minHeight: t.layout.optionMinHeight, paddingVertical: t.spacing.md - (marked ? 1 : 0), paddingHorizontal: t.spacing.md - (marked ? 1 : 0), borderRadius: t.radius.md, borderWidth: marked ? 2 : 1, borderColor: border, backgroundColor: bg }}>
              <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-start', backgroundColor: marked ? t.colors[fg] : t.colors.elevated }}>
                <AppText variant="callout" weight="700" color={marked ? (isCorrect ? 'successSoft' : 'dangerSoft') : 'textMuted'}>
                  {o.label}
                </AppText>
              </View>
              <View style={{ flex: 1, gap: t.spacing.xs }}>
                <RichHtml html={rich?.optionHtml[o.label]} text={optPlain(o.label, o.text)} active={active} />
                {o.imageUrl ? <Image source={mediaUri(o.imageUrl)} style={{ width: '100%', aspectRatio: 2 }} contentFit="contain" accessibilityLabel={`Option ${o.label} figure`} /> : null}
                {q.rich ? <Assets assets={q.rich.assets.filter((a) => a.optionLabel === o.label)} /> : null}
                {note ? (
                  <AppText variant="footnote" color={fg} weight="600">
                    {note}
                  </AppText>
                ) : null}
              </View>
              {isCorrect ? <Icon name="checkmark-circle" color="success" /> : isChosen ? <Icon name="close-circle" color="danger" /> : null}
            </View>
          );
        })}
      </View>
      {explanation || q.explanationRich?.assets.length ? (
        <View style={{ gap: t.spacing.xs, padding: t.spacing.md, borderRadius: t.radius.md, backgroundColor: t.colors.infoSoft }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.xs }}>
            <Icon name="bulb-outline" size={18} color="info" />
            <AppText variant="callout" color="info" weight="600" accessibilityRole="header">
              Explanation
            </AppText>
          </View>
          {explanation ? <RichHtml html={explBody?.format === 'RICH_V1' ? explBody.html : null} text={explanation} active={active} /> : null}
          {q.explanationRich ? <Assets assets={q.explanationRich.assets} /> : null}
        </View>
      ) : null}
      {askAi && q.status !== 'WITHDRAWN' ? (
        ai.data ? (
          <View style={{ gap: t.spacing.xs, padding: t.spacing.md, borderRadius: t.radius.md, backgroundColor: t.colors.primarySoft }} accessibilityLiveRegion="polite">
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.xs }}>
              <Icon name="sparkles-outline" size={18} color="onPrimarySoft" />
              <AppText variant="callout" color="onPrimarySoft" weight="600" accessibilityRole="header">
                AI explanation
              </AppText>
            </View>
            <AppText variant="question" selectable>
              {ai.data.answer}
            </AppText>
            {ai.data.remainingToday != null && (
              <AppText variant="caption" color="onPrimarySoft">
                {ai.data.remainingToday} AI explanations left today
              </AppText>
            )}
          </View>
        ) : (
          <>
            <Button label="Ask AI to explain" icon="sparkles-outline" variant="secondary" fullWidth loading={ai.isPending} onPress={() => ai.mutate()} />
            {ai.isError && (
              <AppText variant="footnote" color="danger" accessibilityRole="alert">
                {errorMessage(ai.error)}
              </AppText>
            )}
          </>
        )
      ) : null}
    </Card>
  );
});
