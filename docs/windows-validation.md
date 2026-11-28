# Windows variant validation — 2026-11-27

Branch: `codex/windows-compatible`.
Local environment: native Windows, Node 26.12.1, npm 11.20.0.
The added Windows CI job targets Node 24; it has not been run remotely.

## Implemented

- Windows ACL creation/validation for private configuration, targets, wallets,
  credentials and output paths; existing paths are validated without silently
  changing their ACLs. Unsafe reparse paths are refused.
- Native wallet paths and Windows-resolved placeholder detection.
- PowerShell Task Scheduler setup generation and Windows scheduled-run environment.
- LF checkout rules, a Windows guide and a dedicated Windows CI job.
- Installation into the existing global `piagent` command.

Changes are in configuration/privacy handling, CLI wallet import, audit/check/
report/drift/PLSQL/triage output handling, credential-file checks, report scheduling,
platform tests, CI and documentation. No new dependencies, package version change,
shared-contract change, database changes or Strata configuration changes were needed.

## Results

| Check | Result |
| --- | --- |
| `npm run typecheck` | Passed |
| `npm run build` | Passed |
| Native Windows compatibility tests | 8 passed |
| Oracle session tests with mocked files/connections | 24 passed |
| Reviewed error messages and private-input redaction | 4 passed |
| Complete unit suite, serial, 30-second default timeout | 2,813 passed; 169 failed; 1 skipped |
| Integration suite | 2 passed; 127 skipped; no failures |
| Installed `piagent.cmd --version` | 1.13.0 |
| Installed `piagent.cmd init`, repeated | Creates configuration, then preserves it |
| Installed `piagent.cmd targets` from outside the clone | Lists the four packaged targets with an explicit secret-directory override; no DB/LLM call |

The complete unit suite is **not green on Windows**. Remaining failures include
older fixtures that assume POSIX modes, Unix file URLs/shells/signals, private-path
ownership/configuration assumptions, and timeouts. These remain unresolved; the
dedicated Windows CI job runs the 36 passing platform/session/redaction tests,
not the entire unit suite. The complete run's native compatibility, session and
redaction files all passed as well.

No live Oracle/Strata behavior was verified: their required credentials/services
are not configured here. No scheduled task was registered. The generated one-time
setup was executed against disposable private test directories. Linux behavior
was not executed locally because WSL is unavailable.

The private user configuration still contains setup placeholders. Configure the
credential-file paths using [the Windows guide](windows.md) before connecting.
Test reports remain under ignored `node_modules/windows-*-results.json` and
`node_modules/windows-unit-final.json` in this working copy.
