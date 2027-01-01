"use client";

import { useCallback, useEffect, useState } from "react";
import {
  addAdmin, adminTeam, ADMIN_ROLE_NAMES, ADMIN_ROLE_POWERS, changeAdminRole, removeAdmin, resetAdminTwoStep, AdminAccessError, type AdminMember, type AdminRole,
} from "@/lib/admin-client";

const roles: AdminRole[] = ["SUPPORT", "FINANCE", "SUPER"];
const fieldClass = "mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-sm font-normal";

export default function AdminTeamPage() {
  const [team, setTeam] = useState<AdminMember[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [done, setDone] = useState("");
  // Add form
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<AdminRole>("SUPPORT");
  const [reason, setReason] = useState("");
  const [addError, setAddError] = useState("");
  // The one administrator being edited, if any
  const [editing, setEditing] = useState<{ id: string; role: AdminRole; reason: string; confirmRemove: boolean } | null>(null);
  const [editError, setEditError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => adminTeam().then(result => { setTeam(result); setLoadError(""); })
    .catch(cause => { setLoadError(cause instanceof AdminAccessError && cause.status === 403 ? "Only a super admin can manage administrators."
      : cause instanceof Error ? cause.message : "Could not load administrators."); }), []);
  useEffect(() => { void load(); }, [load]);

  const run = async (action: () => Promise<{ summary: string }>, onError: (message: string) => void, after: () => void) => {
    if (busy) return;
    setBusy(true); setDone(""); setAddError(""); setEditError("");
    try { const result = await action(); setDone(result.summary + "."); after(); await load(); }
    catch (cause) { onError(cause instanceof Error ? cause.message : "The change could not be saved."); }
    finally { setBusy(false); }
  };
  const needReason = (text: string) => text.trim().length < 5 ? "Give a reason. It is kept in the admin log." : "";

  const add = () => {
    const problem = !/^\S+@\S+\.\S+$/.test(email.trim()) ? "Enter the email address of their KASSA account." : needReason(reason);
    if (problem) { setAddError(problem); return; }
    void run(() => addAdmin({ email: email.trim().toLowerCase(), role, reason: reason.trim() }), setAddError, () => { setEmail(""); setReason(""); setRole("SUPPORT"); });
  };
  const saveRole = (member: AdminMember) => {
    if (!editing) return;
    const problem = editing.role === member.role ? "Choose a different role, or cancel." : needReason(editing.reason);
    if (problem) { setEditError(problem); return; }
    void run(() => changeAdminRole(member.id, { role: editing.role, reason: editing.reason.trim() }), setEditError, () => setEditing(null));
  };
  const remove = (member: AdminMember) => {
    if (!editing) return;
    const problem = needReason(editing.reason);
    if (problem) { setEditError(problem); return; }
    if (!editing.confirmRemove) { setEditError(""); setEditing({ ...editing, confirmRemove: true }); return; }
    void run(() => removeAdmin(member.id, { reason: editing.reason.trim() }), setEditError, () => setEditing(null));
  };

  const resetTwoStep = (member: AdminMember) => {
    if (!editing) return;
    const problem = needReason(editing.reason);
    if (problem) { setEditError(problem); return; }
    void run(() => resetAdminTwoStep(member.id, { reason: editing.reason.trim() }), setEditError, () => setEditing(null));
  };

  return <>
    <h1 className="text-2xl font-bold">Administrators</h1>
    <p className="mt-1 max-w-3xl text-sm text-gray-600">People who can open this panel. A change takes effect the next time they do anything, without signing them out. You cannot change your own access.</p>
    {loadError && <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{loadError}</div>}
    {done && <div role="status" className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">{done}</div>}

    {team && <>
      <section className="mt-5 rounded-xl border border-gray-200 bg-white" aria-label="Administrators">
        <ul className="divide-y divide-gray-100" data-testid="team">
          {team.map(member => <li key={member.id} className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="font-semibold">{member.fullName}{member.isYou && <span className="ml-2 rounded bg-gray-100 px-1.5 py-0.5 text-xs font-semibold text-gray-600">You</span>}</p>
                <p className="break-all text-sm text-gray-600">{member.email}</p>
                <p className={"text-xs " + (member.twoStep ? "text-gray-500" : "font-semibold text-amber-700")}>{member.twoStep ? "Two-step sign-in is on" : "Has not set up two-step sign-in yet, so cannot open the panel"}</p>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-sm font-semibold text-emerald-800">{ADMIN_ROLE_NAMES[member.role]}</span>
                {!member.isYou && editing?.id !== member.id && <button type="button" disabled={busy}
                  onClick={() => { setEditError(""); setDone(""); setEditing({ id: member.id, role: member.role, reason: "", confirmRemove: false }); }}
                  className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-semibold text-gray-700 disabled:opacity-50" aria-label={"Change " + member.email}>Change</button>}
              </div>
            </div>
            {editing?.id === member.id && <div className="mt-3 rounded-lg bg-gray-50 p-3">
              <div className="grid gap-3 md:grid-cols-[200px_1fr]">
                <label className="text-sm font-semibold">Role
                  <select aria-label="New role" value={editing.role} disabled={busy} className={fieldClass}
                    onChange={event => setEditing({ ...editing, role: event.target.value as AdminRole, confirmRemove: false })}>
                    {roles.map(item => <option key={item} value={item}>{ADMIN_ROLE_NAMES[item]}</option>)}
                  </select></label>
                <label className="text-sm font-semibold">Reason
                  <input aria-label="Reason for this change" value={editing.reason} maxLength={500} disabled={busy} className={fieldClass}
                    onChange={event => setEditing({ ...editing, reason: event.target.value, confirmRemove: false })}/></label>
              </div>
              <p className="mt-2 text-xs text-gray-600">{ADMIN_ROLE_POWERS[editing.role]}</p>
              {editing.confirmRemove && <p className="mt-2 text-sm font-semibold text-red-800">Remove {member.email} from the admin panel? Their KASSA account stays; only admin access ends.</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" disabled={busy} onClick={() => saveRole(member)} className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Save role</button>
                <button type="button" disabled={busy} onClick={() => remove(member)} className="rounded-lg border border-red-300 px-4 py-2 text-sm font-semibold text-red-800 disabled:opacity-50">{editing.confirmRemove ? "Yes, remove access" : "Remove access"}</button>
                {member.twoStep && <button type="button" disabled={busy} onClick={() => resetTwoStep(member)} title="For a lost phone: they set it up again on their next visit"
                  className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 disabled:opacity-50">Reset two-step sign-in</button>}
                <button type="button" disabled={busy} onClick={() => { setEditing(null); setEditError(""); }} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 disabled:opacity-50">Cancel</button>
              </div>
              {editError && <div role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{editError}</div>}
            </div>}
          </li>)}
        </ul>
      </section>

      <section className="mt-4 rounded-xl border border-gray-200 bg-white p-5" aria-label="Add an administrator">
        <h2 className="text-lg font-bold">Add an administrator</h2>
        <p className="mt-1 max-w-3xl text-sm text-gray-600">The person must already have a KASSA account with a verified email. They keep using their own password.</p>
        <div className="mt-3 grid max-w-2xl gap-3 md:grid-cols-[1fr_200px]">
          <label className="text-sm font-semibold">Email of their KASSA account
            <input aria-label="Email of the account to add" type="email" value={email} maxLength={254} disabled={busy} className={fieldClass} onChange={event => setEmail(event.target.value)}/></label>
          <label className="text-sm font-semibold">Role
            <select aria-label="Role for the new administrator" value={role} disabled={busy} className={fieldClass} onChange={event => setRole(event.target.value as AdminRole)}>
              {roles.map(item => <option key={item} value={item}>{ADMIN_ROLE_NAMES[item]}</option>)}
            </select></label>
        </div>
        <p className="mt-2 text-xs text-gray-600">{ADMIN_ROLE_POWERS[role]}</p>
        <label className="mt-3 block max-w-2xl text-sm font-semibold">Reason
          <input aria-label="Reason for adding" value={reason} maxLength={500} disabled={busy} placeholder="For example: new support hire" className={fieldClass} onChange={event => setReason(event.target.value)}/></label>
        <button type="button" disabled={busy} onClick={add} className="mt-3 rounded-lg bg-emerald-800 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Saving…" : "Add administrator"}</button>
        {addError && <div role="alert" className="mt-3 max-w-2xl rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{addError}</div>}
      </section>
    </>}
  </>;
}
