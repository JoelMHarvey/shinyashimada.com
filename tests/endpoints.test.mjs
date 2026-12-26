/* What every /api endpoint answers: status, body, cache and cross-origin
 * headers, and who gets past the passcode.
 *
 *   node --test tests/endpoints.test.mjs
 *
 * No network and no database: `fetch` and the Postgres pool are replaced
 * before anything can use them, so nothing here can reach a paid service. */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, beforeEach, describe, test } from 'node:test';

/* Read once by the modules when they load, so set before the imports. */
const imageDir = mkdtempSync(path.join(tmpdir(), 'vocab-images-'));
process.env.VOCAB_IMAGE_DIR = imageDir;
process.env.VOCAB_REVIEW_PER_HOUR = '2';
for (const k of [
  'S3_BUCKET', 'S3_ENDPOINT', 'ALLOWED_ORIGINS', 'VOCAB_REVIEW_MODEL', 'VOCAB_REVIEW_PER_DAY',
  'ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN'
]) delete process.env[k];

const { default: pg } = await import('pg');
const load = async (name) => (await import(`../netlify/functions/${name}.mjs`)).default;
const vocab = await load('vocab');
const vocabImage = await load('vocab-image');
const vocabReview = await load('vocab-review');
const books = await load('books');
const store = await load('store');
const camera = await load('camera');
const trello = await load('trello');
const weather = await load('weather');
const news = await load('news');
const { MAX_FAILURES, _resetMemory } = await import('../netlify/lib/passcode.mjs');

/* --------------------------------------------------------------- fakes -- */

/** Each statement run, and the scripted answers: [pattern, rows or Error]. */
let queries = [];
let answers = [];
let released = 0;

async function fakeQuery(sql, params) {
  const text = String(sql).replace(/\s+/g, ' ').trim();
  queries.push({ sql: text, params });
  const found = answers.find(([pattern]) => pattern.test(text));
  const rows = found ? found[1] : [];
  if (rows instanceof Error) throw rows;
  return { rows, rowCount: rows.length };
}
pg.Pool.prototype.query = fakeQuery;
pg.Pool.prototype.connect = async () => ({ query: fakeQuery, release: () => { released++; } });

let fetched = [];
let answerFetch;
globalThis.fetch = async (url, init) => {
  fetched.push(String(url?.url ?? url));
  if (!answerFetch) throw new Error('no network in tests');
  return answerFetch(String(url?.url ?? url), init);
};

const quiet = () => {};
console.error = quiet;
console.warn = quiet;

const PASS = 'right-passcode';
const SITE = 'https://joelmharvey.com';

beforeEach(() => {
  queries = [];
  answers = [];
  released = 0;
  fetched = [];
  answerFetch = null;
  _resetMemory();
  process.env.SITE_PASSCODE = PASS;
  process.env.DATABASE_URL = 'postgres://nobody@localhost/never-connected';
  for (const k of [
    'ANTHROPIC_API_KEY', 'ANTHROPIC_WORKSPACE_ID', 'CAMERA_STREAM_URL', 'CAMERA_MODE',
    'CAMERA_LABEL', 'TRELLO_KEY', 'TRELLO_TOKEN'
  ]) delete process.env[k];
});
after(() => rmSync(imageDir, { recursive: true, force: true }));

/** Call an endpoint. The right passcode is sent unless `pass` says otherwise. */
async function call(fn, query = '', { method = 'GET', pass = PASS, origin, body, headers = {}, ip = '203.0.113.1' } = {}) {
  const h = { ...headers };
  if (pass !== null) h['x-store-passcode'] = pass;
  if (origin) h.origin = origin;
  const raw = typeof body === 'string' || body instanceof Uint8Array || body === undefined;
  const res = await fn(
    new Request(`https://shinyashimada.com/api/x${query}`, { method, headers: h, body: raw ? body : JSON.stringify(body) }),
    { ip }
  );
  const text = await res.text();
  let parsed = text;
  try { parsed = JSON.parse(text); } catch { /* not JSON: an image, or nothing */ }
  return { status: res.status, body: parsed, headers: Object.fromEntries(res.headers) };
}

