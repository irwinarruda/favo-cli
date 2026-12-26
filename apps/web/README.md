# favo.irwinarruda.com

One static page, and the two install scripts. No framework and no dependencies: `scripts/build.ts` runs Bun's own bundler on `src/index.html`, copies the fonts, and copies `scripts/install.sh` and `scripts/install.ps1` from the root of the repository. Those two are never kept here, so what people run is always what the repository holds.

```sh
bun run build:web             # from the root, into apps/web/dist
bun apps/web/src/index.html   # the page, reloading as you edit, without the install scripts
```

## Vercel

`vercel.json` holds the build command, the output folder and the headers. The rest is set once in the dashboard:

| Setting                                                    | Value                  |
| ---------------------------------------------------------- | ---------------------- |
| Root Directory                                             | `apps/web`             |
| Include files outside the root directory in the Build Step | On, which is default   |
| Skip deployment (under Root Directory)                     | Disabled               |
| Framework, Build, Output and Install settings              | No override            |
| Production Branch                                          | `main`                 |
| Domain                                                     | `favo.irwinarruda.com` |

The build reads `scripts/` and `docs/assets/`, which sit outside the root directory. That is why the second setting has to be on, and why the third has to be off: a commit that only changes an install script must still deploy, and Vercel's docs do not promise that for a file outside every workspace.

After the first deploy, check what the address really answers:

```sh
curl -sSI https://favo.irwinarruda.com/install.sh    # 200, text/plain; charset=utf-8, max-age=300
curl -fsSL https://favo.irwinarruda.com/install.sh | cmp - scripts/install.sh
curl -fsSL https://favo.irwinarruda.com/install.ps1 | cmp - scripts/install.ps1
```

## Look

It follows [irwin-ui](https://github.com/irwinarruda/irwin-ui). `src/favo.css` is a copy of `app/favo.css` from [favo-theme](https://github.com/irwinarruda/favo-theme), so change it there and copy it again. The page uses its `sand` neutral, which is Favo Honey in dark and Favo Wax in light. The logos and screenshots come from `docs/assets`. The fonts are Chakra Petch, IBM Plex Sans and JetBrains Mono, under the SIL Open Font License, with each license beside them.

The page is as wide as a screenshot, 1177 px, so on a desktop every picture shows its own pixels. The first one is whole. Beside a section's text, and on phones, a picture is cropped to what that section is about: `object-position` in `src/page.css` says where, so check it after retaking a screenshot.
