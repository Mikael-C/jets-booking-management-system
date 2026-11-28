"use client";

import React from "react";
import Link from "next/link";
import { Coins, X } from "lucide-react";
import { useAviation } from "@/lib/aviationContext";

/**
 * Shown when a Curator needs more tokens. Tokens cost $10 each (R-069) and are bought on the Tokens page,
 * which reads the bundles from the Curator tier rules; nothing is sold or charged from this window.
 */
export default function TokenSubscriptionModal() {
  const { isTokenModalOpen, closeTokenModal, tokenModalPrompt, tokenBalance, role } = useAviation();

  if (!isTokenModalOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-[420px] rounded-xl border border-[#e3e6ea] bg-white p-6 text-[#16202b]">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#f6eedb] text-[#6b5121]">
              <Coins className="h-4 w-4" />
            </span>
            <h2 className="text-[16px] font-semibold">Tokens</h2>
          </div>
          <button type="button" onClick={closeTokenModal} aria-label="Close" className="text-[#7a838d] hover:text-[#16202b]">
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-4 text-[14px] text-[#4d5763]">
          {tokenModalPrompt || "A request uses 1 token per leg."} You have <b className="text-[#16202b]">{tokenBalance}</b> token
          {tokenBalance === 1 ? "" : "s"}.
        </p>
        <p className="mt-2 text-[14px] text-[#4d5763]">Tokens cost $10 each. Bundles are on the Tokens page.</p>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={closeTokenModal} className="rounded-lg border border-[#c9ced4] px-3 py-1.5 text-[14px]">
            Close
          </button>
          {role === "agent" && (
            <Link href="/agent/tokens" onClick={closeTokenModal} className="rounded-lg bg-[#16202b] px-3 py-1.5 text-[14px] text-white">
              Buy tokens
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
