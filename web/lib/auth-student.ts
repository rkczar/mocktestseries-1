import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";
import argon2 from "argon2";
import { prisma } from "@/lib/prisma";
import { studentAuthConfig } from "@/lib/auth-student.config";
import { getAuthProviderConfig, getGoogleCredentials } from "@/lib/auth-provider-config";
import { GoogleLinkUnverifiedError, isStudentAuthEligible } from "@/lib/student-lifecycle";
import { assertPlatformOpen, isPlatformOpen, PlatformPausedError } from "@/lib/platform-controls";
import { clientIpFromHeaders, getClientIp } from "@/lib/client-ip";
import { assertStudentPasswordLoginAllowed } from "@/lib/auth-rate-limit";
import {
  admitCurrentRequestSignIn,
  checkStudentToken,
  DeviceLimitError,
  revokeSessionBySecret,
  type AdmittedSignIn,
} from "@/lib/student-devices";
import { queueFirstLoginEmail } from "@/lib/email/events";
import { parseIndianMobile, storedMobileVariants, INDIAN_MOBILE_ERROR } from "@/lib/indian-mobile";
import { signInWithGoogle, signInWithOtp, StudentSignInError, type SignInResult } from "@/lib/student-signin";

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS_IN_WINDOW = 8;

/** Device/session claims the jwt callback copies into the token (see lib/auth-student.config.ts). */
function deviceClaims(admitted: AdmittedSignIn) {
  return {
    deviceId: admitted.deviceId,
    sessionSecret: admitted.sessionSecret,
    sessionRowId: admitted.sessionRowId,
    authAt: admitted.authAt,
  };
}


