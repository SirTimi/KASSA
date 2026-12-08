import { ServiceUnavailableException } from '@nestjs/common';
import { smtpConfig, sendSmtpEmail } from './smtp-email';

export function recoveryConfig() {
  const configured = process.env.PASSWORD_RESET_ORIGIN?.trim();
  try {
    const smtp = smtpConfig();
    if (!configured) throw new Error('Missing recovery origin');
    const url = new URL(configured);
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
        (url.protocol !== 'https:' && !(process.env.NODE_ENV !== 'production' && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))) throw new Error('Invalid origin');
    return { smtp, origin: url.origin };
  } catch {
    throw new ServiceUnavailableException('Password recovery is temporarily unavailable.');
  }
}

export async function sendRecoveryEmail(config: ReturnType<typeof recoveryConfig>, email: string, token: string) {
  const link = config.origin + '/reset-password#token=' + encodeURIComponent(token);
  await sendSmtpEmail(config.smtp, email, 'Reset your KASSA password',
    'Open this link to reset your KASSA password: ' + link + '\n\nThe link expires in 30 minutes. If you did not request a reset, ignore this message.');
}
