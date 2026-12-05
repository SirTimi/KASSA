import { ServiceUnavailableException } from '@nestjs/common';

export function recoveryConfig() {
  const key = process.env.RESEND_API_KEY?.trim();
  const from = process.env.PASSWORD_RESET_FROM?.trim();
  const configured = process.env.PASSWORD_RESET_ORIGIN?.trim();
  try {
    if (!key || !from || !configured) throw new Error('Missing recovery configuration');
    const url = new URL(configured);
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
        (url.protocol !== 'https:' && !(process.env.NODE_ENV !== 'production' && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))) throw new Error('Invalid origin');
    return { key, from, origin: url.origin };
  } catch {
    throw new ServiceUnavailableException('Password recovery is temporarily unavailable.');
  }
}

export async function sendRecoveryEmail(config: ReturnType<typeof recoveryConfig>, email: string, token: string) {
  // The fragment keeps the token out of HTTP access logs and Referer headers.
  const link = config.origin + '/reset-password#token=' + encodeURIComponent(token);
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + config.key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: config.from, to: [email], subject: 'Reset your KASSA password',
      text: 'Open this link to reset your KASSA password: ' + link + '\n\nThe link expires in 30 minutes. If you did not request a reset, ignore this message.',
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error('Recovery email provider rejected the request');
}
