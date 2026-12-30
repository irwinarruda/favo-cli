# Changelog

## [Unreleased]

## [0.24.2] - 2026-12-30

### Fixed

- favo no longer carries React's developer tools. With `DEV=true` in your shell, the comb loaded them and tried to connect to a debugger on your computer. Without them, favo also takes about 2 MB less on disk on macOS and Linux.

## [0.24.1] - 2026-12-28

### Fixed

- Going up or down with the arrows now reaches the very top and bottom of the comb, so you no longer need the mouse to see the first hive's title or the last hive's border. The theme, provider and usage filter lists show the heading above their first row again too.

## [0.24.0] - 2026-12-27

### Added

- Press `M` in the comb to move the selected machine up or down the list, this computer included. Arrows or `j` `k` move it, `enter` or `M` saves, and `esc` puts it back. favo remembers the order, and `favo list`, `favo machine list` and the Limits page follow it.

## [0.23.1] - 2026-12-27

### Fixed

- `favo usage --tokens` and `--cost`, and the Tokens and Cost pages, no longer count a thread again after its log moves to another account, comes back from a backup, or stays only as the copy another account holds. On one machine, they stay with the account favo first counted them for.
- A thread that two of your machines hold, such as one you copied over or a machine you added under two names, now counts once across them, so your totals may go down. Each hour goes to the machine that saw more of it, under the account it has there. Update favo on every machine: one still on 0.23 cannot say which threads it counted. Hours whose logs were already deleted when you update stay as they were counted. If you go back to 0.23 later, move `~/.favo/usage/tokens.json` away first, because 0.23 cannot read the new one.

## [0.23.0] - 2026-12-26

### Added

- Install favo with one line and nothing else on your computer: `curl -fsSL https://favo.irwinarruda.com/install.sh | bash` on macOS and Linux, or `irm https://favo.irwinarruda.com/install.ps1 | iex` in PowerShell on Windows. No Node, npm or Homebrew. Both check the download against its published hash, and `FAVO_VERSION` picks a version.
- `favo update` now updates a favo that no package manager installed: one from the install script, or one another machine put here. It downloads the newest release from GitHub, checks its hash, makes sure it starts, and only then replaces the old one, even on Windows while favo is running. Before, it left that favo as it was. A favo at 0.22.0 or older cannot do this yet, so run the install line once more to move past it.
- favo has a website: https://favo.irwinarruda.com.

## [0.22.0] - 2026-12-26

### Changed

- Updating favo on your other machines is much faster when your upload is slow: `favo update` updates them all at the same time, and macOS and Linux machines away from your network download the release from GitHub themselves, checked against the hash your computer read. The others still get a copy over ssh, compressed when it leaves your network. A machine at home that you reach through Tailscale counts as on your network while Tailscale connects to it directly.
- `favo list` and `favo machine list` show each machine as soon as it and the ones above it have answered, so a machine that is asleep or switched off no longer keeps the screen empty. The order stays the same, and `--json` still prints once at the end.
- Over SSH, favo no longer runs your whole login shell each time you start a provider: it remembers the `PATH` your shell gave in each folder for up to an hour, privately in `~/.favo`. It asks again when you edit a startup file in your home folder such as `.zshrc` or `.bashrc`, before it says a provider is not installed, and on every `favo update`. A change in another file those load, or in a project's `.nvmrc`, can take up to an hour to be noticed; `favo update` picks it up at once. A startup file that asks you something, such as an `ssh-add` passphrase, can no longer do so while favo reads the `PATH`.
- For a machine where the connection attempt itself timed out, `favo list --json` and `favo machine list --json` now also say `"hasConnectTimedOut": true`.
- Every favo command now starts in about half the time on macOS and Linux, and about a third faster on Windows. So do the hooks that run when a provider opens and the favo that answers on your other machines. On macOS the download is about 4 MB larger. Putting favo on a Mac or Linux machine on your own network copies 7 to 16 MB more.
- While a provider CLI updates from the comb, favo no longer starts it every 2 seconds to ask for its version, which uses less CPU. The comb shows the version it is updating from until that update ends.
- Counting tokens and cost again is faster, most of all with a long history: favo remembers what each session log held in `~/.favo/usage/token-readings.json` and reads only the logs that changed. The first count after installing or updating favo still reads them all.
- With the hooks installed, an Antigravity conversation counts as used when you send a message, not at every step of the answer. `favo resume` and the age shown next to a thread follow that, so with two conversations in one folder it opens the one you wrote to last.
- In Antigravity older than 1.5.22, `favo resume` may now stay on a subagent's conversation until you send your next message, because favo cannot tell the two apart there. Update Antigravity to avoid it.

