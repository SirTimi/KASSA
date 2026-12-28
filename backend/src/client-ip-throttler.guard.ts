import { ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import {
  InjectThrottlerOptions, InjectThrottlerStorage, ThrottlerGuard,
  type ThrottlerModuleOptions, type ThrottlerStorage,
} from '@nestjs/throttler';
import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { AccessTokenGuard } from './auth/access-token.guard';

const digest = (value: string) => createHash('sha256').update(value).digest();

// Who a rate limit is counted against.
//
// Routes that need a sign-in are counted per signed-in person. A whole shop
// usually shares one internet address, so counting those by address made every
// cashier in the building share a single allowance and produced "Too Many
// Requests" in ordinary busy use.
//
// Public routes (sign-in, sign-up, password reset, webhooks) are still counted
// per client IP address, whatever token is attached, so a signed-in person
// gets no extra guesses at someone else's password.
//
// The web app calls this API from its own server, so without help every web
// user would share that one server's IP. The web server therefore forwards the
// browser's IP together with a shared secret. The secret proves the header
// came from our web server; without it anyone could send a made-up IP and
// dodge the limits.
@Injectable()
export class ClientIpThrottlerGuard extends ThrottlerGuard {
  constructor(
    @InjectThrottlerOptions() options: ThrottlerModuleOptions,
    @InjectThrottlerStorage() storageService: ThrottlerStorage,
    reflector: Reflector,
    private readonly jwt: JwtService,
  ) { super(options, storageService, reflector); }

  /** The signed-in person, when this route requires one and the token is genuine and unexpired. */
  private signedInUser(req: Record<string, any>, context?: ExecutionContext): string | null {
    if (!context) return null;
    const guards: unknown[] = [
      ...(Reflect.getMetadata('__guards__', context.getHandler()) ?? []),
      ...(Reflect.getMetadata('__guards__', context.getClass()) ?? []),
    ];
    if (!guards.includes(AccessTokenGuard)) return null;
    const parts = typeof req.headers?.authorization === 'string' ? req.headers.authorization.split(' ') : [];
    if (parts.length !== 2 || parts[0] !== 'Bearer' || !parts[1]) return null;
    try {
      // Signature, expiry, issuer and audience are checked here. Whether the
      // account still exists is checked by AccessTokenGuard, after this guard.
      const payload = this.jwt.verify<{ sub?: unknown; scope?: unknown }>(parts[1]);
      return payload.scope === 'access' && typeof payload.sub === 'string' && payload.sub ? payload.sub : null;
    } catch { return null; }
  }

  protected async getTracker(req: Record<string, any>, context?: ExecutionContext): Promise<string> {
    const user = this.signedInUser(req, context);
    if (user) return 'user:' + user;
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