const answered = (res, status, body) => assert.deepEqual([res.status, res.body], [status, body]);

const JSON_TYPE = 'application/json; charset=utf-8';
const CORS = {
  'access-control-allow-origin': SITE,
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'Content-Type, X-Store-Passcode',
  'access-control-max-age': '86400',
  vary: 'Origin'
};
const LOCKED = { error: 'Too many wrong passcodes. Try again later.', code: 'too-many-attempts' };
const SHORT = { error: 'unauthorized' };
const LONG = { error: 'Passcode required.', code: 'unauthorized' };

/* ------------------------------------------------------------ passcode -- */

/* `past` is what a caller sees once through the gate, on a request chosen to
   stop just after it. `open` is what an unset SITE_PASSCODE means: whether
   the endpoint falls open, or how it refuses. */
const GATED = [
  { name: 'vocab, reading', fn: vocab, query: '?topic=BAD!', cors: true, refusal: SHORT, past: [400, { error: 'bad_topic' }], open: 'yes' },
  { name: 'vocab, saving', fn: vocab, init: { method: 'POST', body: 'not json' }, cors: true, refusal: SHORT, past: [400, { error: 'bad_json' }], open: [401, SHORT] },
  { name: 'vocab, deleting', fn: vocab, query: '?id=0', init: { method: 'DELETE' }, cors: true, refusal: SHORT, past: [400, { error: 'bad_id' }], open: [401, SHORT] },
  { name: 'vocab-image, reading', fn: vocabImage, query: '?key=nope', cors: true, refusal: SHORT, past: [400, { error: 'bad_key' }], open: 'yes' },
  { name: 'vocab-image, uploading', fn: vocabImage, init: { method: 'POST', headers: { 'content-type': 'image/png' } }, cors: true, refusal: SHORT, past: [400, { error: 'empty' }], open: [401, SHORT] },
  { name: 'vocab-image, any other method', fn: vocabImage, init: { method: 'PUT' }, cors: true, refusal: SHORT, past: [405, { error: 'method_not_allowed' }], open: [401, SHORT] },
  { name: 'vocab-review', fn: vocabReview, init: { method: 'POST', body: {} }, cors: true, refusal: SHORT, past: [503, { error: 'no_api_key' }], open: [401, SHORT] },
  { name: 'books', fn: books, cors: true, refusal: LONG, past: [400, { error: 'Pass either `isbn` or `q`.', code: 'no-query' }], open: 'yes' },
  { name: 'store, reading', fn: store, query: '?collection=plants&since=x', cors: true, refusal: LONG, past: [400, { error: '`since` must be a date.', code: 'bad-since' }], open: 'yes' },
  { name: 'store, writing', fn: store, init: { method: 'POST', body: 'not json' }, cors: true, refusal: LONG, past: [400, { error: 'Body must be JSON.', code: 'bad-json' }], open: 'yes' },
  { name: 'camera', fn: camera, cors: false, refusal: LONG, past: [503, { error: 'No camera configured.', code: 'no-camera' }], open: [503, { error: 'Set SITE_PASSCODE before exposing the camera — this returns a route into a home network and will not run unprotected.', code: 'passcode-required' }] },
  { name: 'trello', fn: trello, cors: false, refusal: LONG, past: [503, { error: 'Trello is not configured. Set TRELLO_KEY and TRELLO_TOKEN.', code: 'no-trello' }], open: [503, { error: 'Set SITE_PASSCODE before enabling Trello sync — this endpoint reaches a Trello account and will not run unprotected.', code: 'passcode-required' }] }
];

