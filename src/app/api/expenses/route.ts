import { NextRequest, NextResponse } from "next/server";
import { authenticatedRead, forwardToBackend, sessionToken, unauthorized, upstreamError, validateJsonRequest } from "@/lib/kassa-server";

export function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams.toString();
  return authenticatedRead(request, "/expenses" + (query ? "?" + query : ""));
}

export async function POST(request: NextRequest) {
  const token = sessionToken(request);
  if (!token) return unauthorized();
  const invalid = validateJsonRequest(request);
  if (invalid) return invalid;
  let body: unknown;
  try { body = await request.json(); }
  catch { return NextResponse.json({ message: "Invalid JSON" }, { status: 400 }); }
  try {
    const result = await forwardToBackend("/expenses", { method: "POST", token, body });
    return NextResponse.json(result.body, { status: result.status, headers: { "Cache-Control": "private, no-store" } });
  } catch { return upstreamError(); }
}
