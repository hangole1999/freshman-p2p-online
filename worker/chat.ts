/** Room chat validates shape, length and control characters. No word list is bundled. */
export function chatText(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 160) return null;
  const text = value.normalize('NFC').replace(/[\r\n\t]+/g, ' ').trim();
  if (!text || text.length > 160 || /[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/u.test(text)) return null;
  return text;
}
