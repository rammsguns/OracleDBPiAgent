import { spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, openSync, closeSync, type Stats } from "node:fs";
import { join, resolve } from "node:path";
import { SafeConfigError } from "./safeErrors.js";

// Paths are passed as data, never interpolated into PowerShell source.
const aclScript = String.raw`
$ProgressPreference = 'SilentlyContinue'
$ErrorActionPreference = 'Stop'
try {
	$path = $env:PIAGENT_ACL_PATH
	$item = Get-Item -LiteralPath $path -Force
	$cursor = $item
	while ($null -ne $cursor) {
		if (($cursor.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'reparse' }
		$parent = [IO.Directory]::GetParent($cursor.FullName)
		$cursor = if ($null -ne $parent) { Get-Item -LiteralPath $parent.FullName -Force } else { $null }
	}
	$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
	if ($env:PIAGENT_ACL_PROTECT -eq '1') {
		$acl = if ($item.PSIsContainer) { New-Object Security.AccessControl.DirectorySecurity } else { New-Object Security.AccessControl.FileSecurity }
		$acl.SetOwner($sid)
		$acl.SetAccessRuleProtection($true, $false)
		foreach ($id in @($sid.Value, 'S-1-5-18', 'S-1-5-32-544')) {
			$identity = New-Object Security.Principal.SecurityIdentifier($id)
			$inherit = if ($item.PSIsContainer) { [Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit' } else { [Security.AccessControl.InheritanceFlags]::None }
			$rule = New-Object Security.AccessControl.FileSystemAccessRule($identity, 'FullControl', $inherit, 'None', 'Allow')
			$acl.AddAccessRule($rule)
		}
		$item.SetAccessControl($acl)
	}
	$acl = $item.GetAccessControl()
	if ($acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $sid.Value) { throw 'owner' }
	$rules = $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])
	if ($rules.Count -eq 0) { throw 'empty' }
	$allowed = @($sid.Value, 'S-1-5-18', 'S-1-5-32-544')
	foreach ($rule in $rules) {
		if ($rule.AccessControlType -eq 'Allow' -and $allowed -notcontains $rule.IdentityReference.Value) { throw 'exposed' }
	}
	exit 0
} catch { exit 1 }
`;

function windowsAcl(path: string, protect: boolean): void {
	const result = spawnSync(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
		["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(aclScript, "utf16le").toString("base64")], {
			env: { ...process.env, PIAGENT_ACL_PATH: resolve(path), PIAGENT_ACL_PROTECT: protect ? "1" : "0" },
			windowsHide: true, stdio: "ignore", timeout: 15000,
		});
	if (result.error || result.status !== 0) throw new SafeConfigError("Windows private paths require your ownership and an ACL allowing only your account, SYSTEM and Administrators; symlinks and junctions are refused. See docs/windows.md.");
}

/** Check existing paths without modifying their ACLs. */
export function assertWindowsPrivatePath(path: string, opened?: Pick<Stats, "dev" | "ino">): void {
	if (process.platform !== "win32") return;
	windowsAcl(path, false);
	const stat = lstatSync(path);
	if (stat.isSymbolicLink() || (opened && (stat.dev !== opened.dev || stat.ino !== opened.ino))) throw new SafeConfigError("Cannot open private environment file");
}

/** Only use for paths just created by this process, before writing content. */
export function protectNewWindowsPath(path: string): void {
	if (process.platform === "win32") windowsAcl(path, true);
}

export function ensureWindowsPrivateDirectory(path: string): void {
	if (process.platform !== "win32") return;
	let exists = true;
	try { const stat = lstatSync(path); if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Private output must be a real directory"); }
	catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; exists = false; }
	if (!exists) { mkdirSync(path, { recursive: true }); protectNewWindowsPath(path); }
	else assertWindowsPrivatePath(path);
}

/** Call only after securing the parent directory. Never changes existing files. */
export function ensureWindowsPrivateFile(path: string): void {
	if (process.platform !== "win32") return;
	try { const fd = openSync(path, "wx", 0o600); closeSync(fd); }
	catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; assertWindowsPrivatePath(path); return; }
	protectNewWindowsPath(path);
}
