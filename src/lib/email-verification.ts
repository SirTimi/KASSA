import { isInviteReturnPath } from "@/lib/invite-token";
export function needsEmailVerification(profile: unknown): boolean {
  return !!profile && typeof profile === "object" && "emailVerificationRequired" in profile && profile.emailVerificationRequired === true;
}

// Preserve the existing restricted staff invitation redirect, not arbitrary URLs.
export function invitationDestination(): string | null {
  const next = new URLSearchParams(window.location.search).get("next");
  return isInviteReturnPath(next) ? next : null;
}

export function verificationPath(): string {
  const query = new URLSearchParams({ send: "1" });
  const next = invitationDestination();
  if (next) query.set("next", next);
  return "/verify-email?" + query.toString();
}
