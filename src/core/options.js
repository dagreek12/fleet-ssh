'use strict';
// Every client keyword in the OpenSSH ssh_config manual, except Host, Match and
// Include (file structure, not settings). Format: name | description | fixed values.
// `*` after a name: can be given several times. `!` : its value runs or loads code locally.
const yn = 'yes,no';
const RAW = {
  Connection: `
Hostname|Real address to connect to, if different from the server's address
Port|Port on the server
User|Login name
AddressFamily|IP version to use|any,inet,inet6
BindAddress|Local address to connect from
BindInterface|Local network interface to connect from
ConnectTimeout|Seconds to wait for a connection
ConnectionAttempts|Connection tries, one per second, before giving up
ServerAliveInterval|Seconds of silence before checking the server is still there
ServerAliveCountMax|Unanswered checks before disconnecting
TCPKeepAlive|Send TCP keepalives|${yn}
Compression|Compress traffic|${yn}
IPQoS|Traffic class for network equipment
RekeyLimit|Data or time before session keys are renegotiated
ChannelTimeout|Close idle channels after this long
CanonicalizeHostname|Expand short host names using CanonicalDomains|${yn},always
CanonicalDomains|Domains to search when expanding names
CanonicalizeFallbackLocal|Fall back to the system resolver if expansion fails|${yn}
CanonicalizeMaxDots|Dots allowed in a name before expansion is skipped
CanonicalizePermittedCNAMEs|CNAME rules to follow when expanding names
Tag|Tag that Match tagged rules in your config file can test
RefuseConnection|Refuse to connect and show this message
VersionAddendum|Text added to the client version banner`,
  'Jump hosts and proxies': `
ProxyJump|Comma-separated jump hosts (user@host:port)
ProxyCommand!|Local command used to reach the server
ProxyUseFdpass|ProxyCommand passes back a connected socket|${yn}`,
  Authentication: `
PreferredAuthentications|Order of methods, such as publickey,password
PubkeyAuthentication|Use key authentication|${yn},unbound,host-bound
PasswordAuthentication|Use password authentication|${yn}
KbdInteractiveAuthentication|Use keyboard-interactive authentication|${yn}
KbdInteractiveDevices|Keyboard-interactive methods to try
NumberOfPasswordPrompts|Password attempts before giving up
BatchMode|Never ask for input (set automatically when no secret is saved)|${yn}
IdentityFile*|Private key file
IdentitiesOnly|Offer only the listed keys, not everything in the agent|${yn}
IdentityAgent|Agent socket, or none
CertificateFile*|User certificate file
AddKeysToAgent|Add used keys to the agent|${yn},ask,confirm
PubkeyAcceptedAlgorithms|Signature algorithms allowed for keys
RequiredRSASize|Smallest RSA key accepted, in bits
PKCS11Provider!|PKCS#11 library for smart cards
SecurityKeyProvider!|Library for FIDO security keys
GSSAPIAuthentication|Use Kerberos/GSSAPI|${yn}
GSSAPIDelegateCredentials|Forward Kerberos credentials|${yn}
HostbasedAuthentication|Use host-based authentication|${yn}
HostbasedAcceptedAlgorithms|Signature algorithms for host-based authentication
EnableSSHKeysign|Allow the ssh-keysign helper|${yn}`,
  'Host keys': `
StrictHostKeyChecking|What to do about unknown or changed host keys|yes,accept-new,no,off,ask
UserKnownHostsFile|Your known hosts file
GlobalKnownHostsFile|System known hosts file
KnownHostsCommand!|Local command that supplies host keys
HashKnownHosts|Hash names in the known hosts file|${yn}
HostKeyAlias|Name to use when looking up the host key
CheckHostIP|Also check the host's IP address|${yn}
UpdateHostKeys|Learn extra host keys after login|${yn},ask
VerifyHostKeyDNS|Check SSHFP records in DNS|${yn},ask
RevokedHostKeys|File of host keys to refuse
NoHostAuthenticationForLocalhost|Skip host key checks for localhost|${yn}
FingerprintHash|Hash used to show fingerprints|sha256,md5
VisualHostKey|Show an ASCII picture of the host key|${yn}`,
  Algorithms: `
Ciphers|Allowed ciphers, in order. Prefix + adds, - removes, ^ moves first
MACs|Allowed message authentication codes
KexAlgorithms|Allowed key exchange methods
HostKeyAlgorithms|Allowed host key algorithms
CASignatureAlgorithms|Algorithms allowed for certificate authorities
WarnWeakCrypto|Warn about weak key exchange|${yn},no-pq-kex`,
  'Forwarding and tunnels': `
LocalForward*|Local port to remote address, such as 8080 db:5432
RemoteForward*|Remote port to local address, such as 9000 localhost:3000
DynamicForward*|Local SOCKS proxy port
ExitOnForwardFailure|Disconnect if a forward can't be set up|${yn}
GatewayPorts|Let other machines use local forwards|${yn}
PermitRemoteOpen|Destinations allowed through a remote SOCKS forward
ClearAllForwardings|Ignore all configured forwards|${yn}
ForwardAgent|Forward your SSH agent (only to servers you trust)|${yn}
ForwardX11|Forward X11|${yn}
ForwardX11Trusted|Give remote X11 programs full access|${yn}
ForwardX11Timeout|How long untrusted X11 forwarding lasts
XAuthLocation!|Path of the xauth program
StreamLocalBindMask|Permission mask for forwarded Unix sockets
StreamLocalBindUnlink|Replace an existing socket file|${yn}
Tunnel|Forward a tun device|${yn},point-to-point,ethernet
TunnelDevice|tun devices to open, local:remote`,
  'Connection sharing': `
ControlMaster|Share one connection between sessions|${yn},ask,auto,autoask
ControlPath|Socket used for sharing, such as ~/.ssh/cm-%C
ControlPersist|How long to keep the shared connection open`,
  Session: `
RequestTTY|Allocate a terminal (the run's terminal setting takes priority)|no,yes,force,auto
SendEnv*|Local environment variables to send
SetEnv*|Variables to set on the server, NAME=value
RemoteCommand|Command run after login (conflicts with batch commands)
SessionType|Kind of session (default is needed for batch commands)|default,none,subsystem
StdinNull|Read no input|${yn}
ForkAfterAuthentication|Go to the background after login (breaks output capture)|${yn}
EscapeChar|Escape character, or none
EnableEscapeCommandline|Allow the ~C command line|${yn}
ObscureKeystrokeTiming|Hide keystroke timing in interactive sessions|${yn}
PermitLocalCommand!|Allow LocalCommand to run|${yn}
LocalCommand!|Command run on this computer after connecting`,
  Logging: `
LogLevel|Detail of ssh messages|QUIET,FATAL,ERROR,INFO,VERBOSE,DEBUG,DEBUG1,DEBUG2,DEBUG3
LogVerbose|Force detailed logging for chosen source files
SyslogFacility|Facility used for syslog|USER,DAEMON,AUTH,LOCAL0,LOCAL1,LOCAL2,LOCAL3,LOCAL4,LOCAL5,LOCAL6,LOCAL7
IgnoreUnknown|Unknown options to ignore`,
};
const CATALOG = [];
for (const [category, text] of Object.entries(RAW)) {
  for (const line of text.trim().split('\n')) {
    const [n, desc, values] = line.split('|');
    const m = /^(\w+)([*!]?)$/.exec(n);
    CATALOG.push({ name: m[1], category, desc, values: values ? values.split(',') : null, multi: m[2] === '*', local: m[2] === '!' });
  }
}
const BY_NAME = new Map(CATALOG.map((o) => [o.name.toLowerCase(), o]));
const canonical = (name) => BY_NAME.get(String(name).toLowerCase())?.name || String(name);

function clean(input, { allowLocal = true, dropped } = {}) {
  const out = {};
  for (const [key, raw] of Object.entries(input || {})) {
    if (!/^[A-Za-z][A-Za-z0-9]*$/.test(key)) throw new Error(`"${key}" is not a valid SSH option name`);
    const name = canonical(key);
    if (!allowLocal && BY_NAME.get(name.toLowerCase())?.local) { dropped?.push(name); continue; }
    const list = (Array.isArray(raw) ? raw : [raw]).map((v) => String(v ?? '').trim()).filter(Boolean);
    if (list.some((v) => /[\r\n\0]/.test(v))) throw new Error(`${name} can't contain line breaks`);
    if (list.length) out[name] = BY_NAME.get(name.toLowerCase())?.multi ? list : list[0];
  }
  return out;
}
module.exports = { CATALOG, BY_NAME, canonical, clean };
