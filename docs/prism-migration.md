# Carbon → Prism rename migration plan

Status: stage A shipped (v1.2.14-r1, installed on the router). Stage C
(prism package v1.3.0-r1) implemented locally; stage B (repo rename
luci-theme-carbon -> luci-theme-prism) still pending, then tag v1.3.0.
Never recreate a repo with the old name (it would break the redirects).

## Identifier inventory (carbon)

| Area | Current identifiers |
|---|---|
| Package | `luci-theme-carbon` (Makefile `Package/luci-theme-carbon/postrm`, `LUCI_TITLE`), assets `luci-theme-carbon-<ver>.apk` / `luci-theme-carbon_<ver>_all.ipk`, installer `carbon-install.sh` |
| Theme registration | `luci.themes.Carbon=/luci-static/carbon`, `luci.main.mediaurlbase=/luci-static/carbon`, templates `ucode/template/themes/carbon/{header,footer}.ut` |
| Static assets | `htdocs/luci-static/carbon/{carbon.css,carbon.js,topology.js,brands.js,logo.svg,logo.svg,i18n/}`, `htdocs/luci-static/resources/carbon/{home,markdown,traffic}.js`, `menu-carbon.js`, `view/system/carbon-update.js` |
| UCI | `/etc/config/carbon` (`carbon.update`, `carbon.appearance`, `carbon.login_background`, `carbon.home`, `carbon.layout`, `carbon.dashboard`, …) |
| rpcd | objects `luci.carbon_update`, `luci.carbon_topology`; ACLs `luci-theme-carbon`, `luci-theme-carbon-update`; menu `admin/system/carbon-update` ("Carbon Theme Settings") |
| Runtime files | `/usr/share/carbon/{version,keys/carbon-apk.pem}`, `/www/luci-static/carbon/custom/` (custom logo, login-bg image + `login-bg.txt`), keep.d `luci-theme-carbon`, cron line calling `luci.carbon_update bing-refresh`, `/tmp/carbon-*` state/uploads |
| Update chain | repo `xzjun/luci-theme-carbon`, Pages `xzjun.github.io/luci-theme-carbon/updates`, signing key `keys/carbon-apk.pem` (+ packaged copy, CI `cmp`), secret `APK_SIGNING_KEY` (name is generic, keep) |
| CI | `.github/workflows/build.yml` (feed dir `luci-theme-carbon`, `PACKAGES: luci-theme-carbon`, asset globs, `carbon-empty.adb`, installer name), `pages.yml` (asset regexes, paths) |
| i18n | `po/*/carbon.po`, `po/templates/carbon.pot`, generated `htdocs/luci-static/carbon/i18n/*.js`, source strings mentioning Carbon |
| CSS/JS internals | 384 `.cb-*` classes, `window.Carbon`, localStorage keys `carbon.*`, `data-carbon-appearance` — internal only, can stay or rename last |
| Docs | README(.zh-CN), docs/*, historical release notes (leave history as-is) |

~130 files / ~8600 `carbon` occurrences excluding node_modules/dist.

## What a GitHub repo rename does to the update chain

- Repository web/API/git URLs redirect to the new name (until/unless a new
  repo reuses the old name — never do that). The updater uses
  `curl --location`, so `api.github.com/repos/xzjun/luci-theme-carbon/...`
  and release-asset downloads keep working after renaming to
  `luci-theme-prism`.
- GitHub Pages project-site URLs do **not** redirect:
  `xzjun.github.io/luci-theme-carbon/updates` dies on rename; the site
  moves to `xzjun.github.io/luci-theme-prism/updates`. Hence the updater
  must know the prism Pages URL *before* the rename (stage A), and Pages
  must be re-deployed after the rename before relying on it.
- Release assets keep their filenames; only the repo path changes.

## Stages

### A. Transition release v1.2.14-r1 (carbon package) — implemented locally

- Updater: carbon sources stay primary; prism GitHub/Pages sources added as
  fallbacks for both release check and package download.
- Release parsing accepts `luci-theme-(carbon|prism)-*` assets; package
  identity check accepts either name; installed-version detection queries
  `luci-theme-prism` first, then `luci-theme-carbon`.
- After installing a prism package, a saved
  `mediaurlbase=/luci-static/carbon` is mapped to `/luci-static/prism`.
- Signing-key check accepts `carbon-apk.pem` or `prism-apk.pem` (same key).
- New Prism cat logo (`logo.svg`, 256px) becomes the default logo
  (login avatar, brand, favicon, dashboard hero, topology router icon);
  custom logo still overrides. (PNG embedded in `logo.svg` as data URI so it can ship through the text-only push channel.)
- Ship and install this **before** renaming the repo. Routers that skip it
  cannot online-update across the rename (old updater rejects prism asset
  names); they would need a manual prism package install.

### B. Rename repo `xzjun/luci-theme-carbon` → `xzjun/luci-theme-prism`

- Browser/manual step (Settings → Rename). Then: update local remotes,
  re-run Pages deploy, verify `xzjun.github.io/luci-theme-prism/updates/latest.json`,
  verify old API URL redirects. Do not recreate a repo named
  `luci-theme-carbon` (kills redirects).
- Actions secrets/settings carry over with the repo.

### C. Prism package v1.3.0-r1 (full rename in code)

- Package `luci-theme-prism`, `PROVIDES`/`CONFLICTS` vs `luci-theme-carbon`
  so apk/opkg replace the old package instead of coexisting; verify in the
  SDK build that luci.mk passes these through, and that file conflicts are
  none (all paths renamed). Old package postrm must not wipe settings when
  replaced: it already exits on upgrade (`PKG_UPGRADE=1` / `$1=upgrade`);
  confirm apk replace sets that, otherwise guard by checking for the prism
  package's presence before deleting `/etc/config/carbon` + custom dir.
- Paths: `/luci-static/prism`, `themes/prism`, `resources/prism`,
  `menu-prism.js`, `view/system/prism-update.js`, menu
  `admin/system/prism-update` titled "Prism Theme Settings",
  rpcd `luci.prism_update` / `luci.prism_topology`, ACLs
  `luci-theme-prism(-update)`, `/usr/share/prism/{version,keys/}`.
- Settings migration in uci-defaults (idempotent, runs on install):
  copy `/etc/config/carbon` → `/etc/config/prism` if prism config absent
  (keep carbon file for rollback), copy
  `/www/luci-static/carbon/custom/*` → `/www/luci-static/prism/custom/`,
  register `luci.themes.Prism=/luci-static/prism`, move mediaurlbase
  carbon→prism, rewrite cron line to `luci.prism_update`, keep.d renamed
  to `luci-theme-prism` covering the prism custom dir.
- Backend reads `prism.*` UCI; one release of dual-read (fall back to
  `carbon.*`) is safer for downgrade/rollback.
- Signing: same keypair; ship key as both `prism-apk.pem` and
  `carbon-apk.pem` for one release (stage-A updater verifies with the
  carbon path before install). Installer becomes `prism-install.sh`
  (keep publishing `carbon-install.sh` alias one release).
- CI: feed dir, `PACKAGES`, asset globs/regexes, empty-index name,
  Pages paths updated to prism; release title "Prism v1.3.0".
- i18n: `po/*/prism.po`; source strings Carbon→Prism (translations of
  renamed strings fall back to English until re-translated).
- Internal `.cb-*` classes / `window.Carbon` / localStorage keys: rename
  optional; if renamed, migrate localStorage keys once. Lowest priority.
- README/docs rebranded; credit upstream mrjoechen/luci-theme-carbon and
  note the former name. Historical release notes untouched.

### D. Cleanup (later)

- Drop carbon fallbacks from updater after a few releases; remove
  `logo.svg`, carbon key filename, dual UCI read.

## Decisions needed

1. Version numbers: transition `v1.2.14` then prism `v1.3.0` (assumed).
2. Display name in stage A stays "Carbon" except the logo (assumed), or
   rebrand UI strings already in the transition release.
3. Whether internal identifiers (`.cb-*`, `window.Carbon`, localStorage)
   get renamed in stage C or stay as legacy internals.
4. Timing: stage A must be installed on the router before B/C.
