// Staff invitation links carry their one-time token after a "#". That part of
// an address is never sent to a server, so it stays out of access logs, proxy
// logs and Referer headers. The token is held for this browser tab only and
// removed from the address bar as soon as it is read.
const KEY = "kassa-invite-token";
export const INVITE_PATH = "/staff-invite";

export function inviteLink(origin: string, token: string): string {
  return origin + INVITE_PATH + "#token=" + encodeURIComponent(token);
}

/** Reads the token from the link (or from this tab, after a sign-in round trip). */
export function takeInviteToken(): string {
  const fromHash = new URLSearchParams(window.location.hash.replace(/^#/, "")).get("token");
  // Links sent before this change put the token in the query string; they still work.
  const fromQuery = new URLSearchParams(window.location.search).get("token");
  let saved = "";
  try { saved = sessionStorage.getItem(KEY) ?? ""; } catch { /* storage unavailable */ }
  const token = fromHash || fromQuery || saved;
  if (token && (fromHash || fromQuery)) {
    try { sessionStorage.setItem(KEY, token); } catch { /* the token still works for this page view */ }
    window.history.replaceState(null, "", INVITE_PATH);
  }
  return token;
}

export function clearInviteToken(): void {
  try { sessionStorage.removeItem(KEY); } catch { /* nothing to clear */ }
}

/** The only invitation address a sign-in may return to. Old query-style links are still accepted. */
export function isInviteReturnPath(next: string | null): next is string {
  return !!next && !next.includes("//") && (next === INVITE_PATH || next.startsWith(INVITE_PATH + "?token="));
}