for (const { name, fn, query = '', init = {}, cors, refusal, past, open } of GATED) {
  describe(`the passcode on ${name}`, () => {
    const headers = { 'content-type': JSON_TYPE, 'cache-control': 'no-store', ...(cors ? CORS : {}) };

    test('the right one passes', async () => {
      const res = await call(fn, query, { ...init, origin: SITE });
      answered(res, ...past);
      assert.deepEqual(res.headers, headers);
    });

    test('a wrong one and a missing one are refused the same way', async () => {
      for (const pass of ['wrong', null]) {
        const res = await call(fn, query, { ...init, pass, origin: SITE });
        answered(res, 401, refusal);
        assert.deepEqual(res.headers, headers);
      }
    });

    test('too many wrong ones lock the address out, the right one included', async () => {
      for (let i = 0; i < MAX_FAILURES; i++) {
        assert.equal((await call(fn, query, { ...init, pass: `guess-${i}` })).status, 401);
      }
      const res = await call(fn, query, { ...init, origin: SITE });
      answered(res, 429, LOCKED);
      assert.deepEqual(res.headers, { ...headers, 'retry-after': '900' });
      answered(await call(fn, query, { ...init, ip: '198.51.100.9' }), ...past);
    });

    test('with no SITE_PASSCODE set', async () => {
      delete process.env.SITE_PASSCODE;
      for (const pass of [PASS, null]) {
        answered(await call(fn, query, { ...init, pass }), ...(open === 'yes' ? past : open));
      }
    });
  });
}

describe('cross-origin', () => {
  const shared = { vocab, vocabImage, vocabReview, books, store, news };

  test('a preflight is answered without a passcode', async () => {
    for (const [name, fn] of Object.entries(shared)) {
      const res = await call(fn, '', { method: 'OPTIONS', pass: null, origin: SITE });
      answered(res, 204, '');
      assert.deepEqual(res.headers, CORS, name);
    }
  });

  test('a site not on the list is granted nothing', async () => {
    for (const [name, fn] of Object.entries(shared)) {
      const res = await call(fn, '?isbn=1', { origin: 'https://elsewhere.example' });
      assert.equal(res.headers['access-control-allow-origin'], undefined, name);
      assert.equal(res.headers.vary, 'Origin', name);
    }
  });
});

/* --------------------------------------------------------------- vocab -- */

const card = (over = {}) => ({
  topic_id: 'unidad-1', term: 'hastío', definition: 'Cansancio, fastidio o aburrimiento grande', ...over
});
const row = (id, over = {}) => ({
  id, topic_id: 'unidad-1', term: `palabra${id}`, definition: `definición número ${id}`, cloze: false, ...over
});
const BROKEN = new Error('connection reset');

