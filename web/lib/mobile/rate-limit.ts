import "server-only";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { MobileApiError } from "@/lib/mobile/http";

/**
 * Mobile-only abuse limits, layered on top of the existing auth limits
 * (lib/auth-rate-limit.ts + lib/otp.ts stay in force unchanged). Keyed by
 * install id and by mobile number because carrier NAT makes per-IP limits
 * a poor fit for phones. Keys are stored hashed.
 */
const MIN = 60_000;
export const MOBILE_LIMITS = {
  otp_send_install: [{ max: 5, windowMs: 15 * MIN }, { max: 20, windowMs: 24 * 60 * MIN }],
  otp_verify_fail_install: [{ max: 10, windowMs: 15 * MIN }],
  otp_verify_fail_mobile: [{ max: 10, windowMs: 15 * MIN }],
  google_fail_install: [{ max: 20, windowMs: 15 * MIN }],
  password_fail_install: [{ max: 10, windowMs: 15 * MIN }],
  refresh_fail_install: [{ max: 30, windowMs: 15 * MIN }],
} as const;
export type MobileBucket = keyof typeof MOBILE_LIMITS;

export function rateKey(value: string): string {
  return createHash("sha256").update(`mts-mobile-rl:${value}`).digest("hex").slice(0, 40);
}

export async function assertMobileLimit(bucket: MobileBucket, value: string): Promise<void> {
  const key = rateKey(value);
  for (const { max, windowMs } of MOBILE_LIMITS[bucket]) {
    const n = await prisma.mobileRateEvent.count({ where: { bucket, key, createdAt: { gte: new Date(Date.now() - windowMs) } } });
    if (n >= max) throw new MobileApiError("RATE_LIMITED", "Too many attempts. Please try again later.", 429, true);
  }
}

export async function recordMobileEvent(bucket: MobileBucket, value: string): Promise<void> {
  await prisma.mobileRateEvent.create({ data: { bucket, key: rateKey(value) } });
  // Opportunistic cleanup, ~1% of writes: nothing older than a day is ever read.
  if (Math.random() < 0.01) {
    await prisma.mobileRateEvent.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 25 * 60 * MIN) } } }).catch(() => {});
  }
}
