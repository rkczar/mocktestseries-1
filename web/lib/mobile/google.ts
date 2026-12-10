import "server-only";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

/**
 * Google ID token verification for native Google Sign-In (Android/iOS):
 * signature against Google's JWKS (RS256 only), issuer, audience and azp ∈ our client ids, expiry.
 * email_verified is read from the verified claims, never from the app.
 */
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
let keySet: JWTVerifyGetKey | null = null;

/** Test hook: verify against a locally generated JWKS instead of Google's. */
export function setGoogleKeySetForTests(ks: JWTVerifyGetKey | null) {
  keySet = ks;
}

export interface GoogleIdClaims {
  sub: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
}

export async function verifyGoogleIdToken(idToken: string, audiences: string[]): Promise<GoogleIdClaims> {
  keySet ??= createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"), { timeoutDuration: 5000 });
  const { payload } = await jwtVerify(idToken, keySet, { issuer: GOOGLE_ISSUERS, audience: audiences, algorithms: ["RS256"], clockTolerance: 30 });
  if (typeof payload.sub !== "string" || !payload.sub) throw new Error("no subject");
  // azp = the client the token was issued to; when present it must be one of ours too.
  if (payload.azp !== undefined && (typeof payload.azp !== "string" || !audiences.includes(payload.azp))) throw new Error("unexpected azp");
  return {
    sub: payload.sub,
    email: typeof payload.email === "string" ? payload.email : undefined,
    // Google sends a boolean; some libraries historically saw the string "true".
    email_verified: payload.email_verified === true || payload.email_verified === "true",
    name: typeof payload.name === "string" ? payload.name : undefined,
    picture: typeof payload.picture === "string" ? payload.picture : undefined,
  };
}

/** Google OIDC token on a Play RTDN Pub/Sub push (Authorization: Bearer …), audience = our push endpoint config. */
export async function verifyGooglePushToken(token: string, audience: string, serviceAccountEmail: string | null): Promise<void> {
  keySet ??= createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"), { timeoutDuration: 5000 });
  const { payload } = await jwtVerify(token, keySet, { issuer: GOOGLE_ISSUERS, audience, algorithms: ["RS256"] });
  if (serviceAccountEmail && (payload.email !== serviceAccountEmail || payload.email_verified !== true)) throw new Error("unexpected push sender");
}
