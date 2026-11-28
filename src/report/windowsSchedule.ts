import { isAbsolute, join, win32 } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ScheduleOptions } from './schedule.js';
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
// CommandLineToArgvW quoting for New-ScheduledTaskAction's argument string.
const argument = (value: string) => '"' + value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1') + '"';
export function generateWindowsSchedule(options: ScheduleOptions) {
	const minutes: Record<string, number> = { '15m': 15, '1h': 60, '6h': 360, '1d': 1440 };
	if (!Object.hasOwn(minutes, options.every)) throw new Error('Interval must be 15m, 1h, 6h or 1d');
	for (const value of [options.home, options.out, options.node, options.cli]) {
		if (!isAbsolute(value) || !/^[a-z]:[\\/]/i.test(value) || /[\x00-\x1f\x7f"<>|?*]/.test(value)) throw new Error('Windows schedule paths must be absolute local drive paths without control characters');
	}
	const name = `piagent-report-${options.target}`;
	const moduleUrl = pathToFileURL(join(win32.dirname(win32.dirname(options.cli)), 'config', 'windowsPrivacy.js')).href;
	const setupCode = `import {ensureWindowsPrivateDirectory as dir,ensureWindowsPrivateFile as file} from ${JSON.stringify(moduleUrl)};dir(${JSON.stringify(options.home)});dir(${JSON.stringify(options.out)});file(${JSON.stringify(join(options.home, 'audit.jsonl'))});file(${JSON.stringify(join(options.home, 'alerts.log'))});`;
	const setupExpression = `await import('data:text/javascript;base64,${Buffer.from(setupCode).toString("base64")}')`;
	const setup = `& ${quote(options.node)} --input-type=module -e ${quote(setupExpression)}\nif ($LASTEXITCODE -ne 0) { throw 'Private schedule setup failed' }\n`;
	const args = [options.cli, 'report', 'schedule', 'run', '--target', options.target, '--home', options.home, '--out', options.out].map(argument).join(' ');
	const powershell = `# Run piagent init and configure its private .env first.\n# One-time setup (no database or LLM calls)\n${setup}\n# Register for the current user while logged on; choose one writer per output directory.\n$action = New-ScheduledTaskAction -Execute ${quote(options.node)} -Argument ${quote(args)}\n$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes ${minutes[options.every]})\nRegister-ScheduledTask -TaskName ${quote(name)} -Action $action -Trigger $trigger -Description 'Read-only Oracle report' -RunLevel Limited\n`;
	return { name, service: '', timer: '', cron: '', setup, warnings: [] as string[], powershell };
}
