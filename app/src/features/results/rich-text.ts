import type { RenderedText } from '@mts/api-contracts';

import { richHtmlToText } from '@/components/rich-html/to-text';
import { API_ORIGIN } from '@/lib/env';

export { richHtmlToText };

export function renderedText(t: RenderedText | null | undefined): string {
  if (!t) return '';
  return t.format === 'PLAIN' ? t.text : richHtmlToText(t.html);
}

/** Media paths from the server are site-relative (/media/…). */
export const mediaUri = (url: string) => (url.startsWith('/') ? API_ORIGIN + url : url);
