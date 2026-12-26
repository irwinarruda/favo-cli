# Quality gates

Each pull request is measured against the budgets in [`scripts/gates/budgets.ts`](../scripts/gates/budgets.ts), so a speed or size win from an earlier release cannot quietly go away. A gate only measures what gives the same answer on every run: bytes, packages, processes. None of them reads a clock.

```sh
bun run gates            # startup, bundle and website, in under a second
bun run gates:binaries   # the binary `bun run build` made for this machine
```

`bun run verify` runs both. Add `--json <file>` to either for the report CI reads, and `--all` to the second to check all five binaries.

## The gates

The baseline is what v0.23.0 measured. For the binaries it is the size of the published release files. The limit adds room for normal features: 15%, or 10% for a binary, which is mostly the Bun runtime, or 25% for the website code, which is so small that 15% would be one section of text. A gate with a limit of 0 has no room, because any offender is a regression.

### Startup, bundle and website

`bun run gates` locally, and the `Lint and typecheck` job in CI. It bundles favo with the flags `scripts/build.ts` uses, so a flag removed from the build is caught too.

| Gate                                              | Baseline |    Limit | What it guards                                                                                                           |
| ------------------------------------------------- | -------: | -------: | ------------------------------------------------------------------------------------------------------------------------ |
| Code loaded by every command                      | 678.7 KB | 780.5 KB | The faster start of #64. The comb loading with every command makes it 2.33 MB.                                           |
| Unexpected packages loaded by every command       |        0 |        0 | The same start. Only Zod may load, so React, OpenTUI or a new dependency fails.                                          |
| Processes and downloads started by quick commands |        0 |        0 | `--version`, `--help`, `theme` and a hook outside favo wait for no login shell and no network, even over ssh (#59, #60). |
| All JavaScript in the binary                      |  2.31 MB |  2.66 MB | A heavy dependency, which would be lost inside a 100 MB binary.                                                          |
| Packages bundled more than once                   |        0 |        0 | Two versions of React, Zod or OpenTUI in one binary.                                                                     |
| Website HTML, CSS and JavaScript                  |  38.3 KB |  47.8 KB | The first view of the website (#71).                                                                                     |
| Website, every file                               | 996.9 KB |  1.15 MB | A picture or font nobody compressed (#71).                                                                               |

### Binaries

`bun run gates:binaries` locally, for this machine, and the `Build every target` job in CI, for all five.

| Gate                                          |  Baseline |     Limit | What it guards                                                                                                                              |
| --------------------------------------------- | --------: | --------: | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Binaries without exactly one terminal library |         0 |         0 | The temp folder fix of #63, which works only with one library. A second one grows a binary by 7%, so the size limits alone would let it in. |
| favo-darwin-arm64, compressed                 |  31.84 MB |  35.02 MB | Install, update and copying favo to another machine (#55, #64).                                                                             |
| favo-darwin-arm64, on disk                    |  96.21 MB | 105.83 MB | A large file or a second runtime embedded by accident.                                                                                      |
| favo-darwin-x64, compressed                   |  35.19 MB |  38.71 MB | As above.                                                                                                                                   |
| favo-darwin-x64, on disk                      | 103.45 MB | 113.80 MB | As above.                                                                                                                                   |
| favo-linux-x64, compressed                    |  44.23 MB |  48.66 MB | As above.                                                                                                                                   |
| favo-linux-x64, on disk                       | 128.71 MB | 141.58 MB | As above.                                                                                                                                   |
| favo-linux-arm64, compressed                  |  44.03 MB |  48.43 MB | As above.                                                                                                                                   |
| favo-linux-arm64, on disk                     | 127.64 MB | 140.41 MB | As above.                                                                                                                                   |
| favo-windows-x64.exe, compressed              |  42.66 MB |  46.93 MB | As above.                                                                                                                                   |
| favo-windows-x64.exe, on disk                 | 114.60 MB | 126.06 MB | As above.                                                                                                                                   |

### In `bun test`

The architecture test also refuses blocking file and process calls, such as `readFileSync`, in the code favo ships. The backend shares a thread with the screen, so one of them stops the keys. It also refuses `Bun.fetch`, `node:http` and imports from `bun`, which the gate on processes and downloads cannot see.

## When a gate fails

The message gives the measure, the limit, what it protects and where to look. If the growth is worth it, put the new measure in `baseline` and the current version in `measuredAt` in `scripts/gates/budgets.ts`, update the row here, and say why in the pull request. A test keeps the numbers on this page equal to the budgets. A new Bun or OpenTUI can move the binaries, and is the usual good reason.

## The comment on the pull request

The `lint`, `test` and `build` jobs each upload small JSON files with their measures and how each step ended, also when they fail. `pr-report` waits for every job, puts them together, and leaves one comment. It finds that comment again by the hidden `<!-- favo-quality-report -->` on its first line, so each push updates it instead of adding another.

- Only `pr-report` may write to a pull request, and only its last step holds the token.
- A pull request from a fork gets no comment, because GitHub gives it a read-only token. The same report is always in the summary of the run.
- When GitHub refuses the comment or is down, the job says so and passes. A comment never decides whether a pull request can merge.
- A run that was cancelled, or that a newer push replaced, leaves the comment alone.
- A measure that is missing counts as a problem, never as a pass.

## What is not a gate, on purpose

Runners on GitHub are shared, and the same command can take twice as long from one run to the next. A limit in milliseconds would either fail good pull requests or be too loose to catch anything. So the cause of the speed is guarded instead of the speed.

| Improvement                                                       | Why it has no gate of its own                                                                                                                                                      |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Start time in milliseconds (#64)                                  | Runner noise. The code loaded at start is the cause, and has a gate. The `start` job already checks that each binary uses its precompiled code, except on Windows, which has none. |
| One terminal library on disk (#63)                                | `compiled-comb.test.ts` and `keep-native-library.test.ts` cover the copies. The gate covers only what they cannot see: the binaries of the other systems.                          |
| Redrawing only the row that answered (#62)                        | `Comb.test.tsx` counts the rows drawn again.                                                                                                                                       |
| Keys while OpenCode tokens are counted (#61)                      | `token-logs.contract.test.ts` counts turns, not time.                                                                                                                              |
| One favo start per Antigravity turn (#60)                         | `provider-hook.test.ts` and `e2e.test.ts` run the real hook line.                                                                                                                  |
| Remembered login shell `PATH` (#59)                               | `login-shell-environment.test.ts` and `e2e.test.ts` count the shells started.                                                                                                      |
| Reading only the session logs that changed (#56)                  | `tokens.test.ts` counts the logs read.                                                                                                                                             |
| Stored prices first (#57, #70)                                    | `prices.test.ts` and `run-usage.test.ts` cover when it waits. How long a download takes is the network.                                                                            |
| No version checks during an update (#65)                          | `update.test.ts` checks that no provider CLI is asked.                                                                                                                             |
| `list` machine by machine (#54)                                   | `run-command.test.ts` holds one machine silent and reads what is on screen.                                                                                                        |
| Dead and slow ssh connections (#53, #68)                          | `ssh-remote-backends.test.ts` uses a scripted ssh. Real latency differs on every run.                                                                                              |
| Updating other machines, all at once (#55, #69)                   | `machines.test.ts`, `remote-fetch.test.ts` and `windows-activation.test.ts` cover who downloads and who gets a copy. Transfer speed is the network.                                |
| Commands that end at their limit (#58, #67)                       | `bun-process-runner.test.ts` runs real processes that hold their output.                                                                                                           |
| Shell opened with `S` (#52)                                       | `terminal-plan.test.ts` covers the terminal name and `clear`. It is not about speed.                                                                                               |
| Install scripts and `favo update` without a package manager (#71) | `install-sh.test.ts`, `install-ps1.test.ts` and `standalone-update.test.ts` run them against a pretend release.                                                                    |
| Quiet-connection test on Windows (#66)                            | It changed only a test.                                                                                                                                                            |
