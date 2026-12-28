import { NextRequest, NextResponse } from "next/server";
import {
  forwardToBackend, sessionToken, unauthorized, upstreamError, validateJsonRequest,
} from "@/lib/kassa-server";

type Context = { params: Promise<{ segments: string[] }> };

function resolvePath(segments: string[], method: "GET" | "POST" | "PATCH" | "DELETE"): string | null {
  if ((method === "PATCH" || method === "DELETE") && segments.length === 2 && segments[0] === "categories" &&
      /^[a-f0-9-]{36}$/i.test(segments[1])) {
    return `categories/${segments[1]}`;
  }
  if (method === "DELETE") return null;
  if (method !== "PATCH" && segments.length === 1 && ["categories", "products"].includes(segments[0])) {
    return segments[0];
  }
  if (method === "GET" && segments.length === 1 && segments[0] === "alerts") return "alerts";
  if (method === "POST" && segments.length === 2 && segments[0] === "products" && segments[1] === "bulk") return "products/bulk";
  if (method === "GET" && segments.length === 3 && segments[0] === "products" && segments[2] === "history" &&
      /^[a-f0-9-]{36}$/i.test(segments[1])) {
    return `products/${segments[1]}/history`;
  }
  if (method === "PATCH" && segments.length === 2 && segments[0] === "products" && /^[a-f0-9-]{36}$/i.test(segments[1])) {
    return `products/${segments[1]}`;
  }
  if (
    method === "PATCH" && segments.length === 3 &&
    segments[0] === "products" && ["barcode", "archive"].includes(segments[2]) &&
    /^[a-f0-9-]{36}$/i.test(segments[1])
  ) {
    return `products/${segments[1]}/${segments[2]}`;
  }
  if (
    method === "POST" && segments.length === 3 &&
    segments[0] === "products" && ["restock", "adjust-stock"].includes(segments[2]) &&
    /^[a-f0-9-]{36}$/i.test(segments[1])
  ) {
    return `products/${segments[1]}/${segments[2]}`;
  }
  return null;
}

async function handler(request: NextRequest, context: Context, method: "GET" | "POST" | "PATCH" | "DELETE") {
  const token = sessionToken(request);
  if (!token) return unauthorized();
  const { segments } = await context.params;
  const path = resolvePath(segments, method);
  if (!path) return NextResponse.json({ message: "Not found" }, { status: 404 });

  let body: unknown;
  if (method !== "GET") {
    const invalid = validateJsonRequest(request);
    if (invalid) return invalid;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ message: "Invalid JSON" }, { status: 400 });
    }
  }

  try {
    const query = method === "GET" ? request.nextUrl.searchParams.toString() : "";
    const result = await forwardToBackend(`/inventory/${path}${query ? `?${query}` : ""}`, {
      method, token, ...(method !== "GET" ? { body } : {}),
    });
    return NextResponse.json(result.body, { status: result.status });
  } catch {
    return upstreamError();
  }
}

export function GET(request: NextRequest, context: Context) {
  return handler(request, context, "GET");
}

export function POST(request: NextRequest, context: Context) {
  return handler(request, context, "POST");
}

export function PATCH(request: NextRequest, context: Context) {
  return handler(request, context, "PATCH");
}

export function DELETE(request: NextRequest, context: Context) {
  return handler(request, context, "DELETE");
}