describe('vocab: reading', () => {
  test('only GET, POST and DELETE', async () => {
    answered(await call(vocab, '', { method: 'PUT', pass: null }), 405, { error: 'method_not_allowed' });
  });

  test('health needs no passcode', async () => {
    answers = [[/count/, [{ entries: '12', topics: '3' }]]];
    answered(await call(vocab, '?health=1', { pass: null }), 200, { database: true, entries: 12, topics: 3, authRequired: true });
    answers = [[/count/, BROKEN]];
    answered(await call(vocab, '?health=1', { pass: null }), 200, { database: false, error: 'query_failed' });
    delete process.env.DATABASE_URL;
    answered(await call(vocab, '?health=1', { pass: null }), 200, { database: false, entries: 0, topics: 0 });
  });

  test('no database is a 503, and only after the passcode', async () => {
    delete process.env.DATABASE_URL;
    answered(await call(vocab), 503, { error: 'no_database' });
    answered(await call(vocab, '?id=1', { method: 'DELETE' }), 503, { error: 'no_database' });
    answered(await call(vocab, '', { pass: 'wrong' }), 401, SHORT);
  });

  test('a bad topic or level never reaches the database', async () => {
    answered(await call(vocab, '?topic=unidad-1,DROP%20TABLE'), 400, { error: 'bad_topic' });
    answered(await call(vocab, '?level=A%202'), 400, { error: 'bad_level' });
    assert.deepEqual(queries, []);
  });

  test('the plain form, cached privately for a minute', async () => {
    answers = [[/FROM vocab_topics/, [{ id: 'unidad-1' }]], [/count\(\*\)::int AS n/, [{ n: 7 }]], [/FROM vocab_entries/, [row(1)]]];
    const res = await call(vocab, '', { origin: SITE });
    answered(res, 200, { topics: [{ id: 'unidad-1' }], entries: [row(1)], total: 7, offset: 0, limit: null });
    assert.deepEqual(res.headers, { 'content-type': JSON_TYPE, 'cache-control': 'private, max-age=60', ...CORS });
    assert.match(queries[0].sql, /WHERE language = 'es' ORDER BY topic_id, lower\(term\)$/);
    assert.deepEqual(queries[0].params, []);
  });

  test('every filter travels as a parameter, on the page and on the total', async () => {
    answers = [[/AS n/, [{ n: 0 }]]];
    const res = await call(vocab, "?topic=unidad-1,%20unidad-2&level=c1&q=o'x&limit=9999&offset=40");
    answered(res, 200, { topics: [], entries: [], total: 0, offset: 40, limit: 500 });
    const where = "WHERE language = 'es' AND topic_id = ANY($1::text[]) AND level = $2 AND (term ILIKE $3 OR definition ILIKE $3)";
    assert.ok(queries[0].sql.endsWith(`${where} ORDER BY topic_id, lower(term) LIMIT 500 OFFSET 40`), queries[0].sql);
    assert.ok(queries[2].sql.endsWith(where), queries[2].sql);
    for (const q of [queries[0], queries[2]]) assert.deepEqual(q.params, [['unidad-1', 'unidad-2'], 'c1', "%o'x%"]);
  });

  test('counts per unit', async () => {
    answers = [[/count\(e\.id\)/, [{ id: 'unidad-1', count: 4 }]]];
    answered(await call(vocab, '?counts=1'), 200, { topics: [{ id: 'unidad-1', count: 4 }] });
    assert.equal(queries.length, 1);
  });

  test('a deck: four choices from the same unit, and no question without them', async () => {
    answers = [
      [/FROM vocab_topics/, [{ id: 'unidad-1' }]],
      [/AS n/, [{ n: 5 }]],
      [/FROM vocab_entries/, [row(1), row(2), row(3), row(4), row(5, { topic_id: 'alone' })]]
    ];
    const { status, body } = await call(vocab, '?deck=1&lang=ja');
    assert.equal(status, 200);
    assert.deepEqual([body.lang, body.topics, body.total], ['ja', [{ id: 'unidad-1' }], 5]);
    assert.deepEqual(body.questions.map((q) => q.id).sort(), [1, 2, 3, 4]);
    const first = body.questions.find((q) => q.id === 1);
    assert.deepEqual({ ...first, wrong: [...first.wrong].sort() }, {
      id: 1, cat: 'unidad-1', q: 'definición número 1', a: 'palabra1', wrong: ['palabra2', 'palabra3', 'palabra4'],
      cloze: false, note: null, example: null, exampleEn: null, pos: null
    });
    assert.equal((await call(vocab, '?deck=1&size=2')).body.questions.length, 2);
    assert.equal((await call(vocab, '?deck=1&lang=xxx')).body.lang, 'en');
  });

  test('a database error is a 500 that is not cached and says nothing of the driver', async () => {
    answers = [[/./, BROKEN]];
    // suggest is asked here first, before a good answer is remembered below.
    for (const query of ['', '?deck=1', '?counts=1', '?suggest=1']) {
      const res = await call(vocab, query);
      answered(res, 500, { error: 'query_failed' });
      assert.equal(res.headers['cache-control'], 'no-store');
    }
  });

  test('the autocomplete index is built once and reused', async () => {
    answers = [[/FROM vocab_entries/, [{ term: 'hastío', definition: 'Cansancio o aburrimiento grande' }]]];
    const first = await call(vocab, '?suggest=1');
    assert.equal(first.status, 200);
    assert.match(JSON.stringify(first.body), /hastío/);
    answered(await call(vocab, '?suggest=1'), 200, first.body);
    assert.equal(queries.length, 1);
  });
});

