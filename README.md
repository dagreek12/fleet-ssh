# Fleet SSH

A desktop app for running commands, scripts and file transfers on many servers at once.

It drives the OpenSSH client already on your computer, so your `~/.ssh/config`, agent, security keys and known hosts all keep working, and every client option is available. There are no runtime npm dependencies.

## Start

You need Node.js 22 or later and OpenSSH 8.4 or later (`ssh -V`). rsync is optional.

```
npm install
npm start
```

If Electron says its files are missing, run `npx install-electron` once. Build installers with `npm run dist`, on the system you are building for. Run the tests with `npm test` (macOS or Linux).

## What it does

- **Servers**: saved with groups, tags, notes, jump servers, key files, encrypted passwords and per-server values. Add ranges such as `web[01-20].example.com`, or import an SSH config, CSV, Ansible INI inventory or JSON. Save selections for reuse.
- **Run**: commands or scripts in Bash, sh, Zsh, Python, Perl, Node, Ruby, PHP, PowerShell or raw. sudo, variables, working folder, input, terminal allocation.
- **Rollout**: parallel limit, batches, pauses, staggered starts, trial servers, order, failure limit, time limit, retries, pause, cancel.
- **Results**: live output, filter and search, group matching output, show differences from the most common output, rerun failures, export to text, CSV, JSON or one file per server, history.
- **Upload files**: drop in files and folders, send them to every selected server. Compares first and sends only what differs, shows progress, checks each file before it replaces anything, and can keep dated copies, set permissions and owner, fill in placeholders, run a command afterwards and undo everything if that fails. "Compare only" changes nothing.
- **Other transfers**: download with scp or rsync, or upload with them for Windows servers and network devices.
- **Live session**: type into a shell on every server at once.
- **Status**: uptime, load, memory, disks, failed services and pending restarts for every server, with automatic rechecks while the page is open.
- **Runbooks**: several saved jobs in order. On failure, stop, leave out the failed servers, or carry on.
- **Backup**: one encrypted file with servers, passwords, jobs and settings.
- **Also**: ready-made commands, saved jobs, schedules, tunnels with reconnect, key creation and installation, agent, host key checks.
- **SSH options**: all 101 client settings, for all servers, a group, one server or one run. Newer ones can be added by name.

## Placeholders

`{{name}}`, `{{host}}`, `{{user}}`, `{{port}}`, `{{group}}`, `{{index}}`, `{{date}}`, `{{time}}`, and any value saved on a server or group. `{{name|q}}` adds shell quotes. Unknown placeholders are sent as written, so Docker and Go templates still work.

## Security

- Passwords are encrypted through Electron's `safeStorage`. Where Linux has no keyring, they are kept only until you quit. They are never placed in command lines, exports or history.
- Passwords that aren't saved are asked for when a run starts, used once and forgotten.
- A password is given only to the server it is saved for, not to jump hosts in between.
- While ssh runs, its password is in that process's environment, which other programs running as you could read. Keys are the safer choice.
- Unknown host keys are accepted on first connection and changed keys are refused (`accept-new`). Set `StrictHostKeyChecking` to `yes` in SSH options to require keys you have checked first.
- Commands and their output are saved unencrypted in history. Don't put secrets in commands, or turn off saved output in Settings.

## Limits

- Checked upload needs `sh`, `tar` and one of `sha256sum`, `shasum` or `openssl` on the server. Without a checksum tool files are still uploaded, but not checked. It needs free space for the new files next to the destination while it works.
- Links inside uploaded folders are sent as the files they point to; links to folders are skipped.
- Schedules run only while the app is open or in the tray.
- Cancelling closes the connection. A remote command may carry on unless "Allocate a terminal" is on.
- Full-screen programs need the Terminal button on the Servers page. Saved passwords aren't passed to it.
- sudo with a password needs sudo's usual credential caching (`timestamp_timeout` above 0).

## Layout

`src/core` is the engine (no Electron), `src/ui` the window, `src/main.js` the Electron shell. The tests use a stand-in for `ssh` in `test/fakebin`.
