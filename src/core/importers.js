'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { clean } = require('./options');

// web[01-10] and web[a,b] style ranges.
function expandRange(s) {
  // "[::1]" and friends are IPv6 addresses, not ranges.
  const m = /\[([\w,-]+)\]/.exec(s);
  if (!m) return [s];
  const items = m[1].split(',').flatMap((p) => {
    const r = /^(\d+)-(\d+)$/.exec(p);
    if (!r) { const l = /^([a-z])-([a-z])$/i.exec(p); if (!l) return [p]; const out = []; for (let c = l[1].charCodeAt(0); c <= l[2].charCodeAt(0); c++) out.push(String.fromCharCode(c)); return out; }
    const [a, b] = [+r[1], +r[2]];
    if (b < a || b - a > 4999) throw new Error(`The range ${p} is not valid`);
    return Array.from({ length: b - a + 1 }, (_, i) => String(a + i).padStart(r[1].length, '0'));
  });
  const pre = s.slice(0, m.index); const post = expandRange(s.slice(m.index + m[0].length));
  return items.flatMap((i) => post.map((p) => pre + i + p));
}

// One server per line: user@web[01-10].example.com:22 group=web tags=a,b
function parseList(text) {
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/(^|\s)#.*/, '').trim();
    if (!line) continue;
    const [target, ...rest] = line.split(/\s+/);
    const extra = { vars: {} };
    for (const kv of rest) {
      const i = kv.indexOf('='); if (i < 1) throw new Error(`Can't read "${kv}". Use name=value.`);
      const k = kv.slice(0, i); const v = kv.slice(i + 1);
      if (k === 'group') extra.group = v; else if (k === 'tags') extra.tags = v.split(',').filter(Boolean); else if (k === 'key') extra.keyFile = v; else if (k === 'user' || k === 'port' || k === 'name' || k === 'notes') extra[k] = v; else extra.vars[k] = v;
    }
    for (const t of expandRange(target)) {
      const at = t.lastIndexOf('@'); const user = at > 0 ? t.slice(0, at) : ''; let host = t.slice(at + 1); let port = '';
      const m = /^(\[[^\]]+\]|[^:]+):(\d+)$/.exec(host);
      if (m) { host = m[1]; port = m[2]; }
      host = host.replace(/^\[|\]$/g, '');
      out.push({ name: host, host, ...structuredClone(extra), user: user || extra.user || '', port: port || extra.port || '' });
    }
  }
  return out;
}

function parseCsv(text) {
  const rows = []; let row = []; let cell = ''; let quoted = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; }
    else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell.replace(/\r$/, '')); rows.push(row); }
  const head = (rows.shift() || []).map((h) => h.trim());
  const low = head.map((h) => h.toLowerCase());
  if (!low.includes('host')) throw new Error('The first CSV row must be headings and include "host"');
  return rows.filter((r) => r.some((c) => c.trim())).map((r) => {
    const g = (n) => { const i = low.indexOf(n); return i < 0 ? '' : (r[i] || '').trim(); };
    const vars = {};
    head.forEach((h, i) => { if (/^var\./i.test(h) && r[i]) vars[h.slice(4)] = r[i]; });
    return { name: g('name') || g('host'), host: g('host'), user: g('user'), port: g('port'), group: g('group'), tags: g('tags').split(/[;\s]+/).filter(Boolean), keyFile: g('key'), jumpName: g('jump'), notes: g('notes'), vars };
  });
}

// Imported by alias, because ssh itself reads the same file for the details.
function parseSshConfig(text, dir = path.join(os.homedir(), '.ssh'), depth = 0) {
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*(Host|Include)(?:\s+|\s*=\s*)(.+?)\s*$/i.exec(raw);
    if (!m) continue;
    const words = (m[2].match(/"[^"]*"|\S+/g) || []).map((w) => w.replace(/"/g, ''));
    if (m[1].toLowerCase() === 'host') { for (const w of words) if (!/[*?!]/.test(w)) out.push({ name: w, host: w, group: 'ssh config' }); continue; }
    if (depth > 4) continue;
    for (const w of words) {
      const full = w.startsWith('~') ? os.homedir() + w.slice(1) : path.resolve(dir, w);
      let files = [full];
      if (/[*?]/.test(path.basename(full))) {
        const re = new RegExp('^' + path.basename(full).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
        try { files = fs.readdirSync(path.dirname(full)).filter((f) => re.test(f)).map((f) => path.join(path.dirname(full), f)); } catch { files = []; }
      }
      for (const f of files) try { out.push(...parseSshConfig(fs.readFileSync(f, 'utf8'), dir, depth + 1)); } catch {}
    }
  }
  return out;
}

