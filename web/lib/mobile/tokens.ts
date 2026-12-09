import "server-only";
import { hkdfSync } from "node:crypto";
import { SignJWT, jwtVerify, errors as joseErrors } from "jose";
import { MobileApiError } from "@/lib/mobile/http";

/**
 * Mobile access tokens: HS256 JWTs, 15 minutes, keyed from AUTH_SECRET via
 * HKDF with a mobile-only info string (so a mobile token can never be read as
 * a web session and vice versa). Claims carry ids only — the per-request
 * check (lib/mobile/auth.ts) re-reads session, device and student every time.
 */
export const ACCESS_TOKEN_TTL_S = 15 * 60;
const ISSUER = "mocktestseries";
const AUDIENCE = "mts-mobile-v1";

let key: Uint8Array | null = null;
function accessKey(): Uint8Array {
  if (key) return key;
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 16) throw new Error("AUTH_SECRET is not configured");
  key = new Uint8Array(hkdfSync("sha256", secret, "mts-mobile", "mts-mobile-access-token-v1", 32));
  return key;
}

export interface AccessClaims {
  /** Student.id */
  sub: string;
  /** StudentSession.id */
  sid: string;
  /** StudentDevice.id */
  did: string;
}

export async function signAccessToken(claims: AccessClaims, now = Date.now()): Promise<{ token: string; expiresAt: Date }> {
  const iat = Math.floor(now / 1000);
  const exp = iat + ACCESS_TOKEN_TTL_S;
  const token = await new SignJWT({ sid: claims.sid, did: claims.did })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(claims.sub)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt(iat)
    .setExpirationTime(exp)
    .sign(accessKey());
  return { token, expiresAt: new Date(exp * 1000) };
}

export async function verifyAccessToken(token: string): Promise<AccessClaims> {
  try {
    const { payload } = await jwtVerify(token, accessKey(), { issuer: ISSUER, audience: AUDIENCE, algorithms: ["HS256"] });
    if (typeof payload.sub !== "string" || typeof payload.sid !== "string" || typeof payload.did !== "string") {
      throw new MobileApiError("UNAUTHENTICATED", "Please sign in again.", 401);
    }
    return { sub: payload.sub, sid: payload.sid, did: payload.did };
  } catch (error) {
    if (error instanceof MobileApiError) throw error;
    if (error instanceof joseErrors.JWTExpired) throw new MobileApiError("TOKEN_EXPIRED", "Session token expired. Refresh and retry.", 401, true);
    throw new MobileApiError("UNAUTHENTICATED", "Please sign in again.", 401);
  }
}
