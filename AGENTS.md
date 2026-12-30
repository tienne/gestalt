# Project Entry Point

Architecture, commands, conventions, and agent routing live in `CLAUDE.md`.
Grok and Claude load that file automatically. Other hosts should read it first.

## Repo-local development workflows

Canonical procedures live under `.claude/skills/`. Host shims only adapt tool
mechanics; they do not duplicate the procedure.

- Feature development, bug fixes, MCP action changes, tests, or code
  modifications:
  - Grok: `.grok/skills/gestalt-develop/SKILL.md`
  - Codex: `codex-skills/gestalt-develop/SKILL.md`
  - Claude Code: `.claude/skills/gestalt-develop/SKILL.md`
- Release, deploy, publish, version bump, or npm 배포:
  - Grok: `.grok/skills/gestalt-release/SKILL.md`
  - Codex: `codex-skills/gestalt-release/SKILL.md`
  - Claude Code: `.claude/skills/gestalt-release/SKILL.md`

Grok-specific execution constraints live in `.grok/rules/` and load
automatically in Grok.

## This repo's MCP

When developing this repository, do not start Gestalt via `npx @tienne/gestalt`
or `npx -y @tienne/gestalt serve`. That runs the published package, not this
checkout.

- Grok: `.grok/config.toml` starts `scripts/grok-mcp-serve.sh` (local `tsx`,
  Node >= 22).
- Other hosts: `pnpm run serve` or `pnpm exec tsx bin/gestalt.ts serve`.

Four manifests start the published package, never this checkout. Do not
retarget any of them. The reference is CLAUDE.md's
[MCP launch paths](CLAUDE.md#mcp-기동-경로) section; what follows summarizes it.

- `.mcp.json` and `.claude-plugin/.mcp.json` (Claude) run
  `scripts/mcp-serve.sh` — but only from `${CLAUDE_PLUGIN_ROOT}`, which the host
  fills in for an installed plugin. Open this repo without installing it and
  that path is empty, so the pinned npx fallback runs instead. To drive a local
  launcher there, point `GESTALT_LAUNCHER` at an absolute path; relative values
  are ignored on purpose.
- `plugin/mcp.json` (Codex) and `plugin/.mcp.json` (Grok) call
  `npx @tienne/gestalt@<version>` directly.

`scripts/sync-version.ts` moves the pin in all four on release.

## Shipped skills live in `plugin/`

The skills this package distributes are separate from the two repo-local ones
above. They live in `plugin/skills/` and are shared by the Claude Code, Orca,
Codex, and Grok plugin manifests — one real copy, and the root `skills` symlink
that points at it.

```
skills → plugin/skills            root symlink — Claude and Orca read this
.claude-plugin/plugin.json        no skills field (re-adding it double-loads)
.agents/plugins/marketplace.json  path: "./plugin"        ← Codex reads this
                                  gestalt-write-guard: "./plugin/write-guard"
.grok-plugin/marketplace.json     source: "./plugin"      ← Grok reads this
plugin/.codex-plugin/plugin.json  "skills": "./skills/"
plugin/.mcp.json                  Grok MCP (same as plugin/mcp.json)
```

When changing anything under `plugin/`, keep these in mind.

- Orca never reads `plugin.json`. It joins `skills` onto the install path and
  walks only what is under there. Delete the root `skills` symlink and Orca's
  chat skill picker shows no gestalt skills at all.
- Claude Code walks both the `skills` field in `.claude-plugin/plugin.json` and
  the root `skills/`. With both present it loads every skill twice — 19 become
  38, and always-on cost grows by ~3k tokens. So the field stays out and the
  symlink is the only entry point.
- That symlink sits outside `plugin/`, so it never enters what Codex and Grok
  copy. Both keep reading the real files under `plugin/skills/`.
- Codex only finds a marketplace manifest at `.agents/plugins/marketplace.json`.
- Grok marketplace is `.grok-plugin/marketplace.json`. Source must stay
  `./plugin`. Do not retarget `.claude-plugin/marketplace.json` (`source: "./"`).
- Grok reads `plugin/.mcp.json` (dotfile). Keep it identical to `plugin/mcp.json`.
- Codex copies the whole directory that `path` points at, so it must stay
  `./plugin` — pointing at the repo root drags in `.git` and `node_modules`.
- `plugin/write-guard/` is its own Codex plugin (`gestalt-write-guard`), and the
  Claude hook runs the same script. Codex asks users to re-approve the hook
  whenever anything in that folder changes, so keep only what the guard needs
  there and bump `version` in its `.codex-plugin/plugin.json` on every edit.
- Never create `plugin/hooks/hooks.json`. Codex and Grok load it automatically.
- Codex does not follow symlinks. Assets have to be real files under `plugin/`.
- `plugin/skills/review/SKILL.md` reads `../../role-agents/`. Skills and agents
  must move together or that relative depth breaks.
- Asset directory defaults live in `packages/core/src/core/config.ts` as `skillsDir`,
  `agentsDir`, `roleAgentsDir`, `reviewAgentsDir`, `personasDir`, and
  `researchSourcesDir`. Changing a path means changing all six.

Never run `npm publish`, `pnpm publish`, or any direct local publish command for
this repository. Releases happen through `.github/workflows/release.yml` by
pushing a `v*` tag. GitHub Actions publishes to npm through trusted publishing
(GitHub OIDC), so the repository has no npm token secret. Do not add one.

Do not edit generated `dist/` directly. Build scripts regenerate it.

Ignore `.claude/worktrees/` unless the user specifically asks about it.
