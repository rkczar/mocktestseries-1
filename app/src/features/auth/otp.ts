/** Indian mobile: accepts "98765 43210", "+91 98765-43210", "098765..." → "9876543210"; null when invalid. */
export function normalizeIndianMobile(input: string): string | null {
  let d = input.replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}

export const isValidOtp = (code: string) => /^\d{6}$/.test(code);

export function maskMobile(m: string) {
  return `+91 ${m.slice(0, 2)}•••••${m.slice(-3)}`;
}

/** Same rule as the server and the website's Create Account: 2–80 characters after collapsing spaces. */
export const isFullName = (name: string) => {
  const n = name.trim().replace(/\s+/g, ' ');
  return n.length >= 2 && n.length <= 80;
};