describe('vocab: writing', () => {
  const save = (body) => call(vocab, '', { method: 'POST', body });

  test('delete by id', async () => {
    answers = [[/^DELETE/, [{}]]];
    answered(await call(vocab, '?id=7', { method: 'DELETE' }), 200, { deleted: 1 });
    assert.deepEqual(queries, [{ sql: "DELETE FROM vocab_entries WHERE id = $1 AND language = 'es'", params: [7] }]);
    answers = [];
    answered(await call(vocab, '?id=8', { method: 'DELETE' }), 404, { deleted: 0 });
    answers = [[/^DELETE/, BROKEN]];
    answered(await call(vocab, '?id=9', { method: 'DELETE' }), 500, { error: 'query_failed' });
    for (const id of ['', 'x', '-1', '1.5']) {
      answered(await call(vocab, `?id=${id}`, { method: 'DELETE' }), 400, { error: 'bad_id' });
    }
  });

  test('nothing, or too much', async () => {
    answered(await save({ entries: [] }), 400, { error: 'nothing_submitted' });
    answered(await save({ entries: Array(501).fill(card()) }), 413, { error: 'too_many', max: 500 });
  });

  test('one bad row stops the whole batch before anything is written', async () => {
    answered(await save({ entries: [
      card(), card({ term: ' ' }), card({ topic_id: 'No Such' }), card({ definition: '' }),
      card({ image_key: '../../etc/passwd' }), card({ definition: 'hastío' })
    ] }), 400, { error: 'invalid', rejected: [
      { row: 2, error: 'a term is required' },
      { row: 3, error: 'bad topic id "No Such"' },
      { row: 4, error: '"hastío" has no definition' },
      { row: 5, error: 'bad image key on "hastío"' },
      { row: 6, error: 'the definition for "hastío" is almost entirely the word itself' }
    ] });
    assert.deepEqual(queries, []);
  });

  test('a saved batch is one transaction, and counts new and changed cards', async () => {
    let n = 0;
    answers = [
      [/^SELECT id FROM vocab_topics/, [{ id: 'unidad-1' }]],
      [/^INSERT INTO vocab_entries/, { length: 1, get 0() { return { is_insert: n++ === 0 }; } }]
    ];
    answered(await save({ topic_label: ' Unidad 1 ', entries: [card({ note: ' n ', level: 'c1' }), card({ term: 'tedio' })] }),
      200, { inserted: 1, updated: 1, topic: 'unidad-1' });
    assert.deepEqual(queries.map((q) => q.sql.split(' ').slice(0, 3).join(' ')),
      ['BEGIN', 'INSERT INTO vocab_topics', 'SELECT id FROM', 'INSERT INTO vocab_entries', 'INSERT INTO vocab_entries', 'COMMIT']);
    assert.deepEqual(queries[1].params, ['unidad-1', 'Unidad 1']);
    assert.deepEqual(queries[3].params,
      ['unidad-1', 'hastío', 'Cansancio, fastidio o aburrimiento grande', false, null, null, 'c1', 'n', 'added by hand']);
    assert.equal(released, 1);
  });

  test('a single card needs no wrapper', async () => {
    answers = [[/^SELECT id/, [{ id: 'unidad-1' }]], [/^INSERT INTO vocab_entries/, [{ is_insert: true }]]];
    answered(await save(card()), 200, { inserted: 1, updated: 0, topic: null });
  });

  test('an unknown unit is rolled back and named', async () => {
    answered(await save(card()), 400, { error: 'unknown_topic', topics: ['unidad-1'] });
    assert.equal(queries.at(-1).sql, 'ROLLBACK');
    assert.equal(released, 1);
  });

  test('a failed write is rolled back and the connection given back', async () => {
    answers = [[/^SELECT id/, [{ id: 'unidad-1' }]], [/^INSERT INTO vocab_entries/, BROKEN]];
    answered(await save(card()), 500, { error: 'write_failed' });
    assert.equal(queries.at(-1).sql, 'ROLLBACK');
    assert.equal(released, 1);
  });
});

