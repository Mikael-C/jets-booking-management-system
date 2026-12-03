"use client";

import React, { useState } from "react";
import { useAviation } from "@/lib/aviationContext";
import { toast } from "@/components/ui/Toaster";

const ROLE_LABEL: Record<string, string> = {
  super_admin: "Super admin",
  admin: "Account manager",
  operations: "Operations",
  finance: "Finance",
  agent: "Curator"
};

/** Profile (prototype): name, role, password, and which copies of the bell notifications are also sent. */
export default function ProfileView() {
  const { currentUser, role, updateUserProfile, changeUserPassword } = useAviation();
  const me: any = currentUser || {};
  const [name, setName] = useState<string>(me.name || "");
  const [notifyEmail, setNotifyEmail] = useState<boolean>(me.notifyEmail ?? true);
  const [notifyWhatsApp, setNotifyWhatsApp] = useState<string>(me.notifyWhatsApp || "urgent");
  const [saving, setSaving] = useState(false);

  const [pwOpen, setPwOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState("");

  React.useEffect(() => {
    setName(me.name || "");
    setNotifyEmail(me.notifyEmail ?? true);
    setNotifyWhatsApp(me.notifyWhatsApp || "urgent");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me.id, me._id, me.email]);

  const save = async () => {
    if (!name.trim()) return toast("Enter your name.", "error");
    setSaving(true);
    try {
      const ok = await updateUserProfile({ name: name.trim(), notifyEmail, notifyWhatsApp } as any);
      if (ok) toast("Profile saved.");
      else toast("The profile could not be saved on the server. Try again.", "error");
    } catch (err: any) {
      toast(err?.message || "The profile could not be saved.", "error");
    } finally {
      setSaving(false);
    }
  };

  const changePassword = async () => {
    setPwError("");
    if (!currentPassword) return setPwError("Enter your current password.");
    if (newPassword.length < 6) return setPwError("The new password needs at least 6 characters.");
    if (newPassword !== confirmPassword) return setPwError("The new passwords do not match.");
    setPwBusy(true);
    const res = await changeUserPassword(currentPassword, newPassword);
    setPwBusy(false);
    if (res?.success) {
      toast(res.message || "Password changed.");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPwOpen(false);
    } else setPwError(res?.message || "The password could not be changed.");
  };

  return (
    <>
      <div className="ph">
        <h1>Profile</h1>
        <div className="acts">
          <button type="button" className="btn p" onClick={save} disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
      <div className="card">
        <div className="grid3">
          <div>
            <label className="f">Name</label>
            <input className="in" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
          </div>
          <div>
            <label className="f">Role</label>
            <input className="in" value={ROLE_LABEL[String(role || me.role || "")] || String(role || me.role || "")} disabled />
          </div>
          <div>
            <label className="f">Password</label>
            <button type="button" className="btn" onClick={() => setPwOpen((o) => !o)}>
              Change password
            </button>
          </div>
        </div>
        {pwOpen && (
          <div className="card" style={{ background: "#fafbfc", marginTop: 14 }}>
            <div className="grid3">
              <div>
                <label className="f">Current password</label>
                <input className="in" type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} />
              </div>
              <div>
                <label className="f">New password</label>
                <input className="in" type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
              </div>
              <div>
                <label className="f">Repeat new password</label>
                <input
                  className="in"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && changePassword()}
                />
              </div>
            </div>
            {pwError && (
              <p className="s" style={{ color: "var(--red)", marginBottom: 0 }}>
                {pwError}
              </p>
            )}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 10 }}>
              <button type="button" className="btn" onClick={() => setPwOpen(false)}>
                Cancel
              </button>
              <button type="button" className="btn p" onClick={changePassword} disabled={pwBusy}>
                {pwBusy ? "Changing…" : "Change password"}
              </button>
            </div>
          </div>
        )}

        <h2 style={{ marginTop: 16 }}>Notification copies</h2>
        <div className="row">
          <span>Email</span>
          <span className="link" role="switch" aria-checked={notifyEmail} onClick={() => setNotifyEmail(!notifyEmail)}>
            {notifyEmail ? "On" : "Off"}
          </span>
        </div>
        <div className="row">
          <span>WhatsApp</span>
          <select className="in" style={{ width: 170 }} value={notifyWhatsApp} onChange={(e) => setNotifyWhatsApp(e.target.value)}>
            <option value="off">Off</option>
            <option value="urgent">Urgent only</option>
            <option value="all">Everything</option>
          </select>
        </div>
        <div className="mu" style={{ marginTop: 8 }}>
          Everything always shows in the bell. These are extra copies.
        </div>
      </div>
    </>
  );
}
