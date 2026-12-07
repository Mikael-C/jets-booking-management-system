/**
 * Curator mark-up (decided by Obi): the Curator sets their rate up to 12 %. The request form and the quote builder
 * refuse anything higher; only a super admin can go above it, with a reason, and the override is logged.
 */
export const CURATOR_RATE_CAP = 12;
