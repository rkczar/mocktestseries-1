/** Palette status mapping — same precedence as the web player's statusFor(). */
import type { AnswerValue, CbtQuestion } from './types';

export type PaletteStatus = 'answered-marked' | 'marked' | 'answered' | 'not-answered' | 'not-visited' | 'withdrawn';

export function isAnswered(a: AnswerValue | undefined): boolean {
  if (!a) return false;
  return a.labels ? a.labels.length > 0 : a.selected != null;
}

export function paletteStatus(q: CbtQuestion, a: AnswerValue | undefined, visited: boolean): PaletteStatus {
  if (q.withdrawn) return 'withdrawn';
  if (a?.marked && isAnswered(a)) return 'answered-marked';
  if (a?.marked) return 'marked';
  if (isAnswered(a)) return 'answered';
  return visited ? 'not-answered' : 'not-visited';
}

export function paletteCounts(
  questions: CbtQuestion[],
  answers: Record<string, AnswerValue>,
  visited: Record<string, true>,
): Record<PaletteStatus, number> {
  const counts: Record<PaletteStatus, number> = {
    'answered-marked': 0, marked: 0, answered: 0, 'not-answered': 0, 'not-visited': 0, withdrawn: 0,
  };
  for (const q of questions) counts[paletteStatus(q, answers[q.questionId], !!visited[q.questionId])] += 1;
  return counts;
}