### Fixed

- The comb no longer freezes for several seconds while a very large fleet loads, around 400 seats. Each answer now redraws only its own row, so a smaller fleet uses less CPU while it loads too.
- `favo usage --tokens` and `--cost`, and the Tokens and Cost pages, no longer wait up to 20 seconds on a slow or blocked connection when favo already has prices from the last week. It shows those at once, says how old they are, and fetches the new ones in the background. Once those prices are a day old, a model you started using after they were fetched makes the command wait for the new ones instead of leaving it out. While it has prices to show, a download that failed is not tried again for ten minutes, unless you press `r` on the page.
- A shell opened with `S` on another machine no longer garbles what you type, and `clear` works there, when your terminal is one that machine has never heard of, such as Ghostty or Kitty. favo now introduces it as `xterm-256color`, which every machine knows.
- Over SSH, pressing a key while the comb was still opening could suspend favo and drop you back to your shell. It no longer does.
- A machine whose shell profile starts a program in the background no longer ends in "did not answer" after 45 seconds, and `favo list` typed in an ssh session there no longer hangs. favo now stops waiting shortly after a command ends, even when that command left something running. Update favo on each machine that has the problem, because the wait happens there.
- `clear` now clears the screen in a Windows command prompt opened with `S`.
- When the connection to another machine drops silently, for example after a Wi-Fi change, the next thing you do there usually reconnects in about 5 seconds instead of freezing for 45, and starting a provider on a machine that never picks up the connection stops with the reason after about 8 seconds instead of over two minutes. A connection that is only slow stays in use, and so does an ssh login you share between terminals (`ControlMaster`), so you are not asked for its password again.
- Opening the comb no longer leaves a 9 MB file in your temp folder every time. favo now keeps one copy of the library that draws the screen in `~/.favo/native` and uses it again. The copies older versions left behind stay until your system clears its temp folder.
- With the hooks installed, Antigravity no longer waits for favo before every step of a turn, only before the first, so a turn with ten tool calls waits about a second less. `favo update` refreshes the hook you have; if you update favo another way, run `favo sync` once. Codex will not ask you to trust its hook again.
- `favo resume` no longer picks a subagent's conversation over your own in Antigravity 1.5.22 or newer.
- Keys answer right away while favo counts the tokens of a large OpenCode history. Each one took about a fifth of a second until the count ended.
- `favo update` no longer says a Windows machine was updated when favo programs left open there kept the old version in place. It now says favo did not start there and exits with an error; close favo on that machine and run it again.

## [0.21.0] - 2026-12-25

### Added

- Press `S` in the comb to open a shell on the selected machine, with the same ssh or Tailscale target favo already uses, or your own shell on this computer. Type `exit` to come back to the same row. It works even where favo is not installed yet.

### Fixed

- Keys typed while a provider was closing no longer reach the comb as commands, a second key press no longer starts a second program in the same terminal, a launch that was still waiting for a silent machine no longer takes over the terminal after you started something else, and the comb no longer comes back garbled when a program was cut off mid-screen.
- When the row you had selected goes away, for example because its machine went offline, the comb stays on that machine instead of jumping to this computer.

## [0.20.0] - 2026-12-19

### Added

- Hide individual providers per account from the comb so cells only show the tools you use there. Press `H` on a seat to hide it, or press `f` (or click `f providers` / the hidden count) to open a modal on that machine where you can hide or bring providers back at any time; hidden providers stay signed in, keep working from the CLI, and are saved in each machine's `~/.favo/config.json`.

## [0.19.1] - 2026-12-17

### Changed

- Updated the embedded OpenTUI runtime from 0.9.9 to 0.9.13, bringing its bundled `zlib` up to 1.4 for security fixes, cutting per-thread memory use on Linux, and improving keyboard input over slow links and clipboard writes on Wayland.

## [0.19.0] - 2026-12-06

### Fixed

- An Antigravity quota window you have not used yet no longer says it resets now or looks out of date. favo now shows no reset time until the window starts.

## [0.18.0] - 2026-11-22

### Fixed

