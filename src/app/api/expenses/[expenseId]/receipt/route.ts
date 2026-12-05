import { NextRequest, NextResponse } from "next/server";
import { forwardRawToBackend, sessionToken, unauthorized, upstreamError, validateSameOrigin } from "@/lib/kassa-server";

type Context = { params: Promise<{ expenseId: string }> };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const maxBody = 2 * 1024 * 1024 + 16 * 1024;

async function receiptPath(request: NextRequest, context: Context) {
  const { expenseId } = await context.params;
  const businessId = request.nextUrl.searchParams.get("businessId") ?? "";
  if (!uuid.test(expenseId) || !uuid.test(businessId)) return null;
  return "/expenses/" + expenseId + "/receipt?businessId=" + businessId;
}

async function backendError(response: Response) {
  const data = await response.json().catch(() => ({ message: "Receipt request failed." }));
  return NextResponse.json(data, { status: response.status, headers: { "Cache-Control": "private, no-store" } });
}

export async function GET(request: NextRequest, context: Context) {
  const token = sessionToken(request);
  if (!token) return unauthorized();
  const path = await receiptPath(request, context);
  if (!path) return NextResponse.json({ message: "Invalid expense or business ID" }, { status: 400 });
  try {
    const response = await forwardRawToBackend(path, token);
    if (!response.ok) return backendError(response);
    return new NextResponse(response.body, { status: response.status, headers: {
      "Content-Type": response.headers.get("content-type") ?? "application/octet-stream",
      "Content-Disposition": response.headers.get("content-disposition") ?? "attachment",
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    } });
  } catch { return upstreamError(); }
}

export async function POST(request: NextRequest, context: Context) {
  const token = sessionToken(request);
  if (!token) return unauthorized();
  const invalid = validateSameOrigin(request);
  if (invalid) return invalid;
  const path = await receiptPath(request, context);
  if (!path) return NextResponse.json({ message: "Invalid expense or business ID" }, { status: 400 });
  const contentType = request.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data;\s*boundary=/i.test(contentType)) return NextResponse.json({ message: "Multipart receipt required" }, { status: 415 });
  if (Number(request.headers.get("content-length") ?? 0) > maxBody) return NextResponse.json({ message: "Receipt must be up to 2 MB" }, { status: 413 });
  if (!request.body) return NextResponse.json({ message: "Select a receipt file" }, { status: 400 });
  try {
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBody) {
        await reader.cancel();
        return NextResponse.json({ message: "Receipt must be up to 2 MB" }, { status: 413 });
      }
      chunks.push(value);
    }
    const body = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
    const response = await forwardRawToBackend(path, token, { method: "POST", contentType, body });
    if (!response.ok) return backendError(response);
    const result = await response.json();
    return NextResponse.json(result, { status: response.status, headers: { "Cache-Control": "private, no-store" } });
  } catch { return upstreamError(); }
}
