import type { AskAiResponse } from '@mts/api-contracts';
import type { ReactNode } from 'react';
import { View } from 'react-native';

import { AppText } from '@/components/ui';
import { useTheme, type ColorTokens } from '@/theme';

/**
 * React Native twin of the website's canonical AI explanation renderer
 * (web/components/student/explanation-content.tsx): same sections, same order,
 * same headings, same cue tones / callouts / inline labels / **bold**.
 * Presentation only: renders ExplanationContent exactly as the server stored it.
 */

export type ExplanationContent = NonNullable<AskAiResponse['content']>;
type CueTone = 'success' | 'positive' | 'warning' | 'primary' | 'secondary' | 'neutral';

// Order matters: the first match wins ("Examiner traps" is a trap, not a variation). Same table as the website.
const CUE_TONES: [RegExp, CueTone][] = [
  [/correct answer|why (this|the correct)|is correct/i, 'success'],
  [/trap|mistake|pitfall|watch for|caution|avoid/i, 'warning'],
  [/memory|mnemonic|trick/i, 'positive'],
  [/other options|wrong|incorrect|option analysis/i, 'neutral'],
  [/pearl|high.?yield|key point|important|remember|takeaway|revision|exam tip|examiner|note/i, 'primary'],
  [/concept|formula|explanation|principle|mechanism/i, 'secondary'],
];
export const cueTone = (heading: string): CueTone => CUE_TONES.find(([re]) => re.test(heading))?.[1] ?? 'neutral';

const CALLOUT_HEADINGS = /memory|mnemonic|trick|trap|mistake|pearl|high.?yield/i;
const INLINE_LABEL =
  /^((?:ExamNet|Examiner) Traps?|Memory Trick|Mnemonic|Key Points?|Clinical Pearls?|Important|High Yield|Concept|Formula|Explanation|Correct Answer|Why This Is Correct|Why (?:the )?Other Options Are Wrong|Option Analysis|Takeaway|Remember|Quick Revision|Common Mistakes?|Exam Tip|Note|Option [A-F])\s*:\s*/i;

/** Website --cue colour per tone (secondary → info, the app has no secondary hue), with its soft tint for callouts. */
const TONE: Record<CueTone, [keyof ColorTokens, keyof ColorTokens]> = {
  success: ['success', 'successSoft'],
  positive: ['success', 'successSoft'],
  warning: ['warning', 'warningSoft'],
  primary: ['primary', 'primarySoft'],
  secondary: ['info', 'infoSoft'],
  neutral: ['text', 'elevated'],
};

/** One body string: a leading cue label ("Memory Trick: …") is accented, Markdown **bold** gets real weight. */
export function AiRichText({ text, variant = 'question' }: { text: string; variant?: 'question' | 'subhead' | 'footnote' }) {
  const label = text.match(INLINE_LABEL);
  const rest = label ? text.slice(label[0].length) : text;
  return (
    <AppText variant={variant} selectable>
      {label ? (
        <AppText variant={variant} weight="700" color={TONE[cueTone(label[1])][0]}>
          {label[1]}:{' '}
        </AppText>
      ) : null}
      {rest.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
        part.startsWith('**') && part.endsWith('**') && part.length > 4 ? (
          <AppText key={i} variant={variant} weight="700">
            {part.slice(2, -2)}
          </AppText>
        ) : (
          part
        ),
      )}
    </AppText>
  );
}

function Section({ heading, children }: { heading: string; children: ReactNode }) {
  const t = useTheme();
  const [ink, soft] = TONE[cueTone(heading)];
  const callout = CALLOUT_HEADINGS.test(heading);
  return (
    <View
      style={[
        { gap: t.spacing.xs },
        callout && { borderLeftWidth: 3, borderLeftColor: t.colors[ink], backgroundColor: t.colors[soft], borderTopRightRadius: t.radius.sm, borderBottomRightRadius: t.radius.sm, paddingVertical: t.spacing.sm, paddingHorizontal: t.spacing.md },
      ]}>
      <AppText variant="subhead" weight="700" color={ink === 'text' ? 'text' : ink} accessibilityRole="header">
        {heading}
      </AppText>
      {children}
    </View>
  );
}

function List({ items }: { items: string[] }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.spacing.xs }}>
      {items.map((item, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: t.spacing.sm }}>
          <AppText variant="question" color="textMuted" importantForAccessibility="no">
            •
          </AppText>
          <View style={{ flex: 1 }}>
            <AiRichText text={item} />
          </View>
        </View>
      ))}
    </View>
  );
}

const LABELS = {
  concept: 'Concept',
  optionAnalysis: 'Why the other options are wrong',
  pointsToRemember: 'Points to remember',
  memoryTrick: 'Memory trick',
  examinerTraps: 'Examiner traps',
  trapWords: 'Watch for these words',
  examinerVariation: 'How the examiner can change this question',
};

/** Never repeats the A/B/C/D options block; that already lives in the question card above. */
export function ExplanationView({ content }: { content: ExplanationContent }) {
  const t = useTheme();
  const options = Object.entries(content.optionAnalysis ?? {});
  return (
    <View style={{ gap: t.spacing.md }} testID="ai-explanation">
      {content.concept ? (
        <Section heading={LABELS.concept}>
          <AiRichText text={content.concept} />
        </Section>
      ) : null}
      {options.length > 0 ? (
        <Section heading={LABELS.optionAnalysis}>
          {options.map(([label, text]) => (
            <View key={label} style={{ flexDirection: 'row', gap: t.spacing.sm }}>
              <AppText variant="question" weight="700" style={{ minWidth: 20, fontVariant: ['tabular-nums'] }}>
                {label}
              </AppText>
              <View style={{ flex: 1 }}>
                <AiRichText text={text} />
              </View>
            </View>
          ))}
        </Section>
      ) : null}
      {content.pointsToRemember?.length ? (
        <Section heading={LABELS.pointsToRemember}>
          <List items={content.pointsToRemember} />
        </Section>
      ) : null}
      {content.memoryTrick ? (
        <Section heading={LABELS.memoryTrick}>
          <AiRichText text={content.memoryTrick} />
        </Section>
      ) : null}
      {content.examinerTraps?.length ? (
        <Section heading={LABELS.examinerTraps}>
          <List items={content.examinerTraps} />
        </Section>
      ) : null}
      {content.trapWords?.length ? (
        <Section heading={LABELS.trapWords}>
          <AppText variant="question" selectable>
            {content.trapWords.join(', ')}
          </AppText>
        </Section>
      ) : null}
      {content.examinerVariation ? (
        <Section heading={LABELS.examinerVariation}>
          <AiRichText text={content.examinerVariation} />
        </Section>
      ) : null}
    </View>
  );
}