- On macOS, `favo update --providers` no longer leaves a Homebrew cask of Claude Code, Codex or Antigravity blocked behind "Apple could not verify" after it was upgraded. macOS holds every new cask download until Apple vouches for it online, and one lost answer blocked the new version until it was reinstalled. favo now releases each file of the new version that is signed by the same developer as the file it replaces, before favo runs it, so macOS no longer asks Apple about those files. A file from another signer, or one the old version did not have, keeps the check.

## [0.17.0] - 2026-11-21

### Added

- Antigravity CLI (`agy`) now shows your signed-in Google email and, for consumer Google sign-ins, your plan tier (such as `Google AI Pro`) in the comb and `favo list`, matching Claude Code and Codex.
- Antigravity is now included on the Limits page and `favo usage` (5-hour and weekly quota windows for Gemini, Claude & GPT and Argon pools, read through `agy -p /usage --output-format json` without reading any token or creating a conversation).
- Antigravity is now counted on the Tokens and Cost pages and in `favo usage --tokens` and `--cost`, reading only the numbers, timestamps, model names and step IDs from each seat's `transcript.jsonl` files. Effort-suffixed Antigravity model names (such as `-high` or `-xhigh`) fall back to their base model's API list price when the price table has it.
- Without hooks installed, `favo threads agy` and `favo resume agy` now fall back to listing conversations for the current folder through `agy acp`, matching Codex and OpenCode.
- `favo login agy <account>` over SSH now runs `agy acp --login` so you can sign in from a remote terminal without a local browser.
- Standalone Antigravity installs now update through `agy update` during `favo update --providers`.

### Fixed

- Running `favo update --providers` from inside a Homebrew-installed `agy` session no longer mistakes Homebrew's `AGY_CLI_DISABLE_AUTO_UPDATE=true` wrapper for a user opt-out, so `brew upgrade --cask antigravity-cli` runs as expected. Setting `AGY_CLI_DISABLE_AUTO_UPDATE` yourself still holds it back, and falsy values such as `0` or `false` no longer hold it back.
- `favo hooks status` now notices when the `favo` block in `.gemini/config/hooks.json` has `"enabled": false`.

## [0.16.0] - 2026-11-14

### Added

- OpenCode is now counted on the Tokens and Cost pages and in `favo usage --tokens` and `--cost`, beside Claude Code and Codex. favo reads the numbers from OpenCode's own database on each machine, opened read-only, and never the text of a message. Reasoning tokens count as output. A model the price table does not know, such as the names a GitHub Copilot or Z.ai plan gives its models, is counted in tokens and shown as unpriced. Another machine starts counting OpenCode once its favo is updated.

### Fixed

- A long answer piped into another program is no longer cut short. `favo usage --tokens --all --json | jq` could stop after the first 64 KB when the program reading it was slow to start, and so could any other long output read through a pipe.

## [0.15.0] - 2026-11-12

### Fixed

- A request or a Codex session that sits in two accounts stays with the account favo first gave it to. Before, once Claude Code deleted the older log, the copy that was left counted again under the other account.

### Changed

- favo's own count in `~/.favo/usage/tokens.json` now also remembers which logs fed each hour, so a later fix to the counting can correct every hour whose logs are still on disk without losing the ones Claude Code already deleted. An older favo cannot read this file: if you go back to 0.14, move it away first.
- A link in a log folder that leads to a file that is gone is skipped quietly. It no longer shows as a record that could not be read, because nothing is missing from the numbers.

## [0.14.1] - 2026-11-12

### Fixed

- Tokens, cost and sessions are no longer counted twice when two accounts on one machine can reach the same session log, through a link or a copy of a folder or a thread. A log is now counted once, for the account that holds the real file, and a request or a Codex session that sits in two accounts goes to the one whose file is older. Your totals may go down after this update: on its first count, favo forgets what 0.14.0 stored for the accounts that had the problem and counts them again from their logs. To see if you had it, run `find ~/.favo/accounts/*/claude/projects -type l | wc -l`: anything above zero means one account was counted too high.
- A link in a log folder that leads to a file that is gone is now reported as a record favo could not read.

## [0.14.0] - 2026-11-12

### Added