export const {
  handlers,
  auth: studentServerAuth,
  signIn: studentSignIn,
  signOut: studentSignOut,
} = NextAuth(async () => {
  // Re-read on every request so an Admin API Manager save (Google OAuth /
  // MSG91 / login-method toggles) takes effect immediately, with no restart.
  // getAuthProviderConfig() is cheap (15s in-process cache); the raw
  // credential decrypt is skipped entirely unless Google is actually
  // configured, so an unconfigured Google provider costs nothing extra on
  // every student page load.
  const providerConfig = await getAuthProviderConfig();
  const googleCreds = providerConfig.google.configured
    ? await getGoogleCredentials()
    : { clientId: null, clientSecret: null };

  return {
  ...studentAuthConfig,
  providers: [
    Credentials({
      id: "password",
      name: "Password",
      credentials: {
        identifier: { label: "Email or Mobile", type: "text" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials, request) {
        const identifier = String(credentials?.identifier ?? "").trim().toLowerCase();
        const password = String(credentials?.password ?? "");
        const ipAddress = clientIpFromHeaders(request.headers);
        if (!identifier || !password) return null;
        if (!providerConfig.passwordEnabled) {
          throw new Error("Password login is currently disabled.");
        }
        // Platform Controls → Student Login (also Lockdown / Maintenance).
        // Refuses NEW sessions only; existing session cookies stay valid.
        await assertPlatformOpen("login");

        const windowStart = new Date(Date.now() - LOGIN_WINDOW_MS);
        const recentAttempts = await prisma.studentLoginAttempt.count({
          where: { identifier, ipAddress, createdAt: { gte: windowStart } },
        });
        if (recentAttempts >= MAX_ATTEMPTS_IN_WINDOW) {
          throw new Error("Too many login attempts. Please try again later.");
        }
        await assertStudentPasswordLoginAllowed(identifier, ipAddress);

        // The form is labelled "User ID or Email" — User IDs are stored upper-case (MTS-000123).
        // A verified mobile is stored as +91XXXXXXXXXX: match the other spellings a student may type too.
        const asMobile = parseIndianMobile(identifier);
        const student = await prisma.student.findFirst({
          where: {
            OR: [
              { email: identifier },
              { mobile: identifier },
              ...(asMobile ? [{ mobile: { in: storedMobileVariants(asMobile) } }] : []),
              { studentId: identifier.toUpperCase() },
            ],
          },
        });

        let success = false;
        if (student?.passwordHash && isStudentAuthEligible(student.status)) {
          success = await argon2.verify(student.passwordHash, password).catch(() => false);
        }

        // Device limit, before any session exists. A blocked device records
        // its own DEVICE_LIMIT attempt and throws the student-facing message.
        const admitted = student && success ? await admitCurrentRequestSignIn(student.id, "PASSWORD", identifier) : null;

        await prisma.studentLoginAttempt.create({
          data: { identifier, ipAddress, success, method: "PASSWORD", studentId: student?.id },
        });

        if (!student || !success || !admitted) return null;

        await prisma.student.update({ where: { id: student.id }, data: { lastLoginAt: new Date() } });
        await prisma.studentActivity.create({
          data: { studentId: student.id, activity: "LOGIN", metadata: { method: "password" } },
        });
        await queueFirstLoginEmail(student.id);

        return {
          id: student.id,
          studentId: student.studentId,
          name: student.name,
          email: student.email,
          authProvider: student.authProvider,
          ...deviceClaims(admitted),
        };
      },
    }),
    Credentials({
      id: "otp",
      name: "Mobile OTP",
      credentials: {
        mobile: { label: "Mobile", type: "text" },
        code: { label: "Code", type: "text" },
        mode: { label: "Mode", type: "text" },
        name: { label: "Name", type: "text" },
        email: { label: "Email", type: "text" },
      },
      async authorize(credentials, request) {
        // Indian mobiles only, always handled as E.164 (the OTP was sent to that form).
        const parsedMobile = parseIndianMobile(String(credentials?.mobile ?? ""));
        const code = String(credentials?.code ?? "");
        if (!code) return null;
        if (!parsedMobile) throw new Error(INDIAN_MOBILE_ERROR);
        // Shared with the mobile app: lib/student-signin.ts.
        const { student, admitted } = await signInWithOtp({
          mobile: parsedMobile,
          code,
          ip: clientIpFromHeaders(request.headers),
          mode: String(credentials?.mode ?? "login") === "register" ? "register" : "login",
          name: String(credentials?.name ?? ""),
          email: String(credentials?.email ?? ""),
          admit: admitCurrentRequestSignIn,
        });
        return {
          id: student.id,
          studentId: student.studentId,
          name: student.name,
          email: student.email,
          authProvider: student.authProvider,
          ...deviceClaims(admitted),
        };
      },
    }),
    ...(googleCreds.clientId && googleCreds.clientSecret
      ? [
          Google({
            clientId: googleCreds.clientId,
            clientSecret: googleCreds.clientSecret,
            // Always show Google's account chooser: without it, "Continue with
            // Google" right after Logout silently signs the same Google
            // account back in (on a shared device, the previous student).
            authorization: { params: { prompt: "select_account" } },
          }),
        ]
      : []),
  ],
  callbacks: {
    ...studentAuthConfig.callbacks,
    /**
     * Server-side session revocation. Student sessions are stateless JWTs,
     * so a deleted/suspended account's cookie would otherwise stay valid
     * until expiry. Every auth() call (pages, Server Actions, route
     * handlers — requireStudent() goes through here) re-checks the Student
     * row AND the device/session (checkStudentToken: revoked session,
     * revoked device, "log out all"); returning null makes Auth.js treat the
     * request as signed out and clear the cookie wherever it can write one.
     * Skipped on the sign-in call itself (`user` set), which just
     * authenticated against the DB and admitted the device.
     */
    async jwt(params) {
      const token = await studentAuthConfig.callbacks.jwt(params);
      if (params.user) return token;
      if (!token.studentDbId) return null;
      const check = await checkStudentToken({
        studentDbId: token.studentDbId,
        sid: token.sid,
        sref: token.sref,
        did: token.did,
        authAt: token.authAt,
        iat: typeof token.iat === "number" ? token.iat : undefined,
      });
      if (!check.ok) return null;
      // A pre-device-security token resolves its device from the cookie each request.
      if (check.deviceId) token.did = check.deviceId;
      return token;
    },
    async signIn({ user, account, profile }) {
      if (account?.provider !== "google") return true;

      const ipAddress = await getClientIp();

      // Platform Controls → Student Login. Account creation is gated inside
      // resolveGoogleStudent, so an existing student still signs in while
      // only registrations are paused.
      if (!(await isPlatformOpen("login"))) return "/login?error=LoginPaused";

      if (!providerConfig.google.enabled) {
        await prisma.studentLoginAttempt.create({
          data: { identifier: profile?.email?.toLowerCase() ?? "unknown", ipAddress, success: false, method: "GOOGLE" },
        });
        return false;
      }

      let student: SignInResult<AdmittedSignIn>["student"];
      let admitted: AdmittedSignIn;
      try {
        // Shared with the mobile app: lib/student-signin.ts.
        ({ student, admitted } = await signInWithGoogle({
          identity: {
            providerAccountId: account.providerAccountId,
            email: profile?.email ?? undefined,
            emailVerified: profile?.email_verified === true,
            name: profile?.name ?? null,
            picture: typeof profile?.picture === "string" ? profile.picture : null,
          },
          ip: ipAddress,
          admit: admitCurrentRequestSignIn,
        }));
      } catch (error) {
        if (error instanceof PlatformPausedError) return "/login?error=RegistrationPaused";
        if (error instanceof GoogleLinkUnverifiedError) return "/login?error=GoogleLinkUnverified";
        if (error instanceof DeviceLimitError) return "/login?error=DeviceLimit";
        if (error instanceof StudentSignInError) return false; // NO_EMAIL (no attempt row, as before) / ACCOUNT_BLOCKED (failed attempt recorded)
        throw error;
      }

      user.id = student.id;
      user.studentId = student.studentId;
      user.authProvider = student.authProvider;
      user.name = student.name;
      user.email = student.email;
      Object.assign(user, deviceClaims(admitted));

      return true;
    },
  },
  events: {
    async signOut(message) {
      const token = "token" in message ? message.token : undefined;
      try {
        if (token?.sid) await revokeSessionBySecret(token.sid as string, "LOGOUT");
      } catch {
        // best-effort; the JWT cookie is cleared regardless
      }
      try {
        await prisma.studentLoginAttempt.create({
          data: {
            identifier: (token?.studentId as string | undefined) ?? "unknown",
            ipAddress: "n/a",
            success: true,
            method: "LOGOUT",
            studentId: token?.studentDbId as string | undefined,
          },
        });
      } catch {
        // best-effort telemetry only — never block sign-out on a logging failure
      }
    },
  },
  };
});
