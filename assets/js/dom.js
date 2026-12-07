/* ==========================================================================
   dom.js — the one place this site turns a string into markup.

   Load it first, before i18n.js and shell.js. It defines window.DOM:

     DOM.html`<p class="x">${value}</p>`
         A tagged template. Every interpolated value is HTML-escaped unless it
         is itself the result of DOM.html (or DOM.raw), so a nested template
         stays markup and anything else, however it got there, stays text.
         Arrays are joined with no separator, each item treated the same way,
         so `${rows.map(row => DOM.html`<li>${row}</li>`)}` needs no join('').
         null and undefined become ''.

     DOM.raw(markup)
         Marks a string the page already trusts as markup: the site's own
         dictionary strings that carry <em> and the like. The only way past
         the escaping, so every use of it is a line to read in a review.

     DOM.setHTML(el, safe)
         The only place a page assigns innerHTML. It accepts what DOM.html or
         DOM.raw built and nothing else: a plain string is refused, logged as
         an error and shown as text, so a forgotten escape shows up as
         visible markup on the page rather than as a script running in it.

     DOM.esc(value)
         The escaper itself, for building attribute strings outside markup.
   ========================================================================== */

(function (global) {
  'use strict';

  function esc(str) {
    return String(str === null || str === undefined ? '' : str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /** A string known to be markup. Only html`` and raw() make one. */
  function SafeHTML(markup) { this.markup = markup; }
  SafeHTML.prototype.toString = function () { return this.markup; };

  function piece(v) {
    if (v instanceof SafeHTML) return v.markup;
    if (Array.isArray(v)) return v.map(piece).join('');
    return esc(v);
  }

  function html(strings) {
    var out = strings[0];
    for (var i = 1; i < strings.length; i++) out += piece(arguments[i]) + strings[i];
    return new SafeHTML(out);
  }

  function raw(markup) {
    return new SafeHTML(markup === null || markup === undefined ? '' : String(markup));
  }

  function setHTML(el, safe) {
    if (!(safe instanceof SafeHTML)) {
      if (global.console) console.error('DOM.setHTML refused a plain string; build it with DOM.html. Shown as text.');
      el.textContent = safe === null || safe === undefined ? '' : String(safe);
      return el;
    }
    el.innerHTML = safe.markup;
    return el;
  }

  global.DOM = {
    html: html,
    raw: raw,
    setHTML: setHTML,
    esc: esc,
    isSafe: function (v) { return v instanceof SafeHTML; }
  };
})(window);
