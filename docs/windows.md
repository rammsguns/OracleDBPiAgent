# Native Windows

The `codex/windows-compatible` variant runs directly on Windows with Node 24 and
npm. WSL, Oracle Instant Client and extra npm dependencies are not required; the
Oracle driver uses Thin mode. Oracle 19c and the local Strata endpoint rules are
unchanged.

## Install

From PowerShell, in the clone:

```powershell
npm.cmd ci
npm.cmd install --global .
piagent.cmd --version
piagent.cmd init
```

Use `npm.cmd` and `piagent.cmd` when your PowerShell execution policy blocks `.ps1`
launchers. If necessary, add `$env:APPDATA\npm` to your user PATH and open a fresh
terminal. Keep the clone: the global install links to it. Rebuild with
`npm.cmd run build` after updating the checkout.

Edit `%USERPROFILE%\.piagent\.env` with an editor. Use absolute paths with forward
slashes, for example `C:/Users/yourname/private/db-secrets`, for
`PIAGENT_SECRET_DIR` and `PIAGENT_LLM_API_KEY_FILE`. These settings name files and
directories; do not put passwords or API keys in `.env`. Existing environment
variables take precedence. `PIAGENT_HOME` and `PIAGENT_ENV_FILE` work as on Linux.
A private `targets.json` belongs in that home unless `PIAGENT_TARGETS_FILE` is set;
use doubled backslashes or forward slashes in JSON paths. Wallet directories can
use native absolute drive paths.

After configuring the paths, `piagent.cmd targets` lists targets without contacting
Oracle or Strata. Provision the approved read-only Oracle 19c accounts and grants
separately using the existing owner guide. Confirm Strata is loaded before using
ask/chat; installation never starts, restarts or configures it.

## Private paths and ACLs

Windows does not implement POSIX `0700`/`0600` permission bits. This variant uses
Windows PowerShell 5.1 and .NET access-control APIs to validate NTFS ACLs. The
current account must own private paths; allow entries may name only that account,
SYSTEM, or the local Administrators group. Symlinks, junctions and other reparse
points, including those in ancestor paths, are refused. ACL inspection failures
fail closed. Keep private paths on a local NTFS volume.

New private homes, imported wallets and output directories receive restricted
ACLs. Existing directories/files are checked without silently changing their
permissions. Explicit output directories must also meet this policy. Credential
files must meet it before use. Existing Linux mode and ownership checks remain.

To prepare an existing path you own, review the path, then run this in **Windows
PowerShell 5.1** (`powershell.exe`). This deliberately replaces its ACL; do not
use it on a shared directory, on your whole user profile, or recursively. Run it
for each existing private directory/file that needs repair, including the
credential files themselves. No file contents are read or printed.

```powershell
$piagentPath = Join-Path $env:USERPROFILE '.piagent' # Set the exact private path.
$piagentItem = Get-Item -LiteralPath $piagentPath -Force
if ($piagentItem.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Use a real path' }
$piagentSid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$piagentAcl = if ($piagentItem.PSIsContainer) {
    New-Object Security.AccessControl.DirectorySecurity
} else { New-Object Security.AccessControl.FileSecurity }
$piagentAcl.SetOwner($piagentSid)
$piagentAcl.SetAccessRuleProtection($true, $false)
$piagentInheritance = if ($piagentItem.PSIsContainer) { 'ContainerInherit, ObjectInherit' } else { 'None' }
foreach ($piagentId in @($piagentSid.Value, 'S-1-5-18', 'S-1-5-32-544')) {
    $piagentIdentity = New-Object Security.Principal.SecurityIdentifier($piagentId)
    $piagentRule = New-Object Security.AccessControl.FileSystemAccessRule($piagentIdentity, 'FullControl', $piagentInheritance, 'None', 'Allow')
    $piagentAcl.AddAccessRule($piagentRule)
}
$piagentItem.SetAccessControl($piagentAcl)
```

A Windows administrator token may assign the Administrators group as the default
owner of manually created files. Set the owner to your account using the reviewed
procedure above. `piagent init` sets ownership on files it creates.

## Reports and Task Scheduler

`piagent.cmd report schedule --target TARGET --every 1h` prints PowerShell setup
and Task Scheduler registration commands on Windows. It does not register a task.
The generated task runs as the current user while logged on, with limited
privileges. Intervals remain `15m`, `1h`, `6h`, and `1d`. Choose one writer per
output directory. Initialize and edit the private `.env`, then review and run the
printed setup. Saved reports and alert logs remain private.

`report schedule run` keeps the Windows system/profile/temp variables required by
Node and the ACL checker while isolating report settings to the selected home's
`.env`. Exit 3 from a report diff records an alert and is treated as success.
Linux still generates systemd/cron instructions.

See [local validation results and remaining test limitations](windows-validation.md).

## Verification

```powershell
npm.cmd run typecheck
npm.cmd exec -- vitest run tests/unit/windows-compatibility.test.ts --no-file-parallelism
npm.cmd test
npm.cmd run test:integration
npm.cmd run build
```

The native compatibility tests exercise real ACLs, exposed-file refusal, junction
refusal, opened-file identity checks, initialization, private targets, wallets,
audit/check/report output, and scheduled report setup. They need a normal user
process allowed to set ACLs on its own temporary files; an agent sandbox may
require running them outside the sandbox. They create no real database or LLM
connections and register no scheduled tasks.

Some older unit tests assert POSIX mode bits, invoke `/bin/sh`, or assume Unix
signals and symlink privileges. Those assumptions are not valid on Windows;
consult the native compatibility tests for the Windows permission behavior.
Integration verification requires configured databases and loaded Strata.

References: [Node filesystem permission limitations](https://nodejs.org/api/fs.html#fschmodpath-mode-callback),
[Microsoft ACL documentation](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.security/get-acl).
