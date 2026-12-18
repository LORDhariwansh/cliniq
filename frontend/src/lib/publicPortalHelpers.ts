export function normalizeIndianPhoneDigits(raw: string | null | undefined): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length >= 10) return digits.slice(-10);
  return digits;
}

export function isValidIndianMobile(raw: string | null | undefined): boolean {
  return /^[6-9]\d{9}$/.test(normalizeIndianPhoneDigits(raw));
}

export function formatSlotTimeLabel(hhmm: string): string {
  const [hStr, mStr] = String(hhmm || '00:00').split(':');
  const h = Number(hStr || 0);
  const m = Number(mStr || 0);
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}
