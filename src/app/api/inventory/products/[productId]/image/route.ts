import { NextRequest, NextResponse } from "next/server";
import { forwardRawToBackend, forwardToBackend, sessionToken, unauthorized, upstreamError, validateSameOrigin } from "@/lib/kassa-server";

type Context = { params: Promise<{ productId: string }> };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const maxBody = 1024 * 1024 + 16 * 1024;

async function target(request: NextRequest, context: Context, needsBranch: boolean): Promise<string | null> {
  const { productId } = await context.params;
  const businessId = request.nextUrl.searchParams.get("businessId") ?? "";
  const branchId = request.nextUrl.searchParams.get("branchId") ?? "";
  if (!uuid.test(productId) || !uuid.test(businessId) || (needsBranch && !uuid.test(branchId))) return null;
  return "/inventory/products/" + productId + "/image?businessId=" + businessId + (needsBranch ? "&branchId=" + branchId : "");
}

async function backendError(response: Response) {
  const data = await response.json().catch(() => ({ message: "Photo request failed." }));
  return NextResponse.json(data, { status: response.status, headers: { "Cache-Control": "private, no-store" } });
}

// The photo itself, for <img> tags. Only signed-in members of the business get it.
export async function GET(request: NextRequest, context: Context) {
  const token = sessionToken(request);
  if (!token) return unauthorized();
  const path = await target(request, context, false);
  if (!path) return NextResponse.json({ message: "Invalid product or business ID" }, { status: 400 });
  try {
    const response = await forwardRawToBackend(path, token);
    if (!response.ok) return backendError(response);
    const type = response.headers.get("content-type") ?? "";
    if (!/^image\/(png|jpeg|webp)$/.test(type)) return NextResponse.json({ message: "Photo unavailable." }, { status: 502 });
    return new NextResponse(response.body, { status: 200, headers: {
      "Content-Type": type, "Content-Disposition": "inline",
      // The address carries a version that changes with the photo.
      "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff",
    } });
  } catch { return upstreamError(); }
}

export async function POST(request: NextRequest, context: Context) {
  const token = sessionToken(request);
  if (!token) return unauthorized();
  const invalid = validateSameOrigin(request);
  if (invalid) return invalid;
  const path = await target(request, context, true);
  if (!path) return NextResponse.json({ message: "Invalid product, business or branch ID" }, { status: 400 });
  const contentType = request.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data;\s*boundary=/i.test(contentType)) return NextResponse.json({ message: "Choose a photo to upload" }, { status: 415 });
  if (Number(request.headers.get("content-length") ?? 0) > maxBody) return NextResponse.json({ message: "The photo must be up to 1 MB" }, { status: 413 });
  if (!request.body) return NextResponse.json({ message: "Choose a photo to upload" }, { status: 400 });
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
        return NextResponse.json({ message: "The photo must be up to 1 MB" }, { status: 413 });
      }
      chunks.push(value);
    }
    const body = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
    const response = await forwardRawToBackend(path, token, { method: "POST", contentType, body });
    if (!response.ok) return backendError(response);
    return NextResponse.json(await response.json(), { status: response.status, headers: { "Cache-Control": "private, no-store" } });
  } catch { return upstreamError(); }
}

export async function DELETE(request: NextRequest, context: Context) {
  const token = sessionToken(request);
  if (!token) return unauthorized();
  const invalid = validateSameOrigin(request);
  if (invalid) return invalid;
  const path = await target(request, context, true);
  if (!path) return NextResponse.json({ message: "Invalid product, business or branch ID" }, { status: 400 });
  try {
    const result = await forwardToBackend(path, { method: "DELETE", token });
    return NextResponse.json(result.body, { status: result.status, headers: { "Cache-Control": "private, no-store" } });
  } catch { return upstreamError(); }
}
