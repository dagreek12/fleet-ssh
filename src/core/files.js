'use strict';
// Batch uploader. Each server gets one connection that compares files, then one that
// carries everything still needed as a tar stream. Files are checked before they
// replace anything, and each replacement is a single rename.
const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const { q, render, expand } = require('./args');

const MAX_FILES = 50000; const MAX_TEMPLATE = 5 * 1024 * 1024;
const COMMON = `T=$(printf '\\t')
R() { printf '\\001FLEET\\t%s\\t%s\\t%s\\n' "$1" "$2" "$3"; }
H() { if command -v sha256sum >/dev/null 2>&1; then sha256sum < "$1" | cut -d' ' -f1; elif command -v shasum >/dev/null 2>&1; then shasum -a 256 < "$1" | cut -d' ' -f1; elif command -v openssl >/dev/null 2>&1; then openssl dgst -sha256 < "$1" | sed 's/.* //'; else echo -; fi; }
X() { case "$1" in "~/"*) printf '%s' "$HOME/\${1#??}";; *) printf '%s' "$1";; esac; }
`;
const CHECK = COMMON + `while IFS="$T" read -r n p; do
t=$(X "$p")
if [ -d "$t" ]; then R "$n" folder ''; elif [ -e "$t" ]; then R "$n" has "$(H "$t" 2>/dev/null)"; else R "$n" new ''; fi
done
R end ok ''`;

function installScript(o) {
  return `${COMMON}umask 022
fail=0; changed=0; UNDO=${o.undo ? 1 : 0}; BAK=${q(o.backup || '')}; OWNER=${q(o.owner || '')}
d0=$(X ${q(o.firstDir)}); mkdir -p "$d0" || exit 4
s=$(mktemp -d "$d0/.fleet-XXXXXX") || exit 4
trap 'rm -rf "$s"' EXIT; trap 'exit 4' HUP INT TERM
( cd "$s" && tar -xf - ) || { echo "The files could not be unpacked on the server" >&2; exit 4; }
[ -f "$s/end" ] || { echo "The upload was cut off. Nothing was changed." >&2; exit 4; }
: > "$s/done"
bad() { R "$n" failed "$1"; fail=1; }
while IFS="$T" read -r n sum mode p; do
t=$(X "$p"); f="$s/f$n"; h=$(H "$f")
if [ "$h" != "$sum" ] && [ "$h" != - ]; then bad "arrived damaged or changed while uploading"; continue; fi
if [ -L "$t" ]; then r=$(readlink -f "$t" 2>/dev/null); [ -n "$r" ] && t=$r; fi
dir=\${t%/*}; [ -n "$dir" ] || dir=/
mkdir -p "$dir" || { bad "its folder could not be created"; continue; }
if [ -d "$t" ]; then bad "there is a folder with this name"; continue; fi
m=\${mode#?}; own=; was=new
if [ -e "$t" ]; then
was=replaced
own=$(stat -c %u:%g "$t" 2>/dev/null || stat -f %u:%g "$t" 2>/dev/null)
case "$mode" in k*) k=$(stat -c %a "$t" 2>/dev/null || stat -f %Lp "$t" 2>/dev/null); [ -n "$k" ] && m=$k;; esac
if [ "$UNDO" = 1 ]; then cp -p "$t" "$s/u$n" || { bad "the old file could not be saved"; continue; }; fi
if [ -n "$BAK" ]; then cp -p "$t" "$t.bak-$BAK" || { bad "the backup copy could not be made"; continue; }; fi
fi
tmp="$dir/.fleet-$$-$n"
if ! mv "$f" "$tmp"; then rm -f "$tmp"; bad "it could not be written"; continue; fi
if [ -n "$OWNER" ]; then chown "$OWNER" "$tmp" || { rm -f "$tmp"; bad "the owner could not be set"; continue; }
elif [ -n "$own" ]; then chown "$own" "$tmp" 2>/dev/null; fi
if chmod "$m" "$tmp" && mv -f "$tmp" "$t"; then :; else rm -f "$tmp"; bad "it could not be put in place"; continue; fi
command -v restorecon >/dev/null 2>&1 && restorecon "$t" 2>/dev/null
printf '%s\\t%s\\t%s\\n' "$was" "$n" "$t" >> "$s/done"; changed=1; R "$n" "$was" ''
done < "$s/plan"
${o.after ? `if [ "$fail" = 0 ] && { [ "$changed" = 1 ] || [ ${o.afterAlways ? 1 : 0} = 1 ]; }; then
R cmd start ''
sh -c ${q(o.after)} </dev/null; rc=$?
[ "$rc" = 0 ] || { R cmd failed "$rc"; fail=1; }
fi` : ''}
if [ "$fail" = 1 ] && [ "$UNDO" = 1 ] && [ "$changed" = 1 ]; then
ok=1
while IFS="$T" read -r was n t; do
if [ "$was" = new ]; then rm -f "$t" || ok=0; else cp -p "$s/u$n" "$t.fleet-$$" && mv -f "$t.fleet-$$" "$t" || ok=0; fi
done < "$s/done"
R undo "$ok" ''
fi
[ "$fail" = 0 ] || exit 3`;
}

