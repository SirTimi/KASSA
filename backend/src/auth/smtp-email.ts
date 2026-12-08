import { ServiceUnavailableException } from '@nestjs/common';

export function smtpConfig() {
  const host = process.env.SMTP_HOST?.trim();
  const port = Number(process.env.SMTP_PORT || '465');
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASSWORD;
  const from = process.env.SMTP_FROM?.trim() || user;
  const address = /^[^\s@<>\r\n,;]+@[^\s@<>\r\n,;]+\.[^\s@<>\r\n,;]+$/;
  if (!host || !/^[A-Za-z0-9.-]+$/.test(host) || ![465, 587].includes(port) ||
      !user || !address.test(user) || !pass || !from || !address.test(from)) {
    throw new ServiceUnavailableException('Email delivery is temporarily unavailable.');
  }
  return { host, port, user, pass, from };
}

type Mail = { from: { name: string; address: string }; to: string; subject: string; text: string };
type Transport = { sendMail(mail: Mail): Promise<{ accepted: unknown[] }> };
export async function sendSmtpEmail(config: ReturnType<typeof smtpConfig>, to: string, subject: string, text: string) {
  const mailer = require('nodemailer') as { createTransport(options: Record<string, unknown>): Transport };
  const transport = mailer.createTransport({
    host: config.host, port: config.port, secure: config.port === 465,
    requireTLS: config.port === 587, auth: { user: config.user, pass: config.pass },
    tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 6000,
    dnsTimeout: 5000, logger: false, debug: false, disableFileAccess: true, disableUrlAccess: true,
  });
  const result = await transport.sendMail({ from: { name: 'KASSA', address: config.from }, to, subject, text });
  if (!result.accepted?.length) throw new Error('SMTP server did not accept the message');
}
