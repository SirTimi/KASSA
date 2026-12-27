import { NextRequest, NextResponse } from "next/server";
import { authenticatedRead, forwardToBackend, sessionToken, unauthorized, upstreamError, validateJsonRequest } from "@/lib/kassa-server";

// If a short-lived JWT has expired, this also restores it from a valid
// HttpOnly Remember Me cookie without exposing the refresh token to the client.
export async function GET(request: NextRequest) {
  return authenticatedRead(request, "/auth/me");
}

// Update your own name and phone number. The API accepts nothing else here.
export async function PATCH(request: NextRequest) {
  const token = sessionToken(request);
  if (!token) return unauthorized();
  const invalid = validateJsonRequest(request);
  if (invalid) return invalid;
  let body: unknown;
  try { body = await request.json(); }
  catch { return NextResponse.json({ message: "Invalid JSON" }, { status: 400 }); }
  try {
    const result = await forwardToBackend("/auth/me", { method: "PATCH", token, body });
    return NextResponse.json(result.body, { status: result.status, headers: { "Cache-Control": "private, no-store" } });
  } catch { return upstreamError(); }
}