- See how many tokens every seat used, and what they would cost at API list prices. The Usage screen (`u`) now has three pages, Limits, Tokens and Cost: `l` `t` `c` or `tab` change the page, `1` to `5` or the arrows pick the last 24 hours, 7, 30 or 90 days or all time, and `b` switches the table between models and days. Each page shows the total, the shape of the period, and the split by provider, account, machine and model. It covers Claude Code and Codex.
- `favo usage --tokens` and `favo usage --cost` print the same in the terminal, with `--days <n>` or `--all` for the period. `--json` prints one row per day, machine, account, provider and model, ready for a script or a site.
- Narrow any Usage page to some machines, accounts and providers. Press `f` in the TUI, or pass `--machine`, `--account` and `--provider` to `favo usage`, each as many times as you like.
- favo keeps its own count of tokens by hour in `~/.favo/usage`, because Claude Code deletes its logs after 30 days. It counts once a day when the TUI opens, so a day is not lost on a machine where you rarely open Usage.

### Changed

- `favo usage` takes `--limits` to name the page it always printed. Its output and its `--json` are the same as before.
- For the Cost page, favo downloads LiteLLM's public price table from GitHub, at most once a day and only when you open Tokens or Cost. It is the first network use favo has besides downloading itself.

## [0.13.0] - 2026-11-07

### Changed

- The `smoke` and `veil` themes are less sandy, matching Favo Smoke and Favo Veil in favo-theme 0.3.0: their gray keeps half as much of the honey tint.

## [0.12.0] - 2026-11-06

### Added

- Two new built-in themes, `smoke` and `veil` (light): Honey and Wax on a calm warm gray, matching Favo Smoke and Favo Veil in your editor. Pick them with `t` or `favo theme smoke`.

## [0.11.0] - 2026-11-06

### Added

- The comb notices when a provider CLI is older on one machine than on another. It says so when it opens, and the key bar offers `P update CLIs` until they match.

### Changed

- `P` now updates the provider CLIs on every machine at once, without leaving the comb. The list of CLIs opens, each one spins while it updates and then shows the version it came from, and a toast sums it up. favo updates itself first on a machine that runs an older one. A CLI that is running is left alone, and favo asks at the end whether to update it anyway. Quitting favo does not stop an update, and opening it again follows the update where it is instead of starting a second one.

## [0.10.2] - 2026-11-05

### Fixed

- An Antigravity account no longer shows a red `!` on `settings.json` once `agy` has saved its settings there. `agy` replaces that file on every save, which broke favo's link, so each account now keeps its own `settings.json` and `keybindings.json`. Pick a model or trust a folder once per account; skills, plugins and `.gemini/config` stay shared.

## [0.10.1] - 2026-11-05

### Fixed

- Each Antigravity account now keeps its own Google login on a Mac, Windows or Linux desktop, in `agy` and in the Antigravity app. Before, every account used the one login in the system keychain, so they all signed in as your base account. Sign in once more in each account; your base account keeps its login.

### Changed

- The Antigravity app signs in on its own in each account, apart from that account's `agy`, like the Claude app, and the comb shows its `app` tag.

## [0.10.0] - 2026-11-05

### Added

- `favo app antigravity <account>` and `p` in the comb open the Antigravity app as an account, on macOS and Windows, with that account's conversations. The app signs in through the same login as `agy`, so it needs no sign-in of its own.

### Changed

- An Antigravity cell no longer says its login "may be shared". On a Mac, Windows or Linux desktop, `agy` keeps one Google login in the system keychain for every cell on that computer, and the cell now says so plainly. Over SSH, in WSL and in containers, `agy` keeps the login in each cell, and the cell says nothing.

## [0.9.0] - 2026-11-04

### Added

- After `p` opens the Claude app on a seat that isn't signed in there, the comb watches for your sign-in for three minutes and shows it as soon as it happens, so you no longer need `r`. The cell says it is waiting.

## [0.8.0] - 2026-11-04

### Added

- Claude seats on your other machines show their Claude app's sign-in too, read on that machine over SSH once favo there is updated to this version. `p` still opens the app only on the computer you are at.

### Changed

- The Claude app's sign-in is a small `app` tag at the end of the seat's row instead of `app ⬢`: filled in honey when the app is signed in, red when it is on another account than Claude Code, plain when it is signed out, and `app?` when favo can't tell.

### Fixed

- A Claude seat with a long email no longer breaks its row onto two lines or squeezes its `⬢` against the name. Only the email is cut.
- A cell too tall for the terminal cuts its last lines instead of dropping lines from the middle, such as the email or the `LAST THREAD` heading.

## [0.7.0] - 2026-11-04

### Added

