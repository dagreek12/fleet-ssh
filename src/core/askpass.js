'use strict';
// Helper that ssh calls for passwords. It answers only when the prompt names a
// server we hold a password for, so a jump host never receives another host's password.
const fs = require('fs');
const path = require('path');
const SH = `#!/bin/sh
prompt=$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')
case "$prompt" in *"(yes/no"*|*"continue connecting"*) exit 1;; esac
case "$prompt" in
*passphrase*)
  i=0
  while [ "$i" -lt "\${FLEET_M:-0}" ]; do
    eval "k=\\$FLEET_K$i; w=\\$FLEET_W$i"
    if [ -z "$k" ]; then printf '%s\\n' "$w"; exit 0; fi
    case "$1" in *"$k"*) printf '%s\\n' "$w"; exit 0;; esac
    i=$((i+1))
  done
  exit 1;;
esac
i=0
while [ "$i" -lt "\${FLEET_N:-0}" ]; do
  eval "h=\\$FLEET_H$i; p=\\$FLEET_P$i"
  case "$prompt" in *"@$h's "*|*"@$h) "*) printf '%s\\n' "$p"; exit 0;; esac
  i=$((i+1))
done
exit 1
`;
const PS = `$raw = $args -join ' '
$t = $raw.ToLowerInvariant()
if ($t.Contains('(yes/no') -or $t.Contains('continue connecting')) { exit 1 }
if ($t.Contains('passphrase')) {
  for ($i = 0; $i -lt [int]$env:FLEET_M; $i++) {
    $k = [Environment]::GetEnvironmentVariable("FLEET_K$i"); $w = [Environment]::GetEnvironmentVariable("FLEET_W$i")
    if (-not $k -or $raw.Contains($k)) { [Console]::Out.WriteLine($w); exit 0 }
  }
  exit 1
}
for ($i = 0; $i -lt [int]$env:FLEET_N; $i++) {
  $h = [Environment]::GetEnvironmentVariable("FLEET_H$i")
  if ($t.Contains("@$h's ") -or $t.Contains("@$h) ")) { [Console]::Out.WriteLine([Environment]::GetEnvironmentVariable("FLEET_P$i")); exit 0 }
}
exit 1
`;
module.exports = function install(dir) {
  fs.mkdirSync(dir, { recursive: true });
  if (process.platform === 'win32') {
    fs.writeFileSync(path.join(dir, 'askpass.ps1'), PS);
    const f = path.join(dir, 'askpass.cmd');
    fs.writeFileSync(f, '@powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0askpass.ps1" %*\r\n');
    return f;
  }
  const f = path.join(dir, 'askpass.sh');
  fs.writeFileSync(f, SH, { mode: 0o700 });
  fs.chmodSync(f, 0o700);
  return f;
};
