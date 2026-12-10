import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';

import { API_ORIGIN } from '@/lib/env';

/** In-app routes a notification link may open; anything else opens on the website. */
const IN_APP = /^\/(results|test|premium|tests|exams|notifications|leaderboard|history|settings)(\/|$|\?)/;

/** Push payload links: ONLY an allowlisted in-app path (no scheme, host, "//", "\\" or ".."); else null. */
export function safeAppPath(link: unknown): string | null {
  if (typeof link !== 'string' || link.length > 300 || !IN_APP.test(link)) return null;
  return /\/\/|\\|\.\.|:/.test(link) ? null : link;
}

/** Opens a notification / announcement link: app route, https URL, or website path. */
export function openLink(link: string | null | undefined): void {
  if (!link) return;
  if (/^https:\/\//.test(link)) return void WebBrowser.openBrowserAsync(link);
  if (IN_APP.test(link)) return void router.push(link as never);
  void WebBrowser.openBrowserAsync(API_ORIGIN + (link.startsWith('/') ? link : `/${link}`));
}
