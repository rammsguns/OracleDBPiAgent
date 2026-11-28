import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { assertWindowsPrivatePath, protectNewWindowsPath, ensureWindowsPrivateDirectory, ensureWindowsPrivateFile } from '../../src/config/windowsPrivacy.js';
import { initializeHome, loadEnvironment, assertConfiguredLlmKeyFile, assertConfiguredSecretDir } from '../../src/config/environment.js';
import { loadTargets, validateTarget } from '../../src/config/targets.js';
import { JsonlAuditSink } from '../../src/audit/index.js';
import { appendCheckRun } from '../../src/check/cli.js';
import { loadCheckConfig } from '../../src/check/config.js';
import { saveReport, loadReportHistory } from '../../src/report/history.js';
import { generateSchedule, renderSchedule, runSchedule } from '../../src/report/schedule.js';
import { PACKAGE_ROOT } from '../../src/config/paths.js';
const dirs: string[] = [];
function temp() { const dir = mkdtempSync(join(tmpdir(), "piagent-win-'$[] ")); dirs.push(dir); protectNewWindowsPath(dir); return dir; }
function privateFile(path: string, content: string) { writeFileSync(path, content, { flag: 'wx', mode: 0o600 }); protectNewWindowsPath(path); }
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

describe.skipIf(process.platform !== 'win32')('native Windows compatibility', () => {
	it('initializes private configuration, preserves it and loads env without overriding ambient values', () => {
		const home = join(temp(), 'home');
		expect(initializeHome({ PIAGENT_HOME: home })).toBe(true);
		assertWindowsPrivatePath(home); assertWindowsPrivatePath(join(home, '.env'));
		const file = join(home, '.env'); const template = readFileSync(file, 'utf8');
		expect(template).not.toContain('/home/kiwi');
		writeFileSync(file, 'EXISTING=private\nNEW="private value"\n');
		const env: NodeJS.ProcessEnv = { PIAGENT_HOME: home, EXISTING: '' };
		loadEnvironment(env); expect(env.EXISTING).toBe(''); expect(env.NEW).toBe('private value');
		expect(initializeHome(env)).toBe(false); expect(readFileSync(file, 'utf8')).toContain('EXISTING=private');
	}, 30000);
	it('rejects exposed ACLs without changing them or leaking private content', () => {
		const home = temp(), file = join(home, '.env'); privateFile(file, 'TOKEN=never-print-this');
		const script = "$ErrorActionPreference='Stop';$f=Get-Item -LiteralPath $env:PIAGENT_TEST_FILE -Force;$a=$f.GetAccessControl();$s=New-Object Security.Principal.SecurityIdentifier('S-1-1-0');$r=New-Object Security.AccessControl.FileSystemAccessRule($s,'Read','Allow');$a.AddAccessRule($r);$f.SetAccessControl($a)";
		const r = spawnSync(join(process.env.SystemRoot!, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script,'utf16le').toString('base64')], { env: { ...process.env, PIAGENT_TEST_FILE: file }, windowsHide: true });
		expect(r.status).toBe(0);
		expect(() => loadEnvironment({ PIAGENT_HOME: home })).toThrow(/Windows private paths/);
		expect(() => loadEnvironment({ PIAGENT_HOME: home })).not.toThrow(/never-print-this/);
		expect(() => assertWindowsPrivatePath(file)).toThrow(/Windows private paths/);
		expect(readFileSync(file,'utf8')).toBe('TOKEN=never-print-this');
	}, 20000);
	it('refuses junctions and paths below junctions, and mismatched opened-file identities', () => {
		const root = temp(), target = join(root, 'target'), link = join(root, 'link'); ensureWindowsPrivateDirectory(target);
		privateFile(join(target, 'file'), 'fixture'); symlinkSync(target, link, 'junction');
		expect(() => assertWindowsPrivatePath(link)).toThrow(); expect(() => assertWindowsPrivatePath(join(link,'file'))).toThrow();
		const stat = statSync(join(target,'file'));
		expect(() => assertWindowsPrivatePath(join(target,'file'), { dev: stat.dev, ino: stat.ino + 1 })).toThrow();
	}, 15000);
	it('loads private targets and check thresholds using ACLs', () => {
		const home = temp(), file = join(home, 'targets.json');
		privateFile(file, readFileSync(join(PACKAGE_ROOT, 'config/targets.json'),'utf8'));
		expect(loadTargets({ PIAGENT_HOME: home })).toHaveLength(4);
		privateFile(join(home, 'check.json'), '{"version":1}');
		expect(loadCheckConfig([], { PIAGENT_HOME: home })).toEqual({ version: 1 });
	}, 20000);
	it('accepts a native absolute wallet path with private files', () => {
		const directory = temp();
		privateFile(join(directory,'tnsnames.ora'), 'LAB=(DESCRIPTION=(ADDRESS=(PROTOCOL=TCPS)(HOST=localhost)(PORT=2484))(CONNECT_DATA=(SERVICE_NAME=PIPDB1)))');
		privateFile(join(directory,'ewallet.pem'), '-----BEGIN PRIVATE KEY-----\nfixture\n-----END PRIVATE KEY-----');
		const target = { name:'windows-db', description:'fixture', username:'READER',passwordFile:'db.pw',defaultSchema:'APP',environment:'development',wallet:{ directory,tnsAlias:'LAB' } };
		expect(() => validateTarget(target)).not.toThrow(); expect(target).toMatchObject({ host:'localhost',port:2484,protocol:'tcps' });
	}, 15000);
	it('saves private audit, check and report history files on Windows', async () => {
		const home = temp(); vi.stubEnv('PIAGENT_HOME',home); vi.stubEnv('PIAGENT_AUDIT_FILE',undefined);
		await new JsonlAuditSink(join(home,'audit.jsonl')).record({ at:'2026-11-27T00:00:00Z',runId:'test',kind:'run_start' });
		await appendCheckRun(join(home,'checks'),{version:1,capturedAt:'2026-11-27T00:00:00Z',status:'OK',targets:[]});
		const report = { target:'lab',generatedAt:'2026-11-27T00:00:00Z',sections:[] };
		const saved = await saveReport(join(home,'reports'),report,[{name:'lab'}]);
		for (const path of [join(home,'audit.jsonl'),join(home,'checks/check.jsonl'),saved.json,saved.markdown]) assertWindowsPrivatePath(path);
		expect((await loadReportHistory(join(home,'reports'),'lab',[{name:'lab'}])).reports).toEqual([report]);
	}, 45000);
	it('generates PowerShell tasks and runs a scheduled report with an isolated Windows environment', () => {
		const home = temp(), out = join(home,'reports'); ensureWindowsPrivateDirectory(out);
		for (const file of ['audit.jsonl','alerts.log']) ensureWindowsPrivateFile(join(home,file));
		const schedule = renderSchedule(generateSchedule({target:'lab',every:'1h',home,out,node:process.execPath,cli:join(PACKAGE_ROOT,'dist/cli/index.js')},[{name:'lab'}]));
		const setup = generateSchedule({target:'lab',every:'1h',home,out,node:process.execPath,cli:join(PACKAGE_ROOT,'dist/cli/index.js')},[{name:'lab'}]).setup;
		const result = spawnSync(join(process.env.SystemRoot!, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(setup,'utf16le').toString('base64')], {windowsHide:true,encoding:'utf8'});
		expect(result.status, result.stderr).toBe(0);
		expect(schedule).toContain('New-ScheduledTaskAction'); expect(schedule).toContain('New-TimeSpan -Minutes 60'); expect(schedule).not.toContain('systemd');
		const execute = vi.fn((_node: string, args: string[], env: NodeJS.ProcessEnv) => { expect(args).toContain('--diff-only'); expect(env.SystemRoot).toBe(process.env.SystemRoot); expect(env.PIAGENT_ENV_FILE).toBe(join(home,'.env')); expect(env.PIAGENT_LLM_API_KEY_FILE).toBeUndefined(); return 3; });
		expect(runSchedule({target:'lab',home,out,cli:'unused'}, {execute})).toBe(0);
		expect(execute).toHaveBeenCalledOnce(); expect(readFileSync(join(home,'alerts.log'),'utf8')).toContain('report changes: lab');
	}, 45000);
});
it('detects init placeholders after Windows path resolution', () => {
	expect(() => assertConfiguredLlmKeyFile('C:\\absolute\\path\\to\\strata-api-key')).toThrow(/init placeholder/);
	expect(() => assertConfiguredSecretDir('C:\\absolute\\path\\to\\db-secrets')).toThrow(/init placeholder/);
});
