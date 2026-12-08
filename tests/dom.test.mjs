/* dom.js: the one place the site turns strings into markup. These check the
 * contract the page scripts rely on — values escaped by default, nested
 * templates kept as markup, and setHTML refusing anything else. */
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const HERE = dirname(fileURLToPath(import.meta.url));
globalThis.window = globalThis;
await import(join(HERE, '../assets/js/dom.js'));
const { html, raw, setHTML, esc, isSafe } = globalThis.DOM;

let pass = 0; const fails = [];
function check(name, actual, expected) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a === e) pass++; else fails.push(`${name}\n     expected ${e}\n     got      ${a}`);
}
const evil = '<img src=x onerror="alert(1)">\'&';
const str = v => String(v);

check('esc covers the five characters', esc(`<>&"'`), '&lt;&gt;&amp;&quot;&#39;');
check('esc of null and undefined is empty', [esc(null), esc(undefined)], ['', '']);
check('esc keeps numbers and booleans as text', [esc(0), esc(12.5), esc(false)], ['0', '12.5', 'false']);

check('an interpolated value is escaped',
  str(html`<p title="${evil}">${evil}</p>`),
  '<p title="&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&#39;&amp;">&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&#39;&amp;</p>');
check('the literal parts are left alone', str(html`<b class="x">&copy; ok</b>`), '<b class="x">&copy; ok</b>');
check('a nested template stays markup', str(html`<ul>${html`<li>${'a<b'}</li>`}</ul>`), '<ul><li>a&lt;b</li></ul>');
check('an array is joined with nothing, each item escaped or kept',
  str(html`<ul>${['x&y', html`<li>z</li>`, ['<i>']]}</ul>`), '<ul>x&amp;y<li>z</li>&lt;i&gt;</ul>');
check('null and undefined interpolate as empty', str(html`[${null}${undefined}]`), '[]');
check('numbers interpolate as themselves', str(html`${3}°${-0.5}`), '3°-0.5');
check('raw() is the only way past the escaping', str(html`<h1>${raw('A <em>b</em>')}</h1>`), '<h1>A <em>b</em></h1>');
check('a plain string is not safe', isSafe('<b>'), false);
check('html`` and raw() are', [isSafe(html``), isSafe(raw(''))], [true, true]);

/* setHTML against a stand-in element: innerHTML only for html``, and a plain
   string lands as text with an error logged. */
const el = () => ({ innerHTML: '', textContent: '' });
const a = el();
setHTML(a, html`<p>${evil}</p>`);
check('setHTML assigns built markup', a.innerHTML, '<p>&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&#39;&amp;</p>');

const logged = [];
const realError = console.error;
console.error = (...args) => logged.push(args.join(' '));
const b = el();
setHTML(b, '<img src=x onerror=alert(1)>');
console.error = realError;
check('setHTML refuses a plain string: no markup', b.innerHTML, '');
check('… shows it as text instead', b.textContent, '<img src=x onerror=alert(1)>');
check('… and says so', logged.length === 1 && /refused a plain string/.test(logged[0]), true);

console.log(fails.length
  ? `${pass} passed, ${fails.length} FAILED:\n` + fails.map(f => '  ✗ ' + f).join('\n')
  : `✓ all ${pass} dom.js assertions passed`);
process.exit(fails.length ? 1 : 0);
