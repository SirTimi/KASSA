import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

const digest = (value: string) => createHash('sha256').update(value).digest();

// Rate limits are counted per client IP address. The web app calls this API
// from its own server, so without help every web user would share that one
// server's IP. The web server therefore forwards the browser's IP together
// with a shared secret. The secret proves the header came from our web server;
// without it anyone could send a made-up IP and dodge the limits.
@Injectable()
export class ClientIpThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, any>): Promise<string> {
    const secret = process.env.KASSA_PROXY_SECRET ?? '';
    const supplied = req.headers?.['x-kassa-proxy-secret'];
    const forwarded = req.headers?.['x-kassa-client-ip'];
    if (secret.length >= 32 && typeof supplied === 'string' && typeof forwarded === 'string' &&
        isIP(forwarded) !== 0 && timingSafeEqual(digest(supplied), digest(secret))) {
      return super.getTracker({ ip: forwarded });
    }
    // Mobile and other direct callers: the address Express worked out from
    // the trusted proxy setting in main.ts.
    return super.getTracker(req);
  }
}
