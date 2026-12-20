'use strict';
// Read-only health check. Skips loop and CD devices: snap packages always look 100% full.
// Plain sh, for Linux, macOS and the BSDs.
const SCRIPT = `
os=$(. /etc/os-release 2>/dev/null && printf '%s' "$PRETTY_NAME")
[ -n "$os" ] || os=$(sw_vers 2>/dev/null | awk -F: '{gsub(/^[ \\t]+/,"",$2); printf "%s ", $2}')
[ -n "$os" ] || os=$(uname -sr)
echo "os=$os"; echo "kernel=$(uname -r)"; echo "cpus=$(getconf _NPROCESSORS_ONLN 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null)"
if [ -r /proc/uptime ]; then echo "uptime=$(cut -d. -f1 /proc/uptime)"; echo "load=$(cut -d' ' -f1-3 /proc/loadavg)"
else b=$(sysctl -n kern.boottime 2>/dev/null | sed 's/.*[^u]sec = \\([0-9]*\\).*/\\1/'); [ -n "$b" ] && echo "uptime=$(( $(date +%s) - b ))"; echo "load=$(sysctl -n vm.loadavg 2>/dev/null | tr -d '{}')"; fi
if [ -r /proc/meminfo ]; then awk '/^MemTotal:/{t=$2} /^MemAvailable:/{a=$2} /^MemFree:/{f=$2} END{print "memtotal=" t; print "memused=" t-(a?a:f)}' /proc/meminfo
else m=$(sysctl -n hw.memsize 2>/dev/null || sysctl -n hw.physmem 2>/dev/null); [ -n "$m" ] && echo "memtotal=$((m/1024))"; fi
df -Pk 2>/dev/null | awk 'NR>1 && $1 !~ /^\\/dev\\/(loop|sr)/ && ($1 ~ /^\\/dev\\// || $6=="/") {p=$5; sub(/%/,"",p); m=$6; for(i=7;i<=NF;i++) m=m " " $i; print "disk=" p " " m}'
[ -f /var/run/reboot-required ] && echo "reboot=1"
command -v systemctl >/dev/null 2>&1 && echo "failed=$(systemctl --failed --no-legend --plain 2>/dev/null | awk '{printf "%s ", $1}')"
exit 0`;
function parse(text) {
  const out = { disks: [], load: [] }; const n = (v) => (v !== '' && Number.isFinite(+v) ? +v : undefined);
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf('='); if (i < 1) continue; const k = line.slice(0, i); const v = line.slice(i + 1).trim().slice(0, 500);
    if (k === 'disk') { const m = /^(\d+) (.+)$/.exec(v); if (m) out.disks.push({ used: +m[1], mount: m[2] }); }
    else if (k === 'load') out.load = v.split(/\s+/).map(Number).filter(Number.isFinite).slice(0, 3);
    else if (k === 'failed') out.failed = v.split(/\s+/).filter(Boolean); else if (k === 'reboot') out.reboot = true;
    else if (k === 'os' || k === 'kernel') out[k] = v; else if (['cpus', 'uptime'].includes(k)) out[k] = n(v); else if (k === 'memtotal') out.memTotal = n(v); else if (k === 'memused') out.memUsed = n(v);
  }
  out.disks.sort((a, b) => b.used - a.used);
  return out;
}
module.exports = { SCRIPT, parse };