/* --------------------------------------------------------- vocab-image -- */

test('vocab-image: an upload comes back byte for byte, cached for good', async () => {
  const bytes = new Uint8Array(Buffer.from('not really a png'));
  const up = await call(vocabImage, '', { method: 'POST', body: bytes, headers: { 'content-type': 'image/png; x=1' }, origin: SITE });
  assert.equal(up.status, 200);
  assert.match(up.body.key, /^[0-9a-f]{32}\.png$/);
  assert.equal(up.body.bytes, bytes.length);
  assert.deepEqual(up.headers, { 'content-type': JSON_TYPE, 'cache-control': 'no-store', ...CORS });

  const down = await call(vocabImage, `?key=${up.body.key}`, { origin: SITE });
  answered(down, 200, 'not really a png');
  assert.deepEqual(down.headers, { 'content-type': 'image/png', 'cache-control': 'private, max-age=31536000, immutable', ...CORS });

  answered(await call(vocabImage, `?key=${'0'.repeat(32)}.png`), 404, { error: 'not_found' });
  answered(await call(vocabImage, '', { method: 'POST', body: bytes, headers: { 'content-type': 'image/svg+xml' } }), 415,
    { error: 'unsupported_type', accepted: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] });
  answered(await call(vocabImage, '', { method: 'POST', body: new Uint8Array(5 * 1024 * 1024 + 1), headers: { 'content-type': 'image/png' } }), 413,
    { error: 'too_large', maxBytes: 5 * 1024 * 1024 });
});

/* -------------------------------------------------------- vocab-review -- */

describe('vocab-review', () => {
  const mark = (body, over = {}) => call(vocabReview, '', { method: 'POST', body, ...over });
  const good = { term: 'hastío', definition: 'aburrimiento', sentence: 'Siento hastío.' };

  test('health spends nothing and needs no passcode', async () => {
    const res = await call(vocabReview, '?health=1', { pass: null });
    answered(res, 200, {
      configured: false, workspaceSet: false, model: 'claude-sonnet-5',
      limits: { perHour: 2, perDay: 200 }, used: { hour: 0, day: 0 }
    });
    assert.equal(res.headers['cache-control'], 'no-store');
    answered(await call(vocabReview), 405, { error: 'method_not_allowed' });
  });

  test('bad requests cost nothing; good ones do, up to the hourly ceiling', async () => {
    process.env.ANTHROPIC_API_KEY = 'test-key';
    answered(await mark('nope'), 400, { error: 'bad_json' });
    answered(await mark({ ...good, term: ' ' }), 400, { error: 'no_term' });
    answered(await mark({ ...good, sentence: '' }), 400, { error: 'no_sentence' });
    answered(await mark({ ...good, sentence: 'x'.repeat(601) }), 413, { error: 'too_long', maxChars: 600 });
    assert.deepEqual(fetched, []);

    const review = { correct: true, usedWell: true, corrected: 'Siento hastío.', notes: [], better: '' };
    answerFetch = () => Response.json({
      id: 'msg_1', type: 'message', role: 'assistant', model: 'm', stop_reason: 'end_turn', stop_sequence: null,
      content: [{ type: 'text', text: JSON.stringify(review) }], usage: { input_tokens: 1, output_tokens: 1 }
    });
    const ok = await mark(good, { origin: SITE });
    answered(ok, 200, review);
    assert.deepEqual(ok.headers, { 'content-type': JSON_TYPE, 'cache-control': 'no-store', ...CORS });

    answerFetch = () => Response.json({ type: 'error', error: { type: 'authentication_error', message: 'no' } }, { status: 401 });
    answered(await mark(good), 502, { error: 'bad_api_key' });
    assert.equal(fetched.length, 2);

    answered(await mark(good), 429, { error: 'rate_limited', window: 'hourly', limit: 2 });
    assert.equal(fetched.length, 2);
  });
});

