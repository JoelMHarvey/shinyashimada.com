/* ==========================================================================
   /api/vocab-image — pictures attached to vocabulary cards.

   GET  /api/vocab-image?key=<key>   -> the image bytes
   POST /api/vocab-image             -> { key }   (raw body, Content-Type set)

   Uploads need the shared passcode, and are refused when none is configured
   (as writes to /api/vocab are). Reads need it too when one is configured,
   because the pictures are part of the same private notebook as the words.

   Nothing here touches the database: a key is just an object in the blob
   store, and `vocab_entries.image_key` is what ties one to a card. That
   separation means an upload can be retried without leaving half a row
   behind, and an orphaned object costs nothing but space.

   Environment:
     SITE_PASSCODE   when set, required for both upload and read
     VOCAB_IMAGE_DIR local directory used when not running on Netlify
   ========================================================================== */

import { corsHeaders, preflight } from '../lib/cors.mjs';
import { crossOriginJson, passcodeVerdict, refuse } from '../lib/http.mjs';
import {
  IMAGE_TYPES,
  MAX_IMAGE_BYTES,
  getImage,
  isImageKey,
  putImage
} from '../lib/images.mjs';

const json = crossOriginJson();

export default async (req, context) => {
  const pre = preflight(req);
  if (pre) return pre;

  // Reads fall open with no passcode set; uploads do not.
  const verdict = await passcodeVerdict(req, context, { whenUnset: req.method === 'GET' ? 'ok' : 'bad' });
  if (verdict !== 'ok') return refuse(verdict, { error: 'unauthorized' }, corsHeaders(req));

  const url = new URL(req.url);

  if (req.method === 'GET') {
    const key = url.searchParams.get('key');
    if (!isImageKey(key)) return json({ error: 'bad_key' }, 400, req);

    const found = await getImage(key);
    if (!found) return json({ error: 'not_found' }, 404, req);

    return new Response(found.bytes, {
      status: 200,
      headers: {
        'Content-Type': found.contentType,
        // The key is a hash of the bytes, so an image at a given key can
        // never change. Cache it hard.
        'Cache-Control': 'private, max-age=31536000, immutable',
        ...corsHeaders(req)
      }
    });
  }

  if (req.method === 'POST') {
    const contentType = (req.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!IMAGE_TYPES.has(contentType)) {
      return json({ error: 'unsupported_type', accepted: [...IMAGE_TYPES.keys()] }, 415, req);
    }

    const bytes = Buffer.from(await req.arrayBuffer());
    if (!bytes.length) return json({ error: 'empty' }, 400, req);
    if (bytes.length > MAX_IMAGE_BYTES) {
      return json({ error: 'too_large', maxBytes: MAX_IMAGE_BYTES }, 413, req);
    }

    try {
      const key = await putImage(bytes, contentType);
      return json({ key, bytes: bytes.length }, 200, req);
    } catch (err) {
      console.error('[vocab-image] upload failed', err);
      return json({ error: 'store_failed' }, 500, req);
    }
  }

  return json({ error: 'method_not_allowed' }, 405, req);
};
