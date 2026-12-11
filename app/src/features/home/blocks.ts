/** Dashboard blocks the app can render (ids from web/lib/student-dashboard-blocks.ts). The server sends the admin's visible order; anything else is skipped. */
export const RENDERABLE_BLOCKS = [
  'live-cbt-promotion', 'access-status', 'premium-upgrade', 'subscription-status', 'performance-summary', 'mock-tests', 'subject-test',
  'previous-year-papers', 'continue-attempt', 'recent-activity', 'weak-topics', 'telegram-channel', 'overall-rank', 'analytics-progress',
] as const;
export type RenderableBlock = (typeof RENDERABLE_BLOCKS)[number];

/** Used only when the server predates `layout` (old backend): the website's default order for the blocks above. */
const FALLBACK: RenderableBlock[] = ['access-status', 'performance-summary', 'overall-rank', 'analytics-progress', 'mock-tests', 'subject-test', 'previous-year-papers', 'live-cbt-promotion', 'continue-attempt', 'recent-activity', 'weak-topics'];

/** The three plan blocks share one card: it shows at the first visible one. */
const PREMIUM_IDS = new Set(['access-status', 'premium-upgrade', 'subscription-status']);

export function resolveBlocks(layout: string[] | undefined): RenderableBlock[] {
  const out: RenderableBlock[] = [];
  let premium = false;
  for (const id of layout ?? FALLBACK) {
    if (!(RENDERABLE_BLOCKS as readonly string[]).includes(id)) continue;
    if (PREMIUM_IDS.has(id)) {
      if (premium) continue;
      premium = true;
    }
    out.push(id as RenderableBlock);
  }
  return out;
}
