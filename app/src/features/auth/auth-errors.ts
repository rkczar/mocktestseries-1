import { ApiRequestError } from '@/lib/api';

/** Friendly copy for the password-auth error codes; everything else keeps the server message. */
export function authErrorMessage(e: unknown): string {
  if (e instanceof ApiRequestError) {
    switch (e.code) {
      case 'INVALID_CREDENTIALS': return 'Wrong User ID, email, mobile or password. Please check and try again.';
      case 'RATE_LIMITED': return 'Too many attempts. Please wait a few minutes and try again.';
      case 'OTP_INVALID': return 'That code is not correct. Check it and try again.';
      case 'OTP_EXPIRED': return 'That code has expired. Request a new one.';
      case 'ACCOUNT_EXISTS': return 'An account with this email or mobile already exists.';
      case 'NETWORK': return 'No connection. Check your internet and try again.';
    }
    return e.message;
  }
  return 'Something went wrong. Please try again.';
}

export const isValidEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s.trim());
export const MIN_PASSWORD = 8;
