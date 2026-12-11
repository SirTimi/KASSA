import { NextRequest, NextResponse } from "next/server";
import {
  forwardToBackend, sessionToken, unauthorized, upstreamError,
  validateJsonRequest, SESSION_COOKIE, REMEMBER_COOKIE,
} from "@/lib/kassa-server";

export async function DELETE(request: NextRequest) {
  const token = sessionToken(request);
  if (!token) return unauthorized();
  const invalid = validateJsonRequest(request);
  if (invalid) return invalid;

  let input: unknown;
  try { input = await request.json(); }
  catch { return NextResponse.json({ message: "Invalid JSON" }, { status: 400 }); }

  try {
    let body = input;
    if (input && typeof input === "object" && !Array.isArray(input) && "expectedUserId" in input) {
      const { expectedUserId, ...details } = input as Record<string, unknown>;
      if (typeof expectedUserId !== "string" || !expectedUserId) {
        return NextResponse.json({ message: "Confirm your signed-in account again." }, { status: 400 });
      }
      const current = await forwardToBackend("/auth/me", { token });
      if (current.status !== 200) return NextResponse.json(current.body, { status: current.status });
      if (!current.body || typeof current.body !== "object" || !("id" in current.body) ||
          current.body.id !== expectedUserId) {
        return NextResponse.json({ message: "The signed-in account has changed. Refresh and check your account before deleting." }, { status: 409 });
      }
      body = details;
    }
    const result = await forwardToBackend("/auth/me", {
      method: "DELETE", token, body,
    });
    const response = NextResponse.json(result.body, {
      status: result.status,
      headers: { "Cache-Control": "no-store" },
    });
    if (result.status >= 200 && result.status < 300) {
      response.cookies.delete(SESSION_COOKIE);
      response.cookies.delete(REMEMBER_COOKIE);
    }
    return response;
  } catch { return upstreamError(); }
}