const glob = (g) => new RegExp('^' + g.replace(/\/$/, '').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\0').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\0/g, '.*') + '$');
// Lists every file under the chosen paths. Links to folders are not followed, which avoids loops.
function scan(items, exclude = '') {
  const rules = String(exclude).split('\n').map((s) => s.trim()).filter(Boolean).map((g) => [g.includes('/'), glob(g.replace(/^\.?\//, ''))]);
  const skip = (rel) => rules.some(([full, re]) => re.test(full ? rel : rel.split('/').at(-1)));
  const out = []; let links = 0;
  const addFile = (item, file, rel, st) => { if (out.length >= MAX_FILES) throw new Error(`That is more than ${MAX_FILES.toLocaleString()} files. Upload an archive instead.`); out.push({ item, file, rel, size: st.size, mode: process.platform === 'win32' ? 0o644 : st.mode & 0o777 }); };
  for (const item of items) {
    const full = expand(item.path || ''); if (!path.isAbsolute(full)) throw new Error(`Use a full path for "${item.path}"`);
    let st; try { st = fs.statSync(full); } catch { throw new Error(`${item.path} is no longer on this computer`); }
    if (st.isFile()) { addFile(item, full, null, st); continue; }
    if (!st.isDirectory()) throw new Error(`${item.path} is not a file or folder`);
    const walk = (dir, rel) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
        const r = rel ? `${rel}/${e.name}` : e.name; if (skip(r)) continue; const f = path.join(dir, e.name);
        if (e.isDirectory()) walk(f, r);
        else { let s; try { s = fs.statSync(f); } catch { links++; continue; } if (s.isFile()) addFile(item, f, r, s); else links++; }
      }
    };
    walk(full, '');
  }
  return { files: out, links };
}
function inspect(paths, exclude) {
  return paths.map((p) => { try { const { files, links } = scan([{ path: p }], exclude); return { path: p, name: path.basename(expand(p)), folder: fs.statSync(expand(p)).isDirectory(), files: files.length, size: files.reduce((a, f) => a + f.size, 0), links }; } catch (e) { return { path: p, name: path.basename(p), error: e.message, files: 0, size: 0 }; } });
}

function checkOptions(f, sudo) {
  if (!f?.items?.length) throw new Error('Add at least one file or folder to upload');
  if (f.mode && !/^[0-7]{3,4}$/.test(f.mode)) throw new Error('Permissions are three or four digits from 0 to 7, such as 644');
  if (f.owner && !/^[A-Za-z0-9_.][\w.-]*(:[\w.-]+)?$/.test(f.owner)) throw new Error('Write the owner as user or user:group');
  if (sudo && [f.dest, ...f.items.map((i) => i.dest)].some((d) => String(d || '').trim().startsWith('~'))) throw new Error('Use a full path instead of ~ when uploading with sudo');
}
// Where each local file goes on this server.
function destinations(db, host, job, files, index) {
  const f = job.files; const r = (t) => render(String(t || '').trim(), db, host, index); const base = r(f.dest); const seen = new Map();
  return files.map((x) => {
    const own = r(x.item.dest); const name = path.basename(expand(x.item.path)); let to;
    if (x.rel === null) to = own ? (own.endsWith('/') ? own + name : own) : `${base.replace(/\/+$/, '')}/${name}`;
    else to = `${(own || `${base.replace(/\/+$/, '')}/${name}`).replace(/\/+$/, '')}/${x.rel}`;
    if (!own && !base) throw new Error('Enter the folder on the servers to upload into');
    if (!/^(\/|~\/)/.test(to)) throw new Error(`"${to}" is not a full path. Start it with / or ~/`);
    if (/[\t\r\n\0]/.test(to)) throw new Error(`The name "${x.file}" contains a tab or line break, which can't be uploaded`);
    to = to.replace(/\/{2,}/g, '/');
    if (to.split('/').includes('..')) throw new Error(`"${to}" can't contain ..`);
    if (seen.has(to)) throw new Error(`Two files would both be saved as ${to}`);
    seen.set(to, 1); return { ...x, to };
  });
}

function hashFile(file) { return new Promise((ok, no) => { const h = createHash('sha256'); let size = 0; fs.createReadStream(file).on('data', (b) => { h.update(b); size += b.length; }).on('error', no).on('end', () => ok({ sum: h.digest('hex'), size })); }); }
// Hashes each file once per run, however many servers it goes to.
function hasher() {
  const done = new Map(); let chain = Promise.resolve();
  return async (x, db, host, index) => {
    if (x.item.template && x.size <= MAX_TEMPLATE) {
      const raw = fs.readFileSync(x.file); const text = raw.toString('utf8');
      if (Buffer.from(text, 'utf8').equals(raw)) { const data = Buffer.from(render(text, db, host, index)); return { data, size: data.length, sum: createHash('sha256').update(data).digest('hex') }; }
    }
    if (!done.has(x.file)) { const p = chain.then(() => hashFile(x.file)); chain = p.catch(() => {}); done.set(x.file, p); }
    return done.get(x.file);
  };
}

function tarHeader(name, size) {
  const b = Buffer.alloc(512); b.write(name, 0); b.write('0000600\0', 100); b.write('0000000\0', 108); b.write('0000000\0', 116);
  if (size < 0o77777777777) b.write(size.toString(8).padStart(11, '0') + '\0', 124); else { b[124] = 0x80; b.writeBigUInt64BE(BigInt(size), 128); }
  b.write('00000000000\0', 136); b.write('        ', 148); b.write('0', 156); b.write('ustar\x0000', 257);
  let sum = 0; for (const x of b) sum += x; b.write(sum.toString(8).padStart(6, '0') + '\0 ', 148); return b;
}
const pad = (n) => Buffer.alloc((512 - (n % 512)) % 512);
// Writes the stream for one server, respecting the pipe's pace and an optional limit.
function feeder(entries, { limit, progress }) {
  return async (out) => {
    const total = entries.reduce((a, e) => a + e.size, 0); let sent = 0; const t0 = Date.now(); const rate = +limit > 0 ? (+limit * 1000) / 8 : 0;
    const write = async (buf, count) => {
      if (!buf.length) return; if (out.destroyed || out.writableEnded) throw Object.assign(new Error('closed'), { closed: true });
      if (!out.write(buf)) await new Promise((ok, no) => { const off = () => { out.off('drain', yes); out.off('close', shut); out.off('error', shut); }; const yes = () => { off(); ok(); }; const shut = () => { off(); no(Object.assign(new Error('closed'), { closed: true })); }; out.on('drain', yes); out.on('close', shut); out.on('error', shut); });
      if (count) { sent += buf.length; progress(sent, total); if (rate) { const ahead = (sent / rate) * 1000 - (Date.now() - t0); if (ahead > 5) await new Promise((r) => setTimeout(r, ahead)); } }
    };
    const plan = Buffer.from(entries.map((e) => `${e.n}\t${e.sum}\t${e.modeText}\t${e.to}\n`).join(''));
    await write(tarHeader('plan', plan.length)); await write(plan); await write(pad(plan.length)); progress(0, total);
    for (const e of entries) {
      await write(tarHeader('f' + e.n, e.size));
      if (e.data) await write(e.data, true);
      else {
        let left = e.size;
        for await (const b of fs.createReadStream(e.file, { highWaterMark: rate ? Math.max(1024, Math.min(65536, Math.ceil(rate / 5))) : 65536 })) { const part = b.length > left ? b.subarray(0, left) : b; left -= part.length; await write(part, true); if (!left) break; }
        // The file shrank meanwhile. Fill the gap; the server's checksum test will reject it.
        while (left > 0) { const z = Buffer.alloc(Math.min(left, 65536)); left -= z.length; await write(z, true); }
      }
      await write(pad(e.size));
    }
    await write(tarHeader('end', 0)); await write(Buffer.alloc(1024));
  };
}
const size = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`);

// Turns the script's marker lines into readable ones and keeps count.
function reader(names) {
  let rest = ''; const seen = new Map(); const tally = { added: 0, replaced: 0, failed: 0, command: null, undo: null };
  const line = (l) => {
    // Command output without a final line break can sit in front of a marker.
    const m = /^(.*?)\x01FLEET\t([^\t]*)\t([^\t]*)\t(.*?)\r?$/.exec(l); if (!m) return l + '\n'; if (m[1]) return m[1] + '\n' + line(l.slice(m[1].length)); const [, , n, what, info] = m;
    if (n === 'cmd') { if (what === 'failed') tally.command = +info; return what === 'start' ? 'Running the command\n' : `The command failed with exit code ${info}\n`; }
    if (n === 'undo') { tally.undo = what === '1'; return tally.undo ? 'Every change on this server was undone\n' : 'Some changes could not be undone. Check this server.\n'; }
    if (seen.has(n) || !names.has(n)) return ''; seen.set(n, what); const to = names.get(n);
    if (what === 'failed') { tally.failed++; return `Failed    ${to}: ${info}\n`; }
    if (what === 'new') tally.added++; else tally.replaced++; return `${what === 'new' ? 'Added     ' : 'Replaced  '}${to}\n`;
  };
  return { tally, push(t) { rest += t; const i = rest.lastIndexOf('\n'); if (i < 0) return ''; const done = rest.slice(0, i); rest = rest.slice(i + 1); return done.split('\n').map(line).join(''); }, flush() { const t = rest; rest = ''; return t ? line(t) : ''; } };
}
module.exports = { scan, inspect, checkOptions, destinations, hasher, feeder, reader, installScript, CHECK, size };