function parseAnsible(text) {
  const hosts = new Map(); const groupVars = {}; const children = {}; let section = 'ungrouped'; let kind = 'hosts';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/(^|\s)[#;].*/, '').trim();
    if (!line) continue;
    const s = /^\[([^\]:]+)(?::(\w+))?\]$/.exec(line);
    if (s) { section = s[1]; kind = s[2] || 'hosts'; continue; }
    const pairs = (str) => Object.fromEntries([...str.matchAll(/([\w.]+)\s*=\s*("[^"]*"|'[^']*'|\S+)/g)].map((m) => [m[1], m[2].replace(/^(['"])(.*)\1$/, '$2')]));
    if (kind === 'vars') { Object.assign(groupVars[section] ||= {}, pairs(line)); continue; }
    if (kind === 'children') { (children[section] ||= []).push(line); continue; }
    const [name] = line.split(/\s+/); const v = pairs(line.slice(name.length));
    for (const n of expandRange(name.replace(/\[(\w+):(\w+)\]/g, '[$1-$2]'))) {
      const h = hosts.get(n) || { groups: [], v: {} }; Object.assign(h.v, v); if (section !== 'ungrouped') h.groups.push(section); hosts.set(n, h);
    }
  }
  const parents = (g, seen = new Set()) => { for (const [p, c] of Object.entries(children)) if (c.includes(g) && !seen.has(p)) { seen.add(p); parents(p, seen); } return [...seen]; };
  return [...hosts].map(([name, h]) => {
    const anc = [...new Set(h.groups.flatMap((g) => parents(g)))];
    const v = Object.assign({}, groupVars.all, ...anc.map((g) => groupVars[g]), ...h.groups.map((g) => groupVars[g]), h.v);
    const vars = Object.fromEntries(Object.entries(v).filter(([k]) => !k.startsWith('ansible_') && /^[A-Za-z_]\w*$/.test(k)));
    return { name, host: v.ansible_host || name, user: v.ansible_user || v.ansible_ssh_user || '', port: v.ansible_port || v.ansible_ssh_port || '', keyFile: v.ansible_ssh_private_key_file || '', group: h.groups[0] || '', tags: [...new Set([...h.groups.slice(1), ...anc])], vars };
  });
}

function parse(format, text) {
  if (format === 'auto') {
    const t = text.trim();
    if (/^[{[]\s*["{\]]/.test(t)) format = 'json';
    else if (/^\s*(Host|Match|Include)\s+\S/im.test(t)) format = 'ssh';
    else if (/^\[[A-Za-z][\w.-]*(:\w+)?\]\s*$/m.test(t) || /ansible_\w+=/.test(t)) format = 'ansible';
    else if (/(^|,)"?host"?(,|$)/i.test(t.split(/\r?\n/)[0]) && t.includes(',')) format = 'csv';
    else format = 'list';
  }
  const dropped = [];
  let hosts;
  if (format === 'json') {
    const d = JSON.parse(text);
    hosts = (Array.isArray(d) ? d : d.hosts || []).map((h) => ({ ...h, options: clean(h.options, { allowLocal: false, dropped }) }));
  } else hosts = { ssh: parseSshConfig, ansible: parseAnsible, csv: parseCsv, list: parseList }[format](text);
  return { format, hosts, dropped: [...new Set(dropped)] };
}

const csvCell = (v) => { let s = String(v ?? ''); if (/^[=+@\t\r-]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s; return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const toCsv = (rows) => rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';

function exportHosts(db, format, ids) {
  const hosts = db.hosts.filter((h) => !ids || ids.includes(h.id));
  const jump = (h) => db.hosts.find((x) => x.id === h.jumpId)?.name || '';
  if (format === 'json') return JSON.stringify({ hosts: hosts.map(({ id, jumpId, ...h }) => ({ ...h, jumpName: db.hosts.find((x) => x.id === jumpId)?.name })) }, null, 2);
  if (format === 'csv') {
    const vars = [...new Set(hosts.flatMap((h) => Object.keys(h.vars || {})))];
    return toCsv([['name', 'host', 'user', 'port', 'group', 'tags', 'key', 'jump', 'notes', ...vars.map((v) => 'var.' + v)], ...hosts.map((h) => [h.name, h.host, h.user, h.port, h.group, (h.tags || []).join(';'), h.keyFile, jump(h), h.notes, ...vars.map((v) => h.vars?.[v])])]);
  }
  return hosts.map((h) => {
    const l = [`Host ${h.name.replace(/\s+/g, '-')}`, `  HostName ${h.host}`];
    if (h.user) l.push(`  User ${h.user}`); if (h.port) l.push(`  Port ${h.port}`);
    if (h.keyFile) l.push(`  IdentityFile "${h.keyFile}"`); if (jump(h)) l.push(`  ProxyJump ${jump(h).replace(/\s+/g, '-')}`);
    for (const [k, v] of Object.entries(h.options || {})) for (const x of [].concat(v)) l.push(`  ${k} ${x}`);
    return l.join('\n');
  }).join('\n\n') + '\n';
}
module.exports = { parse, expandRange, exportHosts, toCsv };
