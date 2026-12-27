import { NextRequest, NextResponse } from "next/server";
import { forwardToBackend, sessionToken, unauthorized, upstreamError, validateJsonRequest } from "@/lib/kassa-server";

type Context = { params: Promise<{ expenseId: string }> };

// Edit or delete one expense. The API decides who may do it (owners only).
async function handle(request: NextRequest, context: Context, method: "PATCH" | "DELETE") {
  const token = sessionToken(request);
  if (!token) return unauthorized();
  const { expenseId } = await context.params;
  const businessId = request.nextUrl.searchParams.get("businessId") ?? "";
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  if (!uuid.test(expenseId) || !uuid.test(businessId)) return NextResponse.json({ message: "Not found" }, { status: 404 });
  const invalid = validateJsonRequest(request);
  if (invalid) return invalid;
  let body: unknown;
  try { body = await request.json(); }
  catch { return NextResponse.json({ message: "Invalid JSON" }, { status: 400 }); }
  try {
    const result = await forwardToBackend("/expenses/" + expenseId + "?businessId=" + businessId, {
      method, token, ...(method === "PATCH" ? { body } : {}),
    });
    return NextResponse.json(result.body, { status: result.status, headers: { "Cache-Control": "private, no-store" } });
  } catch { return upstreamError(); }
}

export function PATCH(request: NextRequest, context: Context) { return handle(request, context, "PATCH"); }
export function DELETE(request: NextRequest, context: Context) { return handle(request, context, "DELETE"); }
