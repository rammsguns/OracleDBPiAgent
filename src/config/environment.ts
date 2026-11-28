import { assertWindowsPrivatePath, protectNewWindowsPath } from "./windowsPrivacy.js";
import { SafeConfigError } from "./safeErrors.js";
import { constants, closeSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { agentHome, PACKAGE_ROOT } from "./paths.js";

export function ensureAgentHome(env: NodeJS.ProcessEnv = process.env): string {
	const home = agentHome(env);
	try {
		let stat;
		try { stat = lstatSync(home); }
		catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
			mkdirSync(home, { recursive: true, mode: 0o700 });
			protectNewWindowsPath(home);
			stat = lstatSync(home);
		}
		if (!stat.isDirectory() || stat.isSymbolicLink()) throw new SafeConfigError("PIAGENT_HOME must be a real directory, not a symlink");
		if (typeof process.getuid === "function" && stat.uid !== process.getuid()) throw new SafeConfigError("PIAGENT_HOME must be owned by the current user");
		if (process.platform === "win32") assertWindowsPrivatePath(home);
		else if ((stat.mode & 0o077) !== 0) throw new SafeConfigError("PIAGENT_HOME must be private (mode 0700)");
	} catch (error) {
		if (error instanceof SafeConfigError) throw error;
		throw new SafeConfigError("Cannot create or inspect PIAGENT_HOME private directory");
	}
	return home;
}
export function loadEnvironment(env: NodeJS.ProcessEnv = process.env): void {
	const isExplicit = env.PIAGENT_ENV_FILE !== undefined;
	const file = env.PIAGENT_ENV_FILE ?? join(agentHome(env), ".env");
	let fd: number;
	try { fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); }
	catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT" && !isExplicit) return;
		throw new SafeConfigError("Cannot open private environment file");
	}
	try {
		const stat = fstatSync(fd);
		if (!stat.isFile() || (process.platform !== "win32" && (stat.mode & 0o077) !== 0)) throw new SafeConfigError("Environment file must be a private regular file (0600)");
		assertWindowsPrivatePath(file, stat);
		let parsed: ReturnType<typeof parseEnv>;
		try { parsed = parseEnv(readFileSync(fd, "utf8")); }
		catch { throw new SafeConfigError("Cannot parse environment file"); }
		for (const [key, value] of Object.entries(parsed)) if (env[key] === undefined) env[key] = value;
	} finally { closeSync(fd); }
}
export function initializeHome(env: NodeJS.ProcessEnv = process.env): boolean {
	const home = ensureAgentHome(env);
	try {
		writeFileSync(join(home, 'targets.example.json'), '// Copy to targets.json after owner approval. Passwords belong only in PIAGENT_SECRET_DIR.\n' + readFileSync(join(PACKAGE_ROOT, 'config/targets.example.json'), 'utf8'), { flag: 'wx', mode: 0o600 });
		protectNewWindowsPath(join(home, 'targets.example.json'));
	} catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw new SafeConfigError('Cannot initialize private environment file'); }
	const template = readFileSync(join(PACKAGE_ROOT, ".env.example"), "utf8")
		.replace(/^PIAGENT_LLM_API_KEY_FILE=.*$/m, "PIAGENT_LLM_API_KEY_FILE=/absolute/path/to/strata-api-key")
		.replace(/^PIAGENT_SECRET_DIR=.*$/m, "PIAGENT_SECRET_DIR=/absolute/path/to/db-secrets")
		.replace(/^PIAGENT_TARGETS_FILE=.*$/m, "# PIAGENT_TARGETS_FILE=/absolute/path/to/targets.json")
		.replace(/^PIAGENT_AUDIT_FILE=.*$/m, "# PIAGENT_AUDIT_FILE=/absolute/path/to/audit.jsonl")
		.replace(/^# Copy to.*$/m, "# Private piagent settings. Edit paths below; never put credentials here.");
	try { writeFileSync(join(home, ".env"), template, { flag: "wx", mode: 0o600 }); protectNewWindowsPath(join(home, ".env")); return true; }
	catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") return false; throw new SafeConfigError("Cannot initialize private environment file"); }
}

export { SafeConfigError } from "./safeErrors.js";

/** Detect init's path placeholder without opening a key file or contacting Strata. */
export function assertConfiguredLlmKeyFile(file: string): void {
	if (file.replaceAll('\\', '/').replace(/^[A-Za-z]:/, '') === '/absolute/path/to/strata-api-key') {
		throw new SafeConfigError();
	}
}

/** Reject init's secret-directory placeholder before any database setup. */
export function assertConfiguredSecretDir(directory: string): void {
	if (directory.replaceAll('\\', '/').replace(/^[A-Za-z]:/, '') === '/absolute/path/to/db-secrets') {
		throw new SafeConfigError("PIAGENT_SECRET_DIR still holds the init placeholder /absolute/path/to/db-secrets. Edit your private .env or export PIAGENT_SECRET_DIR to your private database password directory.");
	}
}
