'use strict';
// Editor for every SSH option. `values` is changed in place.
let algorithms = null;
function optionEditor(values, onchange = () => {}) {
  let term = ''; let onlySet = false; const body = h('div', { cls: 'opts' });
  const known = new Map(S.catalog.options.map((o) => [o.name, o]));
  const set = (name, v, row) => { if (v.length) values[name] = v; else delete values[name]; row.classList.toggle('set', name in values); onchange(values); };
  const row = (o) => {
    const cur = values[o.name]; const r = h('div', { cls: 'opt' + (cur !== undefined ? ' set' : '') }); let c;
    if (o.multi) c = h('textarea', { rows: Math.max(1, [].concat(cur || []).length), placeholder: 'One per line', 'aria-label': o.name, value: [].concat(cur || []).join('\n'), onchange: (e) => set(o.name, e.target.value.split('\n').map((x) => x.trim()).filter(Boolean), r) });
    else if (o.values) { const list = [['', 'Default'], ...o.values]; if (cur && !o.values.includes(cur)) list.push(cur); c = select(cur || '', list, (v) => set(o.name, v, r), { 'aria-label': o.name }); }
    else { const alg = algorithms?.[o.name]; const id = 'alg-' + o.name; c = h('input', { value: cur || '', placeholder: 'Default', 'aria-label': o.name, list: alg?.length ? id : null, onchange: (e) => set(o.name, e.target.value.trim(), r) }); if (alg?.length) c = h('span', null, c, h('datalist', { id }, alg.map((a) => h('option', { value: a })))); }
    return add(r, [h('span', { cls: 'mono' }, o.name), h('span', { cls: 'soft small' }, o.desc, o.local && h('span', { cls: 'bad' }, ' Runs on this computer.')), c]);
  };
  const draw = () => {
    const t = term.toLowerCase(); const cats = new Map();
    const custom = Object.keys(values).filter((k) => !known.has(k)).map((name) => ({ name, category: 'Other', desc: 'Added by name' }));
    for (const o of [...S.catalog.options, ...custom]) if ((!onlySet || o.name in values) && (!t || (o.name + ' ' + o.desc).toLowerCase().includes(t))) { if (!cats.has(o.category)) cats.set(o.category, []); cats.get(o.category).push(o); }
    fill(body, [...cats].map(([c, list]) => h('section', null, h('h2', null, c), list.map(row))), !cats.size && h('p', { cls: 'soft' }, onlySet && !t ? 'No options are set here.' : 'No option matches. You can add it by name.'));
  };
  draw();
  if (!algorithms) { algorithms = {}; call('algorithms').then((a) => { algorithms = a; if (!body.contains(document.activeElement)) draw(); }).catch(() => {}); }
  return h('div', { cls: 'opts' }, h('div', { cls: 'row' }, h('input', { type: 'search', cls: 'grow', placeholder: `Search ${S.catalog.options.length} options`, 'aria-label': 'Search options', oninput: (e) => { term = e.target.value; draw(); } }), check('Only options in use', false, (v) => { onlySet = v; draw(); }),
    btn('Add by name', async () => { const n = h('input'); const v = h('input'); await dialog({ title: 'Add an option', narrow: true, ok: 'Add option', body: [h('p', { cls: 'soft' }, 'For options in a newer version of OpenSSH than this app knows about.'), field('Name', n), field('Value', v)], onok: () => { if (!/^[A-Za-z][A-Za-z0-9]*$/.test(n.value.trim()) || !v.value.trim()) throw new Error('Enter a name and a value'); values[n.value.trim()] = v.value.trim(); onchange(values); draw(); } }); })), body);
}
