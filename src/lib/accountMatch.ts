/**
 * Which desk account a Curator's request belongs to. The client's name as the Curator typed it, or the client's
 * email, decides: an account number alone is not trusted, because a Curator's client record can carry a number
 * that belongs to another account (then the request showed, and was quoted to, the wrong client).
 */
const norm = (v: any) =>
  String(v || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\u00c0-\u024f]+/g, " ")
    .trim();

const emailsOf = (a: any): string[] =>
  [a?.email, a?.preferredContactEmail, ...((Array.isArray(a?.authorizedPersons) ? a.authorizedPersons : []) as any[]).map((p: any) => p && p.email)]
    .filter(Boolean)
    .map((x: string) => String(x).toLowerCase().trim());

const namesOf = (a: any): string[] => [a?.name, a?.legalName, a?.companyName, a?.fullName].filter(Boolean).map(norm).filter(Boolean);

/** The request's client names (company first, then the person) and email. */
export function requestClient(r: any) {
  return {
    names: [r?.companyName, r?.clientName].filter(Boolean).map(norm).filter(Boolean) as string[],
    email: String(r?.clientEmail || "").toLowerCase().trim(),
    label: String(r?.companyName || r?.clientName || "").trim()
  };
}

/** True when the account is the client the Curator named (same name or same email). */
export function accountMatchesRequest(a: any, r: any): boolean {
  const c = requestClient(r);
  if (c.email && emailsOf(a).includes(c.email)) return true;
  const names = namesOf(a);
  return c.names.some((n) => names.includes(n));
}

/**
 * The account for a request: same email, then same name, then the client's own record id; an account number only
 * counts when the name or email agrees. null when the client is not in Accounts yet (the desk adds it).
 */
export function findRequestAccount<T = any>(accounts: T[], r: any): T | null {
  if (!r) return null;
  const list = Array.isArray(accounts) ? accounts : [];
  const c = requestClient(r);
  const byEmail = c.email ? list.find((a: any) => emailsOf(a).includes(c.email)) : undefined;
  if (byEmail) return byEmail;
  for (const n of c.names) {
    const byName = list.find((a: any) => namesOf(a).includes(n));
    if (byName) return byName;
  }
  const cId = String(r.clientId || "");
  const byId = cId ? list.find((a: any) => String(a.id) === cId || String(a._id || "") === cId) : undefined;
  if (byId) return byId;
  const accNo = String(r.clientAccountNumber || r.accountId || "");
  const byNo = accNo ? list.find((a: any) => a.accountNumber === accNo || a.id === accNo) : undefined;
  return byNo && accountMatchesRequest(byNo, r) ? byNo : null;
}
