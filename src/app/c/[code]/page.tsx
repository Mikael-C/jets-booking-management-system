import { redirect } from "next/navigation";

/** A Patron's referral link (/c/{code}, shared from the Curator app and printed in its QR code) opens the card scan page. */
export default function PatronLinkPage({ params }: { params: { code: string } }) {
  redirect(`/scan/${encodeURIComponent(decodeURIComponent(params.code || ""))}`);
}
