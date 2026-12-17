/**
 * A Patron's introduction rules, set by the desk per person (they follow the terms agreed with each Patron):
 *   window  bookings credited per introduced client (default 3)
 *   rescan  'fresh': a new scan or introduction of the same client starts a fresh window (default)
 *           'continue': it does not; the first window keeps running
 *   goesTo  'desk': requests from introduced clients go to the desk (default); 'curator': to the Patron
 */
const DEFAULTS = { window: 3, rescan: 'fresh', goesTo: 'desk' };

function introRulesOf(user) {
  const r = (user && user.introRules) || {};
  const n = Math.floor(Number(r.window));
  return {
    window: Number.isFinite(n) && n >= 1 && n <= 50 ? n : DEFAULTS.window,
    rescan: r.rescan === 'continue' ? 'continue' : 'fresh',
    goesTo: r.goesTo === 'curator' ? 'curator' : 'desk'
  };
}

/** What the screens print for the rules. */
function introRulesText(rules) {
  const r = rules || DEFAULTS;
  return {
    ...r,
    windowText: `First ${r.window} booking${r.window === 1 ? '' : 's'} per introduced client`,
    rescanText: r.rescan === 'continue' ? 'Continues the same window' : `Starts a fresh ${r.window}`,
    goesToText: r.goesTo === 'curator' ? 'The Patron' : 'The desk'
  };
}

/** The rules from a request body, cleaned; null when nothing valid was sent. */
function parseIntroRules(body) {
  if (!body || typeof body !== 'object') return null;
  return introRulesOf({ introRules: body });
}

module.exports = { DEFAULTS, introRulesOf, introRulesText, parseIntroRules };
