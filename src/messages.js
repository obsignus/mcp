// What a refusal of the Obsignus API means, said to the model: it reads this text, so it
// must tell what to change or what to report to the user.

// The tab is "API" until the account has a key, "API keys" after: no anchor opens both.
export const KEYS_URL = 'https://obsignus.com/dashboard/';
const KEYS_PLACE = `in the Obsignus dashboard, ${KEYS_URL}, in the API tab (API keys once the account has one)`;
const PRICING_URL = 'https://obsignus.com/pricing/';
const SUPPORT = 'contact@obsignus.com';

// Where the user sets the key: the option of the Claude Code plugin, or the variable of the server.
const KEY_SETTING =
  'the “Obsignus API key” option of the Obsignus plugin in Claude Code (/plugin, Installed tab, obsignus, Configure options), ' +
  'or the OBSIGNUS_API_KEY environment variable in the configuration of this MCP server';

export const NO_KEY = `No Obsignus API key. Set ${KEY_SETTING}. Keys are created ${KEYS_PLACE}.`;

// A table entry for a value from the API, never a property every object inherits.
const own = (table, key) => (typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : undefined);

// The pricing page the API names in a refusal, when it is one of Obsignus.
const pricing = (body) =>
  typeof body.pricing_url === 'string' && /^https:\/\/obsignus\.com\//.test(body.pricing_url) ? body.pricing_url : PRICING_URL;

const BAD_KEY =
  `Obsignus did not accept the API key: it may have been revoked or mistyped. Check ${KEY_SETTING}. Keys are created ${KEYS_PLACE}.`;

// One entry per code of the `error` field, as text or built from the response body. The
// codes a correct request of this server cannot meet (a malformed field, both the file and
// its hash) are left to the message of the API.
const MESSAGES = {
  missing_api_key: BAD_KEY,
  invalid_api_key: BAD_KEY,
  no_seals_left: (body) => `The Obsignus account of this API key has no time stamp left. Buy a pack to continue: ${pricing(body)}`,
  trial_exhausted: (body) => `The free time stamps of this Obsignus account are used up. Buy a pack to continue: ${pricing(body)}`,
  trial_expired: (body) => `The free time stamps of this Obsignus account have expired. Buy a pack to continue: ${pricing(body)}`,
  test_daily_limit: (body) =>
    `This test key has made the ${Number.isInteger(body.limit) ? `${body.limit} ` : ''}test time stamps it may make in a day. ` +
    `It can time-stamp again after midnight UTC${typeof body.reset_at === 'string' ? ` (${body.reset_at})` : ''}.`,
  rate_limited: (body, retryAfter) => `Obsignus asks to slow down. Try again in ${retryAfter} seconds.`,
  file_empty: 'The file is empty.',
  file_too_large: 'The file is larger than the 25 MB Obsignus accepts.',
  pdf_unreadable: 'Obsignus cannot read this PDF: it may be damaged or incomplete.',
  pdf_encrypted:
    'This PDF is protected with a password, so the time stamps inside it cannot be read. Verify its .asics envelope instead, or the PDF with its .tsr proof.',
  signature_unreadable: 'The time-stamp proof cannot be read: give the .tsr file as it was received.',
  unsupported_digest_algorithm:
    'This proof covers a hash other than SHA-256, so it cannot be checked with the hash computed on this computer.',
  container_unreadable: 'This file does not open as an .asics envelope: give the envelope as it was received.',
  container_too_large: 'The file in this envelope is larger than the 25 MB Obsignus verifies.',
  timestamp_unavailable: 'The time-stamping service is temporarily unavailable, and nothing was counted. Try again in a few minutes.',
  service_unavailable: 'Obsignus is temporarily unavailable, and nothing was counted. Try again in a few minutes.',
  internal_error: `Obsignus met an internal error, and nothing was counted. Try again; if it happens again, report it to ${SUPPORT}.`,
  not_found: 'Obsignus does not offer this at the moment. Update the @obsignus/mcp package, or try again later.',
};

/**
 * The text of a tool error for an ApiError. A tool words a code itself through `overrides`,
 * when the general text would point the model at the wrong fix.
 */
export function apiErrorText(error, overrides = {}) {
  const { status, body, code, retryAfter } = error;
  const message = own(overrides, code) ?? own(MESSAGES, code);
  if (message) return typeof message === 'function' ? message(body, retryAfter) : message;
  if (status === 401) return BAD_KEY;
  if (status >= 500) return 'Obsignus is temporarily unavailable: try again in a few minutes.';
  const said = typeof body.message === 'string' && body.message.trim() ? `: ${body.message.trim().slice(0, 300)}` : '.';
  return code ? `Obsignus refused the request (${code})${said}` : `Obsignus returned HTTP ${status}${said}`;
}
