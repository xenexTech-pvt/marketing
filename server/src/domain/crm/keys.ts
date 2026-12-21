// How an email and a phone are compared. Two contacts with the same key are the same person.
import { asciiDigits, foldText, plainText, stripInvisible } from '../../text/normalise.ts';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The text to store: invisible characters out, spaces tidy, case as written. */
export const cleanEmail = (s: string): string => plainText(stripInvisible(s));
/** The comparison key, or null when the text is not an email. Look-alike letters and accents fold, so a disguised copy matches. */
export function emailKey(s: string): string | null {
  const k = foldText(s);
  return EMAIL.test(k) && k.length <= 254 ? k : null;
}

/**
 * The comparison key of a phone: digits only (digits of any script read as ASCII), a leading 00 dropped, and a Nepal mobile
 * written without its country code (ten digits starting 97 or 98) given 977. Null when it is not 7 to 15 digits.
 */
export function phoneKey(s: string): string | null {
  let d = asciiDigits(stripInvisible(s)).replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (/^9[78]\d{8}$/.test(d)) d = `977${d}`;
  return d.length >= 7 && d.length <= 15 ? d : null;
}

export const cleanPhone = (s: string): string => plainText(stripInvisible(s));

/** a***@d***.com: enough to recognise, not enough to use. */
export const maskEmail = (e: string): string => {
  const [local = '', domain = ''] = e.split('@');
  const dot = domain.lastIndexOf('.');
  return `${local.slice(0, 1)}***@${domain.slice(0, 1)}***${dot > 0 ? domain.slice(dot) : ''}`;
};
export const maskPhone = (p: string): string => {
  const d = p.replace(/\D/g, '');
  return d.length > 4 ? `${'*'.repeat(d.length - 2)}${d.slice(-2)}` : '****';
};
