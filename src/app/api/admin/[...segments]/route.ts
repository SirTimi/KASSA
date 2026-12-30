import { NextRequest, NextResponse } from "next/server";
import { forwardToBackend, sessionToken, unauthorized, upstreamError, validateJsonRequest } from "@/lib/kassa-server";

type Context = { params: Promise<{ segments: string[] }> };

// The admin panel's requests. Only the listed routes are passed on, and the
// API checks the administrator's role itself on every one of them.
function resolvePath(segments: string[], method: "GET" | "PATCH"): string | null {
  if (segments.length !== 1) return null;
  if (method === "GET" && ["me", "plans", "audit-log"].includes(segments[0])) return segments[0];
  if (method === "PATCH" && segments[0] === "plans") return "plans";
  return null;
}

async function handler(request: NextRequest, context: Context, method: "GET" | "PATCH") {
  const token = sessionToken(request);
  if (!token) return unauthorized();
  const { segments } = await context.params;
  const path = resolvePath(segments, method);
  if (!path) return NextResponse.json({ message: "Not found" }, { status: 404 });
  let body: unknown;
  if (method !== "GET") {
    const invalid = validateJsonRequest(request);
    if (invalid) return invalid;
    try { body = await request.json(); } catch { return NextResponse.json({ message: "Invalid JSON" }, { status: 400 }); }
  }
  try {
    const query = method === "GET" ? request.nextUrl.searchParams.toString() : "";
    const result = await forwardToBackend(`/admin/${path}${query ? `?${query}` : ""}`, { method, token, ...(method !== "GET" ? { body } : {}) });
    const response = NextResponse.json(result.body, { status: result.status });
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch { return upstreamError(); }
}

export function GET(request: NextRequest, context: Context) { return handler(request, context, "GET"); }
export function PATCH(request: NextRequest, context: Context) { return handler(request, context, "PATCH"); }
