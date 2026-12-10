/**
 * Mobile push worker (lib/mobile/push-triggers.ts#runPushWorker): Live CBT
 * reminders, held-result releases, premium access changes, scheduled
 * announcements, retries with backoff and Expo receipt polling. Idempotent
 * (unique studentId+eventKey). Queued pushes expire (reminder: at test start;
 * others: 24 h) and are marked EXPIRED, never sent. No-op unless
 * MOBILE_PUSH_ENABLED=1; a run while it is off clears the enable watermark so
 * re-enabling never back-fills.
 * Cron source (NOT installed): ops/mobile-push/mocktestseries-mobile-push.cron
 *
 *   cd /var/www/mocktestseries-current && NODE_OPTIONS="--conditions=react-server" npx --no-install tsx scripts/mobile-push-worker.ts
 */
import "dotenv/config";

async function main() {
  const { prisma } = await import("../lib/prisma");
  const { runPushWorker } = await import("../lib/mobile/push-triggers");
  try {
    const started = Date.now();
    const r = await runPushWorker();
    console.log(`${new Date().toISOString()} mobile-push: ${JSON.stringify(r)} ms=${Date.now() - started}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(`${new Date().toISOString()} mobile-push failed: ${e instanceof Error ? e.name : "UNKNOWN"}`);
  process.exit(1);
});
