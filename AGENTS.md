# favo

One Bun monorepo, on the Bun in `.bun-version`: `packages/domain` holds the rules, `packages/contracts` the RPC between front ends and backend, `apps/server` the backend, `apps/client` the OpenTUI TUI, `apps/cli` the binary that joins them. `bun install --os='*' --cpu='*'` installs it, and `package.json` lists the commands.

Lint, types and tests hold the conventions, and each failure says what to do. Do not say something works until `bun run verify` passed. This is what they cannot check:

- favo never reads a token's value. What accounts share is an allowlist, and a real file where a link belongs is reported, never overwritten.
- Test a provider CLI on the real binary before you change how favo drives it, in a throwaway `HOME`. Its documentation has been wrong. Say what you ran and what you did not.
- A built-in theme needs a license that allows it here. A paid or personal palette belongs in `~/.favo/themes`.
- `scripts/install.sh` and `scripts/install.ps1` are live as soon as they reach `main`, so they must work with the releases already out.
- Anything you can click also has a key, and the key bar shows it. Screens work at 80 columns.
- Run `bun run dev` with `FAVO_HOME=/tmp/favo`, away from your real `~/.favo`. From source, a provider's hook runs the `favo` on your PATH, so try threads with the binary from `bun run build`.
- A changelog line is for the people who use favo, in plain words.
- Fold every later change into the pull request's one commit with `--amend` and `--force-with-lease`, even where a skill such as `babysit` says not to.