/* --------------------------------------------------------------- books -- */

describe('books', () => {
  test('a lookup is cached privately for an hour', async () => {
    answerFetch = () => Response.json({});
    const res = await call(books, '?q=the%20odyssey', { origin: SITE });
    answered(res, 200, { results: [], query: { q: 'the odyssey' } });
    assert.deepEqual(res.headers, { 'content-type': JSON_TYPE, 'cache-control': 'private, max-age=3600', ...CORS });
    answered(await call(books, '?isbn=978-0-14-044913-6'), 200, { results: [], query: { isbn: '9780140449136' } });
  });

  test('what it refuses', async () => {
    answered(await call(books, '', { method: 'POST', pass: null }), 405, { error: 'Method not allowed.', code: 'bad-method' });
    answered(await call(books, '?isbn=123'), 400,
      { error: 'That is not a valid ISBN — check the digits, or search by title instead.', code: 'bad-isbn' });
    answered(await call(books, `?q=${'x'.repeat(201)}`), 400, { error: 'That search is too long.', code: 'query-too-long' });
    assert.deepEqual(fetched, []);
  });
});

/* --------------------------------------------------------------- store -- */

describe('store', () => {
  const at = '2026-08-30T00:00:00.000Z';

  test('health needs no passcode', async () => {
    answered(await call(store, '?health=1', { pass: null }), 200, { ok: true, database: true, authRequired: true });
    delete process.env.DATABASE_URL;
    answered(await call(store, '?health=1', { pass: null }), 200, { ok: true, database: false, authRequired: true });
    answered(await call(store, '?collection=plants'), 503,
      { error: 'Cloud sync is not configured. Set DATABASE_URL in the Netlify site environment.', code: 'no-database' });
  });

  test('tastings are public, and never cached', async () => {
    answers = [[/^SELECT id, data/, [{ id: 't1', data: { shop: 'A' }, updated_at: at, deleted: false }]]];
    const res = await call(store, '?collection=tastings', { pass: null, origin: SITE });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.records, [{ shop: 'A', id: 't1', updatedAt: at, deleted: false }]);
    assert.deepEqual(res.headers, { 'content-type': JSON_TYPE, 'cache-control': 'no-store', ...CORS });
  });

  test('reading and writing', async () => {
    const write = (body) => call(store, '', { method: 'POST', body });
    answered(await call(store, '?collection=No!'), 400, { error: 'A valid `collection` is required.', code: 'bad-collection' });
    answered(await write({ collection: 'plants', records: [] }), 400, { error: '`records` must be a non-empty array.', code: 'bad-records' });
    answered(await write({ collection: 'plants', records: Array(501).fill({}) }), 413, { error: 'At most 500 records per request.', code: 'too-many' });
    answered(await write({ collection: 'plants', records: [{}] }), 200, { ok: true, written: 0 });
    answered(await write({ collection: 'plants', records: [{ id: 'p1', updatedAt: at }] }), 200, { ok: true, written: 1 });
    answers = [[/^(SELECT id|INSERT)/, BROKEN]];
    answered(await call(store, '?collection=plants'), 500, { error: 'Could not read.', code: 'read-failed' });
    answered(await write({ collection: 'plants', records: [{ id: 'p1' }] }), 500, { error: 'Could not save.', code: 'write-failed' });
    assert.equal(released, 2);
  });

  test('another method is told which are allowed', async () => {
    const res = await call(store, '', { method: 'DELETE', pass: null });
    answered(res, 405, { error: 'Method not allowed.' });
    assert.equal(res.headers.allow, 'GET, POST, OPTIONS');
  });
});

