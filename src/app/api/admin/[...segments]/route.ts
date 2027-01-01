import { NextRequest, NextResponse } from "next/server";
import { adminSessionFrom, forwardToBackend, sessionToken, setAdminSession, unauthorized, upstreamError, validateJsonRequest } from "@/lib/kassa-server";

type Context = { params: Promise<{ segments: string[] }> };

// The admin panel's requests. Only the listed routes are passed on, and the
// API checks the administrator's role itself on every one of them.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Method = "GET" | "PATCH" | "POST";

const TWO_STEP = ["setup", "confirm", "verify", "lock"];

function resolvePath(segments: string[], method: Method): string | null {
  if (segments.length === 2 && segments[0] === "two-step") return method === "POST" && TWO_STEP.includes(segments[1]) ? `two-step/${segments[1]}` : null;
  if (segments.length === 1) {
    if (method === "GET" && ["me", "plans", "audit-log", "businesses", "admins", "stats", "payments", "users"].includes(segments[0])) return segments[0];
    if (method === "POST" && segments[0] === "admins") return "admins";
    if (method === "PATCH" && segments[0] === "plans") return "plans";
    return null;
  }
  if (!UUID.test(segments[1])) return null;
  if (segments[0] === "admins") {
    if (method === "PATCH" && segments.length === 2) return `admins/${segments[1]}`;
    if (method === "POST" && segments.length === 3 && ["remove", "reset-two-step"].includes(segments[2])) return `admins/${segments[1]}/${segments[2]}`;
    return null;
  }
  if (segments[0] === "payments") return method === "POST" && segments.length === 3 && segments[2] === "recheck" ? `payments/${segments[1]}/recheck` : null;
  if (segments[0] === "users") return method === "POST" && segments.length === 3 && ["suspend", "unsuspend"].includes(segments[2]) ? `users/${segments[1]}/${segments[2]}` : null;
  if (segments[0] !== "businesses") return null;
  if (method === "GET" && segments.length === 2) return `businesses/${segments[1]}`;
  if (method === "POST" && segments.length === 3 && segments[2] === "grant-plan") return `businesses/${segments[1]}/grant-plan`;
  return null;
}

async function handler(request: NextRequest, context: Context, method: Method) {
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
    const result = await forwardToBackend(`/admin/${path}${query ? `?${query}` : ""}`, { method, token, adminSession: adminSessionFrom(request), ...(method !== "GET" ? { body } : {}) });
    // A code was accepted: the session goes into a cookie scripts cannot read, never into the page.
    let sessionToSet: string | null | undefined;
    if (result.status === 200 && (path === "two-step/confirm" || path === "two-step/verify") && result.body && typeof result.body === "object") {
      const { sessionToken: issued, ...rest } = result.body as Record<string, unknown>;
      if (typeof issued === "string") { sessionToSet = issued; result.body = rest; }
    }
    if (path === "two-step/lock") sessionToSet = null;
    const response = NextResponse.json(result.body, { status: result.status });
    if (sessionToSet !== undefined) setAdminSession(response, sessionToSet);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch { return upstreamError(); }
}

export function GET(request: NextRequest, context: Context) { return handler(request, context, "GET"); }
export function PATCH(request: NextRequest, context: Context) { return handler(request, context, "PATCH"); }
export function POST(request: NextRequest, context: Context) { return handler(request, context, "POST"); }