- The comb now shows whether each seat's Claude app is signed in, apart from its Claude Code, because the two sign in separately. A local Claude seat shows `app ⬢` when the app is signed in, `app ⬡` when it is not, and `app ?` when favo can't tell, as from the first time favo opens the app until you sign in there. The cell says so in words. When the app and Claude Code are signed in to different accounts, the comb marks it in red: the app's Code tab then spends the app's account. ChatGPT signs in through the seat's Codex, so it needs nothing new.
- `favo app claude <account>` says when that seat's Claude Code is signed out, and how to sign it in, since signing in to the app does not sign in Claude Code.

## [0.6.0] - 2026-11-04

### Added

- Press `v` in the comb to see every provider CLI on every machine: its version and how it was installed. A version older than on another machine is marked, so machines that drifted apart stand out. When an update did not go through, it says why: still updating, failed with its exit code, stopped, or left alone because it is pinned, turned off or running. An update that worked leaves nothing behind. After `P`, the comb opens this list. favo reads the versions from the binaries in the background, and checks nothing online.

### Changed

- `favo update` now updates only favo, here and on every machine. `favo update --providers` updates the provider CLIs too, as `favo update` did before.
- Every command that names a seat now takes the provider first, the way starting one always did: `favo resume claude work`, `favo login claude work`, `favo app claude work`, and the same for `logout`, `threads`, `path`, `inspect` and `adopt`. When favo starts a provider, favo's own options such as `--dir` and `--machine` (`-m`) go before it: `favo -m devbox claude work`. Written after the account, they now go to the provider, so `favo codex work -m devbox` asks Codex for a model called devbox.
- A machine on an older favo now shows as outdated, with no accounts, until you update it, because the two versions no longer read each other's commands. `favo update` updates them all.
- A Herdr pane saved by an older favo shows an error when Herdr restarts, instead of going back to its thread. Start that seat again by hand, and Herdr brings it back from then on.

### Fixed

- Options and prompts after the account now reach the provider without `--`: `favo claude work --chrome` runs `claude --chrome` as work, and `favo claude work "fix the bug"` no longer drops the prompt. `--` still works.
- `favo update` on a Homebrew install now finds a new favo the day it is released, and `--providers` does the same for provider CLIs from Homebrew. Homebrew skips refreshing a tap for up to a day before an upgrade, so favo has it refresh first, as `brew update` does.

## [0.5.0] - 2026-11-02

### Added

- `favo update` now updates everything in one command: favo on this computer through Homebrew or npm, favo on your other machines, then Claude Code, Codex, OpenCode and Antigravity CLI on each one. It shows each provider's version and how it was installed before changing anything, and reports each result. If favo cannot update on this computer, it stops there and leaves your other machines alone. `favo update --machine <machine>` does one machine, and `local` means this computer. In the comb, press `P` to update the provider CLIs of the selected machine.
- `favo update` never touches a provider that is running through favo without asking first. It also leaves a provider alone if you turned its updates off or pinned it in Homebrew, and tells you why.

### Changed

- `favo machine update` now names the machines it skipped because it could not reach them.

### Fixed

- Updating favo on a machine no longer adds provider hooks to it. Hooks that are already there stay current, even if the computer you run the update from has none.

## [0.4.0] - 2026-11-01

### Added

- See how much limit every seat has left and when it comes back, on every machine, in one screen. Press `u` in the comb, or run `favo usage`, which also takes `--machine <machine>` and `--json`. favo reads every machine once when the TUI opens, so the numbers are ready when you press `u`. It covers Claude Code and Codex, and reads them through their own commands. OpenCode and Antigravity show no limits for now, because favo never reads a token.
- favo can now keep your place. Closing a provider no longer loses the thread: press `b` on a seat, or run `favo resume work claude`, to go back to it in its own folder. Anything after `--` goes to the provider, as it does on a launch. `favo threads work claude` lists what a seat kept, and two sessions in one folder are both kept.
- To know which thread you are in, favo adds a small hook to your provider config, but only once you ask: run `favo hooks install`, or say yes when you press `b`. Your own hooks stay as they are, `favo hooks status` shows where things stand, `favo hooks uninstall` takes it out, and `favo sync` keeps it current. Codex asks each seat once to trust the hook. Without the hook, favo falls back to what Codex and OpenCode list themselves, and says that this is a guess.
- Restarting Herdr now brings a favo seat back on the right account. Claude Code and Codex reopen in the same thread, as the same cell, instead of landing in your personal account. This covers seats on this machine; a seat on another machine does not come back yet.

