'use strict';
const NAMES = { mon: ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'], dow: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] };
const ALIAS = { '@hourly': '0 * * * *', '@daily': '0 0 * * *', '@weekly': '0 0 * * 0', '@monthly': '0 0 1 * *' };
function field(text, lo, hi, names) {
  const set = new Set();
  for (const part of text.toLowerCase().split(',')) {
    const m = /^(\*|[a-z0-9]+)(?:-([a-z0-9]+))?(?:\/(\d+))?$/.exec(part);
    const num = (s) => { const i = names ? names.indexOf(s) : -1; const n = i >= 0 ? i + (names === NAMES.mon ? 1 : 0) : /^\d+$/.test(s) ? +s : NaN; if (!(n >= lo && n <= hi)) throw new Error(`"${s}" is out of range in the schedule`); return n; };
    if (!m || m[3] === '0') throw new Error(`Can't read "${part}" in the schedule`);
    let a; let b;
    if (m[1] === '*') { a = lo; b = hi; } else { a = num(m[1]); b = m[2] ? num(m[2]) : m[3] ? hi : a; }
    if (b < a) throw new Error(`"${part}" runs backwards`);
    for (let i = a; i <= b; i += +(m[3] || 1)) set.add(i);
  }
  return set;
}
function parse(expr) {
  const p = (ALIAS[String(expr).trim()] || String(expr)).trim().split(/\s+/);
  if (p.length !== 5) throw new Error('A schedule has five parts: minute, hour, day, month, weekday');
  const dow = field(p[4], 0, 7, NAMES.dow); if (dow.has(7)) dow.add(0);
  return { min: field(p[0], 0, 59), hour: field(p[1], 0, 23), dom: field(p[2], 1, 31), mon: field(p[3], 1, 12, NAMES.mon), dow, anyDom: p[2].startsWith('*'), anyDow: p[4].startsWith('*') };
}
function dayMatches(c, d) {
  if (!c.mon.has(d.getMonth() + 1)) return false;
  const a = c.dom.has(d.getDate()); const b = c.dow.has(d.getDay());
  return c.anyDom || c.anyDow ? a && b : a || b;
}
const matches = (c, d) => c.min.has(d.getMinutes()) && c.hour.has(d.getHours()) && dayMatches(c, d);
function next(expr, from = new Date()) {
  const c = parse(expr); const d = new Date(from); d.setSeconds(0, 0); d.setMinutes(d.getMinutes() + 1);
  for (let day = 0; day < 1500; day++) {
    if (dayMatches(c, d)) { const today = d.getDate(); while (d.getDate() === today) { if (matches(c, d)) return d; d.setMinutes(d.getMinutes() + 1); } } else { d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + 1); }
  }
  return null;
}
module.exports = { parse, matches, next };
