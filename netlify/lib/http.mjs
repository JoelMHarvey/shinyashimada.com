/* ==========================================================================
   What the /api endpoints share: a JSON reply, and the passcode gate in
   front of one.

   How long a reply may be cached, whether other sites may read it, and the
   words of a refusal differ between endpoints on purpose, so each endpoint
   still states its own.
   ========================================================================== */

import { corsHeaders } from './cors.mjs';
import { checkPasscode, lockedResponseInit } from './passcode.mjs';

/** A JSON reply. Never cached unless `extraHeaders` says otherwise. */
export function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders
    }
  });
}

/** The Cache-Control header for a good answer. An error is never cached. */
export function cacheWhenOk(status, policy) {
  return { 'Cache-Control': status === 200 ? policy : 'no-store' };
}

/**
 * A `json(body, status, req, extra)` for an endpoint other sites may call:
 * every reply carries the cross-origin headers for that request.
 */
export function crossOriginJson(policy = 'no-store') {
  return (body, status, req, extra = {}) => json(body, status, {
    ...cacheWhenOk(status, policy),
    ...corsHeaders(req),
    ...extra
  });
}

/**
 * 'ok', 'bad' or 'locked' (too many wrong guesses from this address).
 *
 * `whenUnset` is the verdict when no SITE_PASSCODE is configured. Reading
 * falls open, a reasonable default for a personal site; pass 'bad' for
 * anything that writes or spends money.
 */
export async function passcodeVerdict(req, context, { whenUnset = 'ok' } = {}) {
  if (!process.env.SITE_PASSCODE) return whenUnset;
  return checkPasscode(req, context);
}

/** The reply to any verdict but 'ok'. `unauthorized` is the endpoint's own
    401 body; a locked-out address gets the same 429 everywhere. */
export function refuse(verdict, unauthorized, headers = {}) {
  if (verdict === 'locked') {
    const locked = lockedResponseInit();
    return json(locked.body, locked.status, { ...headers, ...locked.headers });
  }
  return json(unauthorized, 401, headers);
}
