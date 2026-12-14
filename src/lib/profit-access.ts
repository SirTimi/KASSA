// The existing backend returns this specific subscription denial as a 403.
 // Do not treat a general permissions failure, verification gate or network error as an upsell.
export function profitAccessError(status: number, body: unknown): "subscription" | "permission" | "unavailable" {
  if (status !== 403) return "unavailable";
  if (body && typeof body === "object" && "message" in body &&
      body.message === "Gross-profit overview requires a higher active KASSA subscription plan.") {
    return "subscription";
  }
  return "permission";
}
