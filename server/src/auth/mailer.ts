import { mkdirSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import nodemailer, { type Transporter } from 'nodemailer';
import { config } from '../config.ts';
import { logger } from '../log.ts';

export type Mail = { to: string; subject: string; text: string; html?: string; headers?: Record<string, string> };

type Sent = { to: string; subject: string; text: string; headers?: Record<string, string> };
/** What tests read: every mail sent since the last clear. Only filled outside production. */
export const outbox: Sent[] = [];

let transport: Transporter | undefined;

/**
 * Sends one email over SMTP_URL. Without SMTP_URL (development and tests only: production refuses to start without it)
 * the mail goes to `server/.outbox/` and to `outbox`, with no link in the logs.
 * A link token is never logged in production.
 */
export async function sendMail(m: Mail): Promise<void> {
  if (process.env.NODE_ENV === 'production' && config.SMTP_URL) {
    transport ??= nodemailer.createTransport(config.SMTP_URL);
    await transport.sendMail({ from: config.MAIL_FROM, to: m.to, subject: m.subject, text: m.text, html: m.html, headers: m.headers });
    logger.info({ to: m.to, subject: m.subject }, 'mail sent');
    return;
  }
  outbox.push({ to: m.to, subject: m.subject, text: m.text, ...(m.headers ? { headers: m.headers } : {}) });
  if (process.env.VITEST) return;
  const dir = new URL('../../.outbox/', import.meta.url);
  mkdirSync(dir, { recursive: true, mode:0o700 });
  writeFileSync(new URL(`${Date.now()}-${randomBytes(3).toString('hex')}.txt`, dir), `To: ${m.to}\nSubject: ${m.subject}\n\n${m.text}\n`,{mode:0o600});
  logger.info({ to: m.to, subject: m.subject }, 'mail written to server/.outbox (no SMTP_URL)');
}