## [0.3.0] - 2026-11-01

### Added

- Open the Claude or ChatGPT desktop app as any account. Press `p` on a seat, or run `favo app work claude`. Each account keeps its own login in the app, and favo only offers this when the app is installed on the computer you are at. If the app is already open, favo asks before closing it; `favo app work claude --close` skips the question.

## [0.2.0] - 2026-10-31

### Added

- favo now notices when another machine runs an older version. It shows `older favo` and the version on that machine, and the machine keeps working until you update it.
- Press `U` to update favo on every machine at once, or `i` on one machine. From the command line, `favo machine update` does the same for every machine, and `favo list` and `favo machine list` show which ones are behind.

## [0.1.2] - 2026-10-31

### Fixed

- The loading message in the add machine, add account and rename dialogs no longer runs into the `esc cancel` hint.

## [0.1.1] - 2026-10-31

### Added

- Install with Homebrew: `brew install irwinarruda/tap/favo-cli`. Every release updates the formula.

### Changed

- The repository is now `irwinarruda/favo-cli`, matching the npm package and the Homebrew formula. The old address redirects.
- The README is now a landing page, with the new logo.

## [0.1.0] - 2026-10-31

### Added

- First release. Run Claude Code, Codex, Antigravity CLI and OpenCode under as many accounts as you have, at the same time, sharing your `CLAUDE.md`, skills and settings.
- Add other machines over ssh or Tailscale. favo installs itself there, and every action works on them.
- A TUI that shows every machine, account and login, plus a command for everything it does.
- Native on macOS, Linux and Windows, installed with `npm install --global favo-cli`.

[Unreleased]: https://github.com/irwinarruda/favo-cli/compare/v0.24.2...HEAD
[0.24.2]: https://github.com/irwinarruda/favo-cli/compare/v0.24.1...v0.24.2
[0.24.1]: https://github.com/irwinarruda/favo-cli/compare/v0.24.0...v0.24.1
[0.24.0]: https://github.com/irwinarruda/favo-cli/compare/v0.23.1...v0.24.0
[0.23.1]: https://github.com/irwinarruda/favo-cli/compare/v0.23.0...v0.23.1
[0.23.0]: https://github.com/irwinarruda/favo-cli/compare/v0.22.0...v0.23.0
[0.22.0]: https://github.com/irwinarruda/favo-cli/compare/v0.21.0...v0.22.0
[0.21.0]: https://github.com/irwinarruda/favo-cli/compare/v0.20.0...v0.21.0
[0.20.0]: https://github.com/irwinarruda/favo-cli/compare/v0.19.1...v0.20.0
[0.19.1]: https://github.com/irwinarruda/favo-cli/compare/v0.19.0...v0.19.1
[0.19.0]: https://github.com/irwinarruda/favo-cli/compare/v0.18.0...v0.19.0
[0.18.0]: https://github.com/irwinarruda/favo-cli/compare/v0.17.0...v0.18.0
[0.17.0]: https://github.com/irwinarruda/favo-cli/compare/v0.16.0...v0.17.0
[0.16.0]: https://github.com/irwinarruda/favo-cli/compare/v0.15.0...v0.16.0
[0.15.0]: https://github.com/irwinarruda/favo-cli/compare/v0.14.1...v0.15.0
[0.14.1]: https://github.com/irwinarruda/favo-cli/compare/v0.14.0...v0.14.1
[0.14.0]: https://github.com/irwinarruda/favo-cli/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/irwinarruda/favo-cli/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/irwinarruda/favo-cli/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/irwinarruda/favo-cli/compare/v0.10.2...v0.11.0
[0.10.2]: https://github.com/irwinarruda/favo-cli/compare/v0.10.1...v0.10.2
[0.10.1]: https://github.com/irwinarruda/favo-cli/compare/v0.10.0...v0.10.1
[0.10.0]: https://github.com/irwinarruda/favo-cli/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/irwinarruda/favo-cli/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/irwinarruda/favo-cli/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/irwinarruda/favo-cli/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/irwinarruda/favo-cli/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/irwinarruda/favo-cli/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/irwinarruda/favo-cli/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/irwinarruda/favo-cli/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/irwinarruda/favo-cli/compare/v0.1.2...v0.2.0
[0.1.2]: https://github.com/irwinarruda/favo-cli/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/irwinarruda/favo-cli/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/irwinarruda/favo-cli/releases/tag/v0.1.0
