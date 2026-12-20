'use strict';
const test = require('node:test'); const assert = require('node:assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
const { execFileSync } = require('child_process');
process.env.PATH = path.join(__dirname, 'fakebin') + ':' + process.env.PATH;
const { Core } = require('../src/core'); const cron = require('../src/core/cron'); const { parse, expandRange } = require('../src/core/importers'); const { CATALOG } = require('../src/core/options'); const A = require('../src/core/args');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-'));
const enc = { canEncrypt: () => true, encrypt: (s) => Buffer.from(s).toString('base64'), decrypt: (s) => Buffer.from(s, 'base64').toString() };
const fresh = (t, p = enc) => { const c = new Core(tmp(), p); t.after(() => c.shutdown()); return c; };
const add = (c, host, x = {}) => c.save('hosts', { name: host, host, user: 'u', ...x });
const run = (c, job) => new Promise((res) => { const r = c.startRun({ type: 'command', interpreter: 'sh', ...job }); const h = (n, d) => { if (n === 'run:done' && d.runId === r.runId) { c.off('event', h); res(c.getRun(r.runId)); } }; c.on('event', h); });
const text = (h, s) => h.chunks.filter((x) => !s || x[0] === s).map((x) => x[1]).join('');

test('runs on every server and reports each result', async (t) => {
  const c = fresh(t); const ids = ['a1', 'a2', 'down1'].map((h) => add(c, h).id);
  const r = await run(c, { hostIds: ids, command: `echo "hi {{name}}" 'it'"'"'s' '{{.Names}}'; echo oops >&2; [ {{index}} = 1 ] || exit 3` });
  assert.deepEqual(r.hosts.map((h) => h.state), ['ok', 'failed', 'unreachable']);
  assert.equal(text(r.hosts[0], 'out'), "hi a1 it's {{.Names}}\n"); assert.equal(text(r.hosts[0], 'err'), 'oops\n');
  assert.equal(r.hosts[1].code, 3); assert.match(r.hosts[2].message, /Connection refused/);
});
test('passwords go only to the server they belong to, including config aliases', async (t) => {
  const c = fresh(t); const ids = ['pw1', 'alias', 'pw2'].map((h) => { const x = add(c, h, { auth: 'password' }); c.setSecret(x.id, 'password', h === 'pw2' ? 'wrong' : `secret '"$x for ${h}`); return x.id; });
  const r = await run(c, { hostIds: ids, command: 'echo in' });
  assert.deepEqual(r.hosts.map((h) => h.state), ['ok', 'ok', 'unreachable']);
  assert.ok(!JSON.stringify(c.getState()).includes('secret')); assert.ok(!JSON.stringify(r).includes('secret'));
  assert.ok(!fs.readFileSync(path.join(c.dir, 'data.json'), 'utf8').includes('secret'));
});
test('without encryption, secrets stay in memory', (t) => { const c = fresh(t, {}); const h = add(c, 'x'); assert.equal(c.setSecret(h.id, 'password', 'p').stored, false); assert.equal(fs.readFileSync(path.join(c.dir, 'secrets.json'), 'utf8'), '{}'); assert.equal(c.getSecret(h.id, 'password'), 'p'); });
test('sudo password is used but never shown or left in input', async (t) => {
  const c = fresh(t); const h = add(c, 's1'); const b = add(c, 's2'); c.setSecret(h.id, 'sudo', 'root pw'); c.setSecret(b.id, 'sudo', 'bad');
  const r = await run(c, { hostIds: [h.id, b.id], sudo: { on: true, user: 'app' }, env: [{ key: 'V', value: "a 'b'" }], command: 'echo "$SUDOED $AS $V"; cat', stdin: 'from stdin' });
  assert.equal(text(r.hosts[0]), "yes app a 'b'\nfrom stdin\n"); assert.equal(r.hosts[1].state, 'failed'); assert.match(text(r.hosts[1]), /incorrect password/);
});
test('folder, variables and other interpreters', async (t) => {
  const c = fresh(t); const h = add(c, 'a'); const d = path.join(tmp(), "it's here"); fs.mkdirSync(d);
  for (const [i, cmd] of [['sh', 'pwd; echo "$X"'], ['bash', '[[ 1 == 1 ]] && pwd; echo "$X"'], ['python3', 'import os\nprint(os.getcwd())\nprint(os.environ["X"])']]) { const r = await run(c, { hostIds: [h.id], interpreter: i, cwd: d, env: [{ key: 'X', value: '$HOME "q"' }], command: cmd }); assert.equal(text(r.hosts[0]), `${d}\n$HOME "q"\n`, i); }
  assert.throws(() => c.startRun({ type: 'command', interpreter: 'raw', cwd: '/x', hostIds: [h.id], command: 'x' }), /need a shell/);
});
test('timeout, cancel, retries and accepted exit codes', async (t) => {
  const c = fresh(t); const a = add(c, 'a'); const d = add(c, 'down');
  let r = await run(c, { hostIds: [a.id], timeout: 0.5, command: 'sleep 30' }); assert.equal(r.hosts[0].state, 'timeout');
  r = await run(c, { hostIds: [d.id, a.id], retries: 2, okCodes: '0, 4', command: 'exit 4' }); assert.equal(r.hosts.find((h) => h.name === 'down').attempts, 3); assert.equal(r.hosts.find((h) => h.name === 'a').state, 'ok');
  const p = run(c, { hostIds: [a.id, d.id], strategy: { concurrency: 1 }, command: 'sleep 30' }); await new Promise((s) => setTimeout(s, 400)); c.cancelRun([...c.runs.keys()][0]); r = await p; assert.deepEqual(r.hosts.map((h) => h.state), ['cancelled', 'cancelled']);
});
test('batches, trial server and failure limit', async (t) => {
  const c = fresh(t); const ids = Array.from({ length: 8 }, (_, i) => add(c, `n${i}`).id);
  let r = await run(c, { hostIds: ids, strategy: { concurrency: 8, canary: 1 }, command: 'exit 1' }); assert.deepEqual(r.counts, { failed: 1, skipped: 7 });
  r = await run(c, { hostIds: ids, strategy: { concurrency: 1, stopAfter: 25, stopUnit: 'percent' }, command: 'exit 1' }); assert.deepEqual(r.counts, { failed: 2, skipped: 6 });
  const log = path.join(tmp(), 'log'); process.env.FAKE_LOG = log; const t0 = Date.now();
  r = await run(c, { hostIds: ids, strategy: { concurrency: 8, batchSize: 4, batchPause: 1 }, command: 'true' }); delete process.env.FAKE_LOG; assert.deepEqual(r.counts, { ok: 8 }); assert.ok(Date.now() - t0 >= 1000);
  const ts = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l).t).sort(); assert.ok(ts[4] - ts[3] > 700);
});
test('live input reaches all servers', async (t) => {
  const c = fresh(t); const ids = ['l1', 'l2'].map((h) => add(c, h).id); const p = run(c, { type: 'live', hostIds: ids }); await new Promise((s) => setTimeout(s, 500));
  const id = [...c.runs.keys()][0]; c.sendInput(id, 'echo from $FAKE_HOST\n'); c.sendInput(id, 'exit\n'); const r = await p; assert.deepEqual(r.hosts.map((h) => text(h)), ['from l1\n', 'from l2\n']);
});
test('output limit keeps the end', async (t) => { const c = fresh(t); c.saveSettings({ maxOutputKB: 16 }); const h = add(c, 'a'); const r = await run(c, { hostIds: [h.id], command: 'seq 1 20000; echo é-end' }); assert.ok(r.hosts[0].truncated); assert.ok(text(r.hosts[0]).length <= 16384); assert.ok(text(r.hosts[0]).endsWith('é-end\n')); });
test('option layers and jump servers', (t) => {
  const c = fresh(t); const j = add(c, 'jump.example', { port: 2200, keyFile: '/k/my key' }); const h = add(c, 'in.example', { group: 'g', jumpId: j.id, options: { Compression: 'no', LocalForward: ['1 a:1', '2 b:2'] } });
  c.saveOptions('*', { compression: 'yes', Ciphers: 'x', SetEnv: ['A=1', 'B=2 3'] }); c.saveOptions('g', { Ciphers: 'y', MACs: 'm' });
  const s = A.build(c.db, h, { type: 'command', command: 'x', options: { MACs: 'n' } }, c.ctx()); const o = s.args.filter((_, i) => s.args[i - 1] === '-o');
  for (const e of ['Compression=no', 'Ciphers=y', 'MACs=n', 'LocalForward=1 a:1', 'LocalForward=2 b:2', 'SetEnv=A=1 "B=2 3"']) assert.ok(o.includes(e), e);
  const proxy = o.find((x) => x.startsWith('ProxyCommand=')).slice(13).replace('exec ', ''); const argv = execFileSync('sh', ['-c', `printf '%s\\n' ${proxy.replace(/%%/g, '%')}`], { encoding: 'utf8' }).split('\n');
  assert.ok(argv.includes('Port=2200') && argv.includes('IdentityFile="/k/my key"') && argv.includes('[%h]:%p') && argv.includes('jump.example')); assert.ok(!argv.some((x) => x.startsWith('LocalForward')));
  assert.throws(() => c.save('hosts', { ...j, jumpId: h.id }), /loop/); assert.throws(() => c.remove('hosts', j.id), /connects through/);
});
test('rejects addresses that could be read as options', (t) => { const c = fresh(t); for (const h of ['-oProxyCommand=x', 'a b', 'a;b', '']) assert.throws(() => add(c, h)); assert.throws(() => add(c, 'ok', { user: '-x' })); assert.throws(() => add(c, 'ok', { options: { Ciphers: 'a\nProxyCommand x' } })); });
test('transfers build correct scp and rsync commands', async (t) => {
  const c = fresh(t); const h = add(c, 'fe80::1'); const d = tmp();
  let r = await run(c, { type: 'upload', hostIds: [h.id], transfer: { local: '/a b\n/c', remote: '/srv/{{name}}', preserve: true, limit: 800 } }); let a = JSON.parse(text(r.hosts[0])); assert.deepEqual(a.slice(a.indexOf('--')), ['--', '/a b', '/c', '[fe80::1]:/srv/fe80::1']); assert.ok(a.includes('-p') && a.includes('800'));
  r = await run(c, { type: 'download', hostIds: [h.id], transfer: { local: d, remote: '/etc/hosts' } }); assert.ok(fs.existsSync(path.join(d, 'fe80_1')) || fs.readdirSync(d).length === 1);
  c.save('hosts', { ...h, keyFile: '/my key' });
  r = await run(c, { type: 'upload', hostIds: [h.id], transfer: { tool: 'rsync', local: '/a', remote: '/b', delete: true, exclude: '*.log' } }); a = JSON.parse(text(r.hosts[0])); assert.ok(a.includes('--delete') && a.includes('--exclude=*.log')); assert.match(a[a.indexOf('-e') + 1], /'IdentityFile="\/my key"'/);
});
test('imports every supported format', () => {
  assert.deepEqual(expandRange('w[08-10].[a,b]'), ['w08.a', 'w08.b', 'w09.a', 'w09.b', 'w10.a', 'w10.b']);
  let r = parse('auto', 'root@w[1-2].x:2222 group=web tags=a,b region=eu # note\n10.0.0.1\n'); assert.equal(r.format, 'list'); assert.deepEqual(r.hosts.map((h) => h.host), ['w1.x', 'w2.x', '10.0.0.1']); assert.equal(r.hosts[0].port, '2222'); assert.equal(r.hosts[0].vars.region, 'eu');
  r = parse('auto', 'Host web db "x y"\n HostName 1.2.3.4\nHost *\n User u\n'); assert.equal(r.format, 'ssh'); assert.equal(r.hosts.length, 3);
  r = parse('auto', 'name,host,tags,var.env\n"a, b",h1,x;y,prod\n'); assert.equal(r.format, 'csv'); assert.equal(r.hosts[0].name, 'a, b'); assert.equal(r.hosts[0].vars.env, 'prod');
  r = parse('auto', '[web]\nw[01:02] ansible_user=bob\n[prod:children]\nweb\n[prod:vars]\nregion=eu\nansible_port=23\n'); assert.equal(r.format, 'ansible'); assert.deepEqual(r.hosts.map((h) => [h.name, h.user, h.port, h.group, h.vars.region]), [['w01', 'bob', '23', 'web', 'eu'], ['w02', 'bob', '23', 'web', 'eu']]);
  r = parse('auto', '{"hosts":[{"name":"a","host":"a","options":{"ProxyCommand":"evil","Port":"1"}}]}'); assert.deepEqual(r.dropped, ['ProxyCommand']); assert.deepEqual(r.hosts[0].options, { Port: '1' });
});
test('export and import keeps jump servers', async (t) => { let out; const c = fresh(t, { ...enc, saveFile: (_, s) => { out = s; } }); const j = add(c, 'j'); add(c, 'b', { jumpId: j.id, vars: { x: '1,2' } }); for (const f of ['json', 'csv']) { c.exportHosts(f); const d = fresh(t); const r = d.importHosts(parse('auto', out).hosts); assert.equal(r.added, 2); assert.equal(d.db.hosts.find((h) => h.name === 'b').jumpId, d.db.hosts.find((h) => h.name === 'j').id); assert.equal(d.db.hosts.find((h) => h.name === 'b').vars.x, '1,2'); } });
test('saved servers and selections survive a restart', (t) => { const c = fresh(t); const h = add(c, 'a', { tags: ['t'] }); c.save('sets', { name: 'S', hostIds: [h.id] }); c.setSecret(h.id, 'password', 'pp'); const d = new Core(c.dir, enc); t.after(() => d.shutdown()); assert.equal(d.db.hosts[0].name, 'a'); assert.equal(d.getSecret(h.id, 'password'), 'pp'); assert.equal(d.resolveHosts({ setId: d.db.sets[0].id }).length, 1); });
test('schedules', async (t) => {
  const at = (e, f) => cron.next(e, new Date(f)).toString(); const d = (...x) => new Date(...x).toString();
  assert.equal(at('*/15 * * * *', new Date(2026, 0, 1, 10, 7)), d(2026, 0, 1, 10, 15)); assert.equal(at('30 2 * * mon', new Date(2026, 11, 16)), d(2026, 11, 21, 2, 30)); assert.equal(at('0 0 29 2 *', new Date(2026, 0, 1)), d(2028, 1, 29)); assert.throws(() => cron.parse('60 * * * *')); assert.throws(() => cron.parse('* * *'));
  const c = fresh(t); const h = add(c, 'a'); const j = c.save('jobs', { name: 'J', type: 'command', command: 'echo s', hostIds: [h.id] }); c.save('schedules', { name: 'E', cron: '* * * * *', enabled: true, jobId: j.id }); const done = new Promise((r) => c.on('event', (n, x) => n === 'run:done' && r(x))); c.tick(Date.now() + 60000); assert.equal((await done).counts.ok, 1); assert.throws(() => c.remove('jobs', j.id), /schedule/);
});
test('tunnels', async (t) => { const c = fresh(t); const h = add(c, 'a'); const b = add(c, 'busy'); const mk = (x) => c.save('tunnels', { name: 'T', kind: 'local', port: 8080, targetHost: 'db', targetPort: 5432, ...x }); const until = (id, s) => new Promise((r) => c.on('event', (n, d) => n === 'tunnel' && d.id === id && d.state === s && r(d))); const x = mk({ hostId: h.id }); let w = until(x.id, 'up'); c.startTunnel(x.id); await w; c.stopTunnel(x.id); const y = mk({ hostId: b.id }); w = until(y.id, 'failed'); c.startTunnel(y.id); assert.match((await w).message, /in use/); assert.throws(() => mk({ hostId: h.id, port: 70000 })); });
test('public key install is repeatable and reversible', async (t) => { const c = fresh(t); const h = add(c, 'a'); process.env.FAKE_HOME = tmp(); const f = path.join(process.env.FAKE_HOME, '.ssh/authorized_keys'); fs.mkdirSync(path.dirname(f)); fs.writeFileSync(f, 'ssh-rsa AAAA old'); const k = "ssh-ed25519 BBBB me's"; for (let i = 0; i < 2; i++) await run(c, { hostIds: [h.id], command: c.keyJob(k) }); assert.equal(fs.readFileSync(f, 'utf8'), `ssh-rsa AAAA old\n${k}\n`); await run(c, { hostIds: [h.id], command: c.keyJob(k, 'remove') }); assert.equal(fs.readFileSync(f, 'utf8'), 'ssh-rsa AAAA old\n'); });
test('warnings', (t) => { const c = fresh(t); const h = add(c, 'a'); const p = c.preview({ type: 'command', hostIds: [h.id], command: 'rm -rf /x/{{nope}}' }); assert.equal(p.risks.length, 1); assert.deepEqual(p.unknown, ['nope']); });
test('option catalogue matches the OpenSSH manual', () => { assert.equal(new Set(CATALOG.map((o) => o.name)).size, CATALOG.length); const man = 'AddKeysToAgent AddressFamily BatchMode BindAddress BindInterface CanonicalDomains CanonicalizeFallbackLocal CanonicalizeHostname CanonicalizeMaxDots CanonicalizePermittedCNAMEs CASignatureAlgorithms CertificateFile ChannelTimeout CheckHostIP Ciphers ClearAllForwardings Compression ConnectionAttempts ConnectTimeout ControlMaster ControlPath ControlPersist DynamicForward EnableEscapeCommandline EnableSSHKeysign EscapeChar ExitOnForwardFailure FingerprintHash ForkAfterAuthentication ForwardAgent ForwardX11 ForwardX11Timeout ForwardX11Trusted GatewayPorts GlobalKnownHostsFile GSSAPIAuthentication GSSAPIDelegateCredentials HashKnownHosts HostbasedAcceptedAlgorithms HostbasedAuthentication HostKeyAlgorithms HostKeyAlias Hostname IdentitiesOnly IdentityAgent IdentityFile IgnoreUnknown IPQoS KbdInteractiveAuthentication KbdInteractiveDevices KexAlgorithms KnownHostsCommand LocalCommand LocalForward LogLevel LogVerbose MACs NoHostAuthenticationForLocalhost NumberOfPasswordPrompts ObscureKeystrokeTiming PasswordAuthentication PermitLocalCommand PermitRemoteOpen PKCS11Provider Port PreferredAuthentications ProxyCommand ProxyJump ProxyUseFdpass PubkeyAcceptedAlgorithms PubkeyAuthentication RefuseConnection RekeyLimit RemoteCommand RemoteForward RequestTTY RequiredRSASize RevokedHostKeys SecurityKeyProvider SendEnv ServerAliveCountMax ServerAliveInterval SessionType SetEnv StdinNull StreamLocalBindMask StreamLocalBindUnlink StrictHostKeyChecking SyslogFacility TCPKeepAlive Tag Tunnel TunnelDevice UpdateHostKeys User UserKnownHostsFile VerifyHostKeyDNS VersionAddendum VisualHostKey WarnWeakCrypto XAuthLocation'.split(' '); assert.deepEqual(CATALOG.map((o) => o.name).sort(), man.sort()); });