/* ----------------------------------------------------- camera, trello -- */

test('camera: the address, never cached, and only to GET', async () => {
  process.env.CAMERA_STREAM_URL = 'https://cam.example/s';
  const res = await call(camera);
  answered(res, 200, { ok: true, url: 'https://cam.example/s', mode: 'iframe', label: null });
  assert.deepEqual(res.headers, { 'content-type': JSON_TYPE, 'cache-control': 'no-store' });
  const post = await call(camera, '', { method: 'POST' });
  answered(post, 405, { error: 'Method not allowed.' });
  assert.equal(post.headers.allow, 'GET');
});

test('trello: status, and what it refuses', async () => {
  process.env.TRELLO_KEY = 'k';
  process.env.TRELLO_TOKEN = 't';
  const res = await call(trello);
  assert.deepEqual([res.status, res.body.ok, res.body.configured, res.body.database], [200, true, true, true]);
  assert.deepEqual(res.headers, { 'content-type': JSON_TYPE, 'cache-control': 'no-store' });
  answered(await call(trello, '?action=lists'), 400, { error: 'A `board` is required.', code: 'bad-board' });
  answered(await call(trello, '?action=x'), 400, { error: 'Unknown action.', code: 'bad-action' });
  answered(await call(trello, '', { method: 'POST', body: 'x' }), 400, { error: 'Body must be JSON.' });
  const put = await call(trello, '', { method: 'PUT' });
  answered(put, 405, { error: 'Method not allowed.' });
  assert.equal(put.headers.allow, 'GET, POST');
  assert.deepEqual(fetched, []);
});

/* ------------------------------------------------------- weather, news -- */

test('weather: public and cacheable when it works, neither cached nor cross-origin when not', async () => {
  const failed = await call(weather, '?lat=1&lon=1', { pass: null, origin: SITE });
  answered(failed, 502, { ok: false, error: 'Could not reach the weather service.', code: 'upstream-failed' });
  assert.deepEqual(failed.headers, { 'content-type': JSON_TYPE, 'cache-control': 'no-store' });

  answerFetch = () => Response.json({ timezone: 'Asia/Tokyo' });
  const res = await call(weather, '?lat=1&lon=1', { pass: null });
  assert.deepEqual([res.status, res.body.ok, res.body.timezone], [200, true, 'Asia/Tokyo']);
  assert.equal(res.headers['cache-control'], 'public, max-age=300, s-maxage=600, stale-while-revalidate=1800');
  assert.equal((await call(weather, '?lat=1&lon=1', { pass: null })).body.cached, true);
});

test('news: public and cacheable when it works, not cached when it does not', async () => {
  const failed = await call(news, '?lang=es', { pass: null, origin: SITE });
  answered(failed, 502, { ok: false, error: 'No headlines available right now.', code: 'no-items' });
  assert.deepEqual(failed.headers, { 'content-type': JSON_TYPE, 'cache-control': 'no-store', ...CORS });

  answerFetch = () => new Response('<rss><item><title>Tokio</title><link>https://n.example/1</link></item></rss>');
  const res = await call(news, '?lang=es', { pass: null, origin: SITE });
  assert.deepEqual([res.status, res.body.lang, res.body.items.length], [200, 'es', 1]);
  assert.deepEqual(res.headers, {
    'content-type': JSON_TYPE, 'cache-control': 'public, max-age=300, s-maxage=600, stale-while-revalidate=3600', ...CORS
  });
});
