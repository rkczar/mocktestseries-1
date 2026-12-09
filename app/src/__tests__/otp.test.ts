import { isValidOtp, maskMobile, normalizeIndianMobile } from '@/features/auth/otp';

describe('otp helpers', () => {
  it.each([
    ['9876543210', '9876543210'],
    ['+91 98765-43210', '9876543210'],
    ['09876543210', '9876543210'],
    ['919876543210', '9876543210'],
    ['5876543210', null],
    ['98765', null],
    ['abc', null],
  ])('normalizes %s', (input, out) => expect(normalizeIndianMobile(input)).toBe(out));

  it('validates 6 digits', () => {
    expect(isValidOtp('123456')).toBe(true);
    expect(isValidOtp('12345')).toBe(false);
    expect(isValidOtp('12345a')).toBe(false);
  });

  it('masks the number', () => expect(maskMobile('9876543210')).toBe('+91 98•••••210'));
});
