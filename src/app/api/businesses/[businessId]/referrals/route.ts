import { NextRequest, NextResponse } from "next/server";
import { forwardToBackend, sessionToken, unauthorized, upstreamError } from "@/lib/kassa-server";

type Context = { params: Promise<{ businessId: string }> };
const isUuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);

// The owner's referral code and the businesses that signed up with it.
export async function GET(request: NextRequest, context: Context) {
  const token = sessionToken(request);
  if (!token) return unauthorized();
  const { businessId } = await context.params;
  if (!isUuid(businessId)) return NextResponse.json({ message: "Invalid business ID" }, { status: 400 });
  try {
    const result = await forwardToBackend("/businesses/" + businessId + "/referrals", { token });
    const response = NextResponse.json(result.body, { status: result.status });
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch { return upstreamError(); }
}
