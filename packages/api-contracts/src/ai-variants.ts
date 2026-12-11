// ─── Ask AI: explanation language + AI Question Variants ───────────────────
import type { AskAiRequest } from './index';

/** POST /ai/explain — `lang: "hi"` asks for the Hindi explanation like the website (the server makes the final call). */
/** variantId = a website "Explain it:" style id from AskAiResponse.styles (omit for the default explanation). */
export interface AiExplainRequest extends AskAiRequest { lang?: 'en' | 'hi'; variantId?: string }

/** One AI Question Variant (web lib/ai-variant.ts VariantView). Text only, like the website. */
export interface AiQuestionVariant {
  id: string;
  /** e.g. "RUHS MO 2024 W01 AI03" — the app shows the "AI03" suffix like the website. */
  code: string;
  slot: string;
  text: string;
  options: { label: string; text: string; isCorrect: boolean }[];
  explanation: string;
  /** Why each wrong option is wrong, keyed by option label. */
  optionAnalysis: Record<string, string>;
}

/** POST /ai/variants — same gates/quota/rate limit/storage as the website "AI Question Variant" button: reuses existing variants, generates only the missing count. */
export interface AiVariantsRequest { attemptId: string; questionId: string; lang?: 'en' | 'hi' }
export interface AiVariantsResponse {
  variants: AiQuestionVariant[];
  /** Admin AI → Settings target count; fewer variants than this = only genuinely different questions were kept. */
  requested: number;
  generatedNow: number;
  /** null = unlimited. */
  remainingToday: number | null;
}
