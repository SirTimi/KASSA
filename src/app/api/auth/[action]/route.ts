import { NextRequest, NextResponse } from "next/server";
import {
  REMEMBER_COOKIE, SESSION_COOKIE, forwardToBackend, upstreamError, validateJsonRequest, sessionToken, unauthorized,
} from "@/lib/kassa-server";

type RouteContext = { params: Promise<{ action: string }> };

export async function POST(request: NextRequest, { params }: RouteContext) {
  const { action } = await params;
  if (!["register", "login", "register-invite", "forgot-password", "reset-password", "send-email-code", "verify-email", "signup-verify", "change-password"].includes(action)) {
    return NextResponse.json({ message: "Not found" }, { status: 404 });
  }
  const invalid = validateJsonRequest(request);
  if (invalid) return invalid;

  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return NextResponse.json({ message: "Invalid JSON" }, { status: 400 });
  }

  try {
    if (action === "send-email-code" || action === "verify-email" || action === "change-password") {
      const token = sessionToken(request);
      if (!token) return unauthorized();
      const { status, body } = await forwardToBackend("/auth/" + action, { method: "POST", token, body: input, timeoutMs: 30_000 });
      const response = NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
      if (action === "change-password" && status >= 200 && status < 300) {
        // A new password ends every session on the server; drop this browser's too.
        response.cookies.delete(SESSION_COOKIE);
        response.cookies.delete(REMEMBER_COOKIE);
      }
      return response;
    }
    const backendPath = action === "register-invite"
      ? "/staff-branches/invitations/register"
      : action === "signup-verify" ? "/auth/signup/verify" : "/auth/" + action;
    const { status, body } = await forwardToBackend(backendPath, { method: "POST", body: input, timeoutMs: 30_000 });
    if (status < 200 || status >= 300) {
      return NextResponse.json(body, { status });
    }

    if (action === "forgot-password" || action === "reset-password") {
      const response = NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
      if (action === "reset-password") {
        response.cookies.delete(SESSION_COOKIE);
        response.cookies.delete(REMEMBER_COOKIE);
      }
      return response;
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ message: "Authentication response was incomplete." }, { status: 502 });
    }
    // With email verification on, sign-up creates no session until the emailed
    // code is confirmed. There is nothing to store in cookies yet.
    if (action === "register" && (body as Record<string, unknown>).pendingVerification === true) {
      return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
    }
    const { accessToken, expiresInSeconds, refreshToken, refreshExpiresInSeconds, ...safeBody } =
      body as Record<string, unknown>;
    if (typeof accessToken !== "string" || !accessToken) {
      return NextResponse.json({ message: "Authentication response was incomplete." }, { status: 502 });
    }
    const rememberMe = action === "login" &&
      input !== null && typeof input === "object" && !Array.isArray(input) &&
      (input as Record<string, unknown>).rememberMe === true;

    // Do not leak either token to browser JavaScript; both are HttpOnly cookies.
    if (rememberMe && (typeof refreshToken !== "string" || !refreshToken)) {
      return NextResponse.json({ message: "Remembered session could not be started." }, { status: 502 });
    }

    // On a successful new login, revoke any previously remembered session
    // for this browser, including when the checkbox is now unchecked.
    const previousRememberToken = request.cookies.get(REMEMBER_COOKIE)?.value;
    if (previousRememberToken) {
      try {
        await forwardToBackend("/auth/logout", {
          method: "POST", body: { refreshToken: previousRememberToken },
        });
      } catch {
        // Clearing the old cookie still prevents using that session locally.
      }
    }

    const response = NextResponse.json(safeBody, { status });
    const settings = {
      httpOnly: true as const,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax" as const,
      path: "/",
    };
    response.cookies.set(SESSION_COOKIE, accessToken, {
      ...settings,
      ...(rememberMe
        ? { maxAge: typeof expiresInSeconds === "number" ? Math.min(expiresInSeconds, 900) : 900 }
        : {}),
    });
    if (typeof refreshToken === "string" && refreshToken) {
      // Every sign-in carries a refresh token so the 15-minute access token can
      // be renewed. "Remember me" keeps this cookie for 30 days; without it the
      // cookie ends when the browser closes (and after one day on the server).
      response.cookies.set(REMEMBER_COOKIE, refreshToken, {
        ...settings,
        ...(rememberMe
          ? { maxAge: typeof refreshExpiresInSeconds === "number"
              ? Math.min(refreshExpiresInSeconds, 30 * 86400) : 30 * 86400 }
          : {}),
      });
    } else {
      // An older API that issues no refresh token: do not keep a stale one.
      response.cookies.delete(REMEMBER_COOKIE);
    }
    return response;
  } catch {
    // A timed-out registration can still commit on the backend. Never retry
    // a write automatically or claim the account was not created.
    if (action === "register" || action === "register-invite") {
      return NextResponse.json({
        code: "REGISTRATION_UNCONFIRMED",
        message: "We could not confirm your account creation. Try signing in with your email and password before registering again.",
      }, { status: 502, headers: { "Cache-Control": "no-store" } });
    }
    return upstreamError();
  }
}
