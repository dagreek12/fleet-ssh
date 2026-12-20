'use strict';
// Small helpers. All text goes in as text nodes, so server output can never become markup.
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'hidden' || k === 'open' || k === 'indeterminate') e[k] = v;
    else if (k === 'data') Object.assign(e.dataset, v);
    else e.setAttribute(k === 'cls' ? 'class' : k, v === true ? '' : v);
  }
  add(e, kids);
  if (tag === 'select' && props && 'value' in props) e.value = props.value;
  return e;
}
function add(e, kids) { for (const k of kids.flat(9)) if (k !== null && k !== undefined && k !== false) e.append(k); return e; }
const fill = (e, ...kids) => { e.replaceChildren(); return add(e, kids); };
const btn = (label, onclick, cls = '', props = {}) => h('button', { type: 'button', cls: 'btn ' + cls, onclick: (ev) => Promise.resolve(onclick(ev)).catch(fail), ...props }, label);
const field = (label, control, hint, wide) => h('label', { cls: 'field' + (wide ? ' wide' : '') }, h('span', null, label), control, hint && h('small', { cls: 'soft' }, hint));
const check = (label, checked, onchange, props) => h('label', { cls: 'check' }, h('input', { type: 'checkbox', checked: !!checked, onchange: (e) => onchange?.(e.target.checked), ...props }), label);
const select = (value, options, onchange, props) => h('select', { ...props, value, onchange: (e) => onchange?.(e.target.value) }, options.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return h('option', { value: v }, l); }));
const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;
function toast(text, bad) { const t = h('div', { cls: 'toast' + (bad ? ' bad' : '') }, text); document.getElementById('toasts').append(t); setTimeout(() => t.remove(), bad ? 9000 : 4000); }
function fail(e) { if (e) toast(e.message || String(e), true); }
async function call(method, ...args) { const r = await window.fleet.call(method, ...args); if (r.error) throw new Error(r.error); return r.value; }
// Opens a dialog. `onok` may throw to keep it open with the message shown.
function dialog({ title, body, ok = 'Save', okClass = 'primary', onok, narrow, extra, cancel = 'Cancel' }) {
  return new Promise((resolve) => {
    const err = h('span', { cls: 'bad grow', role: 'alert' });
    const d = h('dialog', { cls: narrow ? 'narrow' : '', 'aria-label': title }, h('header', null, h('h1', null, title)), h('div', { cls: 'body' }, body),
      h('footer', null, err, extra, cancel && btn(cancel, () => close(false)), ok && btn(ok, async (ev) => { const b = ev.currentTarget; b.disabled = true; err.textContent = ''; try { const v = await onok?.(); close(v === undefined ? true : v); } catch (e) { err.textContent = e.message; } finally { b.disabled = false; } }, okClass)));
    let result = false; const close = (v) => { result = v; d.close(); };
    d.addEventListener('close', () => { d.remove(); resolve(result); });
    document.body.append(d); d.showModal();
  });
}
const confirmBox = (title, text, ok, danger = true) => dialog({ title, body: [].concat(text).map((t) => (t instanceof Node ? t : h('p', null, t))), ok, okClass: danger ? 'danger' : 'primary', narrow: true });
const when = (t) => (t ? new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '');
const took = (ms) => (ms === undefined || ms === null ? '' : ms < 1000 ? `${ms} ms` : ms < 60000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s`);
const varsText = (v) => Object.entries(v || {}).map(([k, x]) => `${k}=${x}`).join('\n');
const parseVars = (t) => Object.fromEntries(t.split('\n').filter((l) => l.trim()).map((l) => { const i = l.indexOf('='); if (i < 1) throw new Error(`Write variables as name=value. Can't read "${l}".`); return [l.slice(0, i).trim(), l.slice(i + 1)]; }));
const empty = (text, ...actions) => h('div', { cls: 'empty' }, h('p', null, text), h('div', { cls: 'row' }, actions));
