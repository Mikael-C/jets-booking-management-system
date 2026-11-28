"use client";

import React, { useState } from "react";
import { Lock, Loader2 } from "lucide-react";
import { useAviation } from "@/lib/aviationContext";
import { api } from "@/lib/api";

/**
 * Shown after signing in with a password someone else set (a seeded account, an invitation or an admin
 * reset). Nothing else in the app opens until the person has chosen their own password.
 */
export default function FirstPasswordScreen() {
  const { currentUser, completePasswordChange, logout } = useAviation();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (next.length < 8) return setError("Choose a password of at least 8 characters.");
    if (next !== repeat) return setError("The two new passwords are not the same.");
    if (next === current) return setError("Choose a password that differs from the one you were given.");
    setBusy(true);
    try {
      const res: any = await api.profile.changePassword({ currentPassword: current, newPassword: next });
      completePasswordChange(res?.data);
    } catch (err: any) {
      setError(err?.message || "The password could not be changed.");
    } finally {
      setBusy(false);
    }
  };

  const input =
    "w-full rounded-lg border border-[#c9ced4] bg-white px-3 py-2 text-[14px] text-[#16202b] focus:outline-none focus:border-[#16202b]";

  return (
    <div className="min-h-screen bg-[#f6f7f9] flex items-center justify-center p-6">
      <form onSubmit={submit} className="w-full max-w-[420px] bg-white border border-[#e3e6ea] rounded-xl p-6 space-y-4">
        <div className="flex items-center gap-3">
          <span className="w-9 h-9 rounded-full bg-[#f6eedb] text-[#6b5121] flex items-center justify-center">
            <Lock className="w-4 h-4" />
          </span>
          <div>
            <h1 className="text-[20px] font-semibold text-[#16202b] leading-tight">Choose your password</h1>
            <p className="text-[12px] text-[#7a838d]">{currentUser?.email}</p>
          </div>
        </div>
        <p className="text-[14px] text-[#4d5763]">
          Your account was set up with a password chosen by someone else. Please choose your own before you continue.
        </p>
        <div>
          <label className="block text-[12px] text-[#4d5763] mb-1">Password you were given</label>
          <input type="password" className={input} value={current} onChange={(e) => setCurrent(e.target.value)} required autoComplete="current-password" />
        </div>
        <div>
          <label className="block text-[12px] text-[#4d5763] mb-1">New password (at least 8 characters)</label>
          <input type="password" className={input} value={next} onChange={(e) => setNext(e.target.value)} required autoComplete="new-password" />
        </div>
        <div>
          <label className="block text-[12px] text-[#4d5763] mb-1">New password again</label>
          <input type="password" className={input} value={repeat} onChange={(e) => setRepeat(e.target.value)} required autoComplete="new-password" />
        </div>
        {error && <p className="text-[12px] text-[#9b2c25]">{error}</p>}
        <div className="flex items-center justify-between pt-1">
          <button type="button" onClick={logout} className="text-[14px] text-[#1f4f80] underline underline-offset-2">
            Sign out
          </button>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-lg bg-[#16202b] text-white px-4 py-2 text-[14px] font-medium disabled:opacity-60"
          >
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            Save password
          </button>
        </div>
      </form>
    </div>
  );
}
