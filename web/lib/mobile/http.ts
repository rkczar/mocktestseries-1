import "server-only";
import { ZodError, type ZodType } from "zod";
import type { ApiErrorCode } from "@mts/api-contracts";
import { TestEngineError } from "@/lib/test-engine-log";
import { PaymentRequiredError, type AccessResult } from "@/lib/payments/access";
import { PlatformPausedError } from "@/lib/platform-controls";
import { OtpError } from "@/lib/otp";
import { AuthRateLimitError } from "@/lib/auth-rate-limit";
import { DeviceActionError, DeviceLimitError } from "@/lib/student-devices";
import { DeletionLifecycleError, GoogleLinkUnverifiedError } from "@/lib/student-lifecycle";
import { MobileVerificationError } from "@/lib/mobile-verification";
import { EnrollmentError } from "@/lib/live-cbt";
import { InsufficientQuestionsError, NoQuestionsAvailableError } from "@/lib/question-selection";
import { getMobileConfig, isVersionSupported } from "@/lib/mobile/config";

/**
 * Mobile API v1 envelope (packages/api-contracts): success = payload + serverNow,
 * error = { error: { code, message, retryable }, serverNow } with a real HTTP status.
 * Messages are student-safe; stack traces and secrets never leave the server.
 */
export class MobileApiError extends Error {
  constructor(
    readonly code: ApiErrorCode,
    message: string,
    readonly status: number,
    readonly retryable = false
  ) {
    super(message);
    this.name = "MobileApiError";
  }
}

const NO_STORE = { "Cache-Control": "no-store" };

export function ok(payload: object, status = 200): Response {
  return Response.json({ ...payload, serverNow: new Date().toISOString() }, { status, headers: NO_STORE });
}

export function fail(code: ApiErrorCode, message: string, status: number, retryable = false): Response {
  return Response.json({ error: { code, message, retryable }, serverNow: new Date().toISOString() }, { status, headers: NO_STORE });
}

/** Access denial → the contract's codes: buying would unlock it = PREMIUM_REQUIRED, else NO_ACCESS. */
export function accessErrorCode(a: Pick<AccessResult, "status">): ApiErrorCode {
  return a.status === "PAYMENT_REQUIRED" || a.status === "EXPIRED" ? "PREMIUM_REQUIRED" : "NO_ACCESS";
}

const ENGINE: Record<string, [ApiErrorCode, number, boolean?]> = {
  EXPIRED: ["EXPIRED", 409],
  NOT_EDITABLE: ["NOT_EDITABLE", 409],
  OTHER_DEVICE: ["OTHER_DEVICE", 409, true],
  RESET: ["RESET", 409],
  LOCKED: ["LOCKED", 409],
  NOT_ALLOWED: ["FORBIDDEN", 403],
  NO_SELECTION: ["VALIDATION", 400],
  INVALID_OPTION: ["VALIDATION", 400],
  NOT_IN_ATTEMPT: ["NOT_FOUND", 404],
  ACCESS_REVOKED: ["NO_ACCESS", 403],
  UNAVAILABLE: ["NOT_AVAILABLE", 409],
  INTERNAL: ["INTERNAL", 500, true],
};

export function toErrorResponse(error: unknown): Response {
  if (error instanceof MobileApiError) return fail(error.code, error.message, error.status, error.retryable);
  if (error instanceof ZodError) {
    const issue = error.issues[0];
    return fail("VALIDATION", issue ? `${issue.path.join(".") || "body"}: ${issue.message}` : "Invalid request.", 400);
  }
  if (error instanceof TestEngineError) {
    const [code, status, retryable] = ENGINE[error.code] ?? ["INTERNAL", 500, true];
    return fail(code, error.message, status, retryable ?? false);
  }
  if (error instanceof PaymentRequiredError) return fail(accessErrorCode(error.access), error.message, 403);
  // One paused action (lockdown / admin switch), not site maintenance: the app must not blank itself.
  if (error instanceof PlatformPausedError) return fail("NOT_AVAILABLE", error.message, 503, true);
  if (error instanceof AuthRateLimitError) return fail("RATE_LIMITED", error.message, 429, true);
  if (error instanceof OtpError) {
    const m = error.message;
    if (/too many|wait/i.test(m)) return fail("RATE_LIMITED", m, 429, true);
    if (/expired|no pending|already been used/i.test(m)) return fail("OTP_EXPIRED", m, 400);
    if (/couldn't send|not available/i.test(m)) return fail("INTERNAL", m, 502, true);
    return fail("OTP_INVALID", m, 400);
  }
  if (error instanceof DeviceLimitError) return fail("DEVICE_LIMIT", error.message, 403);
  if (error instanceof GoogleLinkUnverifiedError) {
    return fail(
      "GOOGLE_LINK_UNVERIFIED",
      "An account with this email exists but its email is not verified. Sign in with your mobile OTP, verify your email, then use Google.",
      409
    );
  }
  if (error instanceof DeviceActionError || error instanceof DeletionLifecycleError) return fail("FORBIDDEN", error.message, 409);
  if (error instanceof MobileVerificationError) return fail("VALIDATION", error.message, 400);
  if (error instanceof EnrollmentError || error instanceof InsufficientQuestionsError || error instanceof NoQuestionsAvailableError) {
    return fail("NOT_AVAILABLE", error.message, 409);
  }
  // Unknown: log the class only (never the message, which may carry ids or provider text).
  console.error(`[mobile-api] ${JSON.stringify({ event: "internal-error", name: error instanceof Error ? error.name : typeof error })}`);
  return fail("INTERNAL", "Something went wrong. Please try again.", 500, true);
}

export async function readJson<T>(request: Request, schema: ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    const text = await request.text();
    if (text.length > 256_000) throw new MobileApiError("VALIDATION", "Request body too large.", 413);
    raw = text ? JSON.parse(text) : {};
  } catch (error) {
    if (error instanceof MobileApiError) throw error;
    throw new MobileApiError("VALIDATION", "Body must be JSON.", 400);
  }
  return schema.parse(raw);
}

type Params = Record<string, string>;

/**
 * Wraps one route handler: app-version gate (UPGRADE_REQUIRED), error mapping,
 * envelope. `fn` returns the payload object; a Response is passed through.
 */
export function mobileRoute<P extends Params = Params>(
  fn: (request: Request, params: P) => Promise<object | Response>,
  opts: { skipVersionGate?: boolean } = {}
) {
  return async (request: Request, ctx?: { params?: Promise<P> }): Promise<Response> => {
    try {
      if (!opts.skipVersionGate) {
        const version = request.headers.get("x-app-version");
        if (version && !isVersionSupported(version, (await getMobileConfig()).minSupportedVersion)) {
          return fail("UPGRADE_REQUIRED", "Please update the app to continue.", 426);
        }
      }
      const params = ((await ctx?.params) ?? {}) as P;
      const result = await fn(request, params);
      return result instanceof Response ? result : ok(result);
    } catch (error) {
      return toErrorResponse(error);
    }
  };
}

