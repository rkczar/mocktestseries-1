import type { AiQuestionVariant } from '@mts/api-contracts';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { AppText, Button } from '@/components/ui';
import { useTheme } from '@/theme';

import { AiRichText } from './explanation-view';

/**
 * React Native twin of web/components/student/question-variants.tsx: each
 * variant is a light "try it" block — tap an option (or "Show answer") to see
 * the correct answer and explanation. Text only, like the website.
 */

/** "RUHS MO 2024 W01 AI03" → "AI03"; falls back to the full code. */
const shortCode = (code: string) => code.match(/AI\d{2}$/)?.[0] ?? code;

function VariantItem({ variant, first }: { variant: AiQuestionVariant; first: boolean }) {
  const t = useTheme();
  const [picked, setPicked] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const correct = variant.options.find((o) => o.isCorrect);
  const show = revealed || picked !== null;
  const analysis = Object.entries(variant.optionAnalysis).sort(([a], [b]) => a.localeCompare(b));

  return (
    <View style={[{ gap: t.spacing.sm }, !first && { borderTopWidth: 1, borderTopColor: t.colors.border, paddingTop: t.spacing.md }]} testID={`ai-variant-${variant.id}`}>
      <View style={{ alignSelf: 'flex-start', backgroundColor: t.colors.infoSoft, borderRadius: t.radius.sm, paddingHorizontal: t.spacing.xs }}>
        <AppText variant="caption" color="info" weight="700" accessibilityLabel={`Variant ${shortCode(variant.code)}`}>
          {shortCode(variant.code)}
        </AppText>
      </View>
      <AppText variant="question" selectable>
        {variant.text}
      </AppText>
      <View style={{ gap: t.spacing.xs }}>
        {variant.options.map((o) => {
          const isPicked = picked === o.label;
          const border = show && o.isCorrect ? t.colors.success : show && isPicked ? t.colors.danger : t.colors.border;
          const bg = show && o.isCorrect ? t.colors.successSoft : show && isPicked ? t.colors.dangerSoft : t.colors.card;
          return (
            <Pressable
              key={o.label}
              disabled={show}
              onPress={() => setPicked(o.label)}
              accessibilityRole="button"
              accessibilityLabel={`Option ${o.label}: ${o.text}${show && o.isCorrect ? ', correct answer' : ''}${show && isPicked ? ', your answer' : ''}`}
              accessibilityState={{ disabled: show, selected: isPicked }}
              style={{ flexDirection: 'row', gap: t.spacing.sm, minHeight: 44, alignItems: 'flex-start', paddingVertical: t.spacing.sm, paddingHorizontal: t.spacing.md, borderRadius: t.radius.md, borderWidth: 1, borderColor: border, backgroundColor: bg, opacity: show && !o.isCorrect && !isPicked ? 0.8 : 1 }}>
              <AppText variant="subhead" weight="700">
                {o.label}.
              </AppText>
              <AppText variant="subhead" style={{ flex: 1 }}>
                {o.text}
              </AppText>
            </Pressable>
          );
        })}
      </View>
      {show ? (
        <View style={{ gap: t.spacing.xs }} accessibilityLiveRegion="polite">
          <AppText variant="subhead" color="success" weight="600">
            Correct Answer: {correct ? `${correct.label}. ${correct.text}` : '—'}
            {picked ? (
              <AppText variant="subhead" color="textMuted">
                {picked === correct?.label ? '  (you got it)' : `  (you chose ${picked})`}
              </AppText>
            ) : null}
          </AppText>
          {variant.explanation ? (
            <AppText variant="subhead">
              <AppText variant="subhead" weight="700">
                Explanation:{' '}
              </AppText>
              <AiRichText variant="subhead" text={variant.explanation} />
            </AppText>
          ) : null}
          {analysis.map(([label, reason]) => (
            <AppText key={label} variant="footnote" color="textMuted">
              <AppText variant="footnote" color="textMuted" weight="700">
                {label}:
              </AppText>{' '}
              {reason}
            </AppText>
          ))}
        </View>
      ) : (
        <Button label="Show answer & explanation" variant="ghost" onPress={() => setRevealed(true)} style={{ alignSelf: 'flex-start' }} />
      )}
    </View>
  );
}

export function QuestionVariantsList({ variants, requested }: { variants: AiQuestionVariant[]; requested: number }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.spacing.md }}>
      <AppText variant="footnote" color="textMuted">
        {variants.length} unique practice question{variants.length === 1 ? '' : 's'}
        {variants.length < requested ? ` (${requested} requested — only genuinely different questions are kept)` : ''} · same concept, new scenario. Tap an option to try it.
      </AppText>
      {variants.map((v, i) => (
        <VariantItem key={v.id} variant={v} first={i === 0} />
      ))}
    </View>
  );
}
