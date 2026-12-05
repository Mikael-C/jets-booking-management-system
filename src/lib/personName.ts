import type { ContactRecord } from "@/types/aviation";

/** First, middle and last name as typed in the forms (Contacts, Accounts, booking passengers). */
export interface NameParts {
  first: string;
  middle: string;
  last: string;
}

const clean = (v?: string) => String(v || "").replace(/\s+/g, " ").trim();

export const joinName = (n: Partial<NameParts>) => [clean(n.first), clean(n.middle), clean(n.last)].filter(Boolean).join(" ");

/** "Anna Maria van Berg" → first "Anna", middle "Maria", last "van Berg" (lower-case particles stay with the surname). */
export function splitFullName(full: string): NameParts {
  const words = clean(full).split(" ").filter(Boolean);
  if (words.length === 0) return { first: "", middle: "", last: "" };
  if (words.length === 1) return { first: words[0], middle: "", last: "" };
  const first = words[0];
  let lastStart = words.length - 1;
  while (lastStart > 1 && /^(van|von|de|der|den|del|da|di|du|la|le|al|el|bin|ibn|ten|ter)$/i.test(words[lastStart - 1])) lastStart -= 1;
  return { first, middle: words.slice(1, lastStart).join(" "), last: words.slice(lastStart).join(" ") };
}

export const nameOk = (n: Partial<NameParts>) => clean(n.first).length > 0 && clean(n.last).length > 0;

const slug = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24);

/** A new contact with every required field filled, ready for addContact (saved on the backend). */
export function newContactRecord(input: NameParts & Partial<ContactRecord>): ContactRecord {
  const first = clean(input.first);
  const middle = clean(input.middle);
  const last = clean(input.last);
  const { first: _f, middle: _m, last: _l, ...rest } = input as any;
  const fullName = joinName({ first, middle, last });
  return {
    gender: "Other",
    weightKg: 0,
    isAgent: false,
    bioIdType: "passport",
    email: "",
    phone: "",
    country: "",
    ...rest,
    id: rest.id || `cnt-${slug(`${first}-${last}`) || "person"}-${Date.now().toString(36)}`,
    firstName: first,
    middleName1: middle,
    middleName: middle,
    lastName1: last,
    lastName: last,
    fullName,
    createdAt: rest.createdAt || new Date().toISOString()
  } as ContactRecord;
}

/** A fresh account number that is not taken yet. */
export function newAccountNumber(taken: string[]): string {
  const used = new Set(taken.map((t) => String(t || "").toUpperCase()));
  for (let i = 0; i < 50; i += 1) {
    const n = `ACC-${Math.floor(10000 + Math.random() * 89999)}`;
    if (!used.has(n)) return n;
  }
  return `ACC-${Date.now().toString().slice(-6)}`;
}

/**
 * A person's full name from the parts stored on a contact (or any record): prefix, first, both middle names,
 * both last names, suffix. Falls back to the stored full name, so the middle name always shows when there is one.
 */
export function personFullName(c: any): string {
  if (!c) return "";
  const parts = [
    c.prefix,
    c.firstName,
    c.middleName1 || c.middleName,
    c.middleName1 && c.middleName2 ? c.middleName2 : "",
    c.lastName1 || c.lastName,
    c.lastName1 && c.lastName2 ? c.lastName2 : "",
    c.suffix
  ]
    .map((x) => String(x || "").replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const built = parts.join(" ");
  const stored = String(c.fullName || c.name || "").replace(/\s*\(lead\)\s*$/i, "").trim();
  // The stored full name wins only when the parts are missing or say less
  return built && built.split(" ").length >= stored.split(" ").filter(Boolean).length ? built : stored || built;
}
