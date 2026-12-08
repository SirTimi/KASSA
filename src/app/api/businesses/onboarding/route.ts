import { NextRequest, NextResponse } from "next/server";
import {
  forwardToBackend, sessionToken, unauthorized, upstreamError, validateJsonRequest,
} from "@/lib/kassa-server";

export async function POST(request: NextRequest) {
  const token = sessionToken(request);
  if (!token) return unauthorized();
  const invalid = validateJsonRequest(request);
  if (invalid) return invalid;

  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return NextResponse.json({ message: "Invalid JSON" }, { status: 400 });
  }

  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return NextResponse.json({ message: "Invalid onboarding data." }, { status: 400 });
  }
  const { expectedUserId, ...onboarding } = input as Record<string, unknown>;
  if (typeof expectedUserId !== "string" || !expectedUserId) {
    return NextResponse.json({ message: "Refresh the onboarding page and sign in before submitting." }, { status: 400 });
  }

  try {
    // Verify against the same server-side token used for creation. Never trust
    // a client-supplied identity as authorization, or submit an old form under
    // a different account after reauthentication in another tab.
    const profile = await forwardToBackend("/auth/me", { token });
    if (profile.status !== 200) return NextResponse.json(profile.body, { status: profile.status });
    const user = profile.body;
    if (!user || typeof user !== "object" || !("id" in user) || user.id !== expectedUserId) {
      return NextResponse.json({ code: "ONBOARDING_ACCOUNT_CHANGED", message: "Sign in to the account that started this setup." }, { status: 409 });
    }
    const { status, body } = await forwardToBackend("/businesses/onboarding", {
      method: "POST", token, body: onboarding,
    });
    return NextResponse.json(body, { status });
  } catch {
    return upstreamError();
  }
}
