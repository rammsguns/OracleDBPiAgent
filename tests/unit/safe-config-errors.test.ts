import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { protectNewWindowsPath } from '../../src/config/windowsPrivacy.js';
import { expect, it, vi } from "vitest";
import { SAFE_CONFIG_MESSAGES, SafeConfigError } from "../../src/config/safeErrors.js";
import { handleCliError } from "../../src/cli/index.js";

const expected = [
	"Set PIAGENT_LLM_API_KEY_FILE to your private Strata API-key file; the init placeholder is still configured. Edit your private .env or export PIAGENT_LLM_API_KEY_FILE.",
	"PIAGENT_SECRET_DIR still holds the init placeholder /absolute/path/to/db-secrets. Edit your private .env or export PIAGENT_SECRET_DIR to your private database password directory.",
	"LLM URL must be an HTTP loopback URL without credentials, query or fragment",
	"Only Strata on port 8080 at /v1 is supported",
	"Expected all approved 19c targets",
	"Invalid or unapproved target configuration",
	"Unknown default target",
	"Invalid thinking level",
	"Tool result budget must be at least 128 bytes",
	"Output token limit must be smaller than context window",
	"Tunable file must be a regular file of at most 8192 bytes",
	"Tunable file exceeds 8192 bytes",
	"Invalid PIAGENT_GROUNDING_CHECK",
	"Invalid PIAGENT_LLM_REASONING_BUDGET",
	"Invalid PIAGENT_LLM_TEMPERATURE",
	"Invalid PIAGENT_DROP_PRIOR_THINKING",
	"Tool notes must be an object of strings",
	"Unknown tool name in tool notes",
	"PIAGENT_HOME must be a real directory, not a symlink",
	"PIAGENT_HOME must be owned by the current user",
	"PIAGENT_HOME must be private (mode 0700)",
	"Cannot create or inspect PIAGENT_HOME private directory",
	"Cannot open private environment file",
	"Environment file must be a private regular file (0600)",
	"Cannot parse environment file",
	"Cannot initialize private environment file",
	"Invalid logTables configuration",
	"Invalid logTables entry",
	"logTables requires OWNER.TABLE and simple uppercase columns (1–8)",
	"Invalid eval endpoint",
	"Secondary eval URL must be http://127.0.0.1:18080/v1 exactly",
	"Secondary eval API key file is required",
	"Invalid secondary context window",
	"Invalid port",
	"Report requires --target",
	"Choose --json or --md",
	"--diff-only cannot summarize",
	"Schedule requires --target and --every",
	"Unknown target",
	"Invalid PIAGENT_MAX_TOOL_RESULT_BYTES",
	"Invalid PIAGENT_LLM_CONTEXT_WINDOW",
	"Invalid PIAGENT_LLM_MAX_OUTPUT_TOKENS",
	"Invalid PIAGENT_LLM_REQUEST_TIMEOUT_SECONDS",
	"Invalid PIAGENT_MAX_ROWS",
	"Invalid PIAGENT_STATEMENT_TIMEOUT_SECONDS",
	"Invalid PIAGENT_MAX_TOOL_CALLS",
	"Invalid PIAGENT_MAX_WALL_SECONDS",
	"Set PIAGENT_SECRET_DIR to the same private secret directory configured for this process.",
	"Account is not approved",
	"Invalid schema",
	"Invalid password file",
	"Target endpoint is not approved",
	"Only thin mode is supported",
	"Invalid query limits",
	"wallet.passwordFile is required for an encrypted wallet",
	"Cannot read private wallet directory",
	"Invalid wallet name",
	"Wallet destination must be a real directory",
	"Wallet already exists; use --force to replace it",
	"Cannot write private wallet files",
	"Invalid wallet zip",
	"Cannot replace private wallet",
	"Windows private paths require your ownership and an ACL allowing only your account, SYSTEM and Administrators; symlinks and junctions are refused. See docs/windows.md."
];

it("lists every reviewed safe configuration message", () => {
	expect(SAFE_CONFIG_MESSAGES).toEqual(expected);
	const previous = process.exitCode;
	const output = vi.spyOn(console, "error").mockImplementation(() => {});
	try {
		for (const message of SAFE_CONFIG_MESSAGES) {
			handleCliError(new SafeConfigError(message));
			expect(output).toHaveBeenLastCalledWith(message);
			expect(process.exitCode).toBe(1);
		}
	} finally { output.mockRestore(); process.exitCode = previous; }
});

it("rejects runtime messages outside the reviewed catalog", () => {
	expect(() => new SafeConfigError("sensitive runtime input" as never)).toThrow("Unreviewed configuration message");
});

it("keeps native errors generic even when their messages contain private input", async () => {
	const { loadConfig } = await import("../../src/config/index.js");
	const home = mkdtempSync(join(tmpdir(), "safe-config-")); protectNewWindowsPath(home);
	const previous = process.exitCode;
	const output = vi.spyOn(console, "error").mockImplementation(() => {});
	try {
		for (const env of [
			{ PIAGENT_LLM_BASE_URL: "private-invalid-url" },
			{ PIAGENT_TARGETS_FILE: "/nonexistent/private-target-file" },
		]) {
			let failure: unknown;
			try { loadConfig({ ...env, PIAGENT_HOME: home }); } catch (error) { failure = error; }
			expect(failure).toBeInstanceOf(Error);
			if (!env.PIAGENT_TARGETS_FILE) expect(failure).not.toBeInstanceOf(SafeConfigError);
			handleCliError(failure);
			expect(output).toHaveBeenLastCalledWith(env.PIAGENT_TARGETS_FILE ? "targets.json must be a regular file owned by you and not group/other-writable (chmod 600 <path>); check the file exists and is not a symlink" : "piagent failed; check local configuration and service availability");
		}
	} finally { output.mockRestore(); process.exitCode = previous; rmSync(home, { recursive: true, force: true }); }
});

it('reports provider configuration failures using fixed safe guidance before connecting', async () => {
	const { loadConfig } = await import('../../src/config/index.js');
	const { createSessionProvider } = await import('../../src/oracle/index.js');
	const original = process.env.PIAGENT_SECRET_DIR;
	process.env.PIAGENT_SECRET_DIR = '/private-runtime-secret-directory';
	try {
		for (const kind of ['unknown', 'account', 'schema', 'directory', 'file', 'endpoint']) {
			const config = loadConfig({});
			const target = config.targets[0]!;
			config.secretDir = kind === 'directory' ? '/different-private-directory' : process.env.PIAGENT_SECRET_DIR;
			if (kind === 'account') target.username = 'private-account';
			if (kind === 'schema') target.defaultSchema = 'private/schema';
			if (kind === 'file') target.passwordFile = '../private-file';
			if (kind === 'endpoint') target.host = 'private-host';
			const provider = createSessionProvider(config);
			let failure: unknown;
			try { await provider.get(kind === 'unknown' ? 'private-target' : target.name); } catch (error) { failure = error; }
			expect(failure).toBeInstanceOf(SafeConfigError);
			expect(String(failure)).not.toContain('private-');
			const previous = process.exitCode;
			const output = vi.spyOn(console, 'error').mockImplementation(() => {});
			try {
				handleCliError(failure);
				expect(output).toHaveBeenCalledWith((failure as Error).message);
				expect(output).not.toHaveBeenCalledWith(expect.stringContaining('piagent failed'));
			} finally { output.mockRestore(); process.exitCode = previous; }
		}
	} finally {
		if (original === undefined) delete process.env.PIAGENT_SECRET_DIR;
		else process.env.PIAGENT_SECRET_DIR = original;
	}
});
