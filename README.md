# relay

<p align="center">
  <img src="assets/banner.png" alt="relay — route the work. keep the quality. keep the money." width="720" />
</p>

<p align="center">
  <a href="https://relayagent.dev"><img src="https://img.shields.io/badge/site-relayagent.dev-4ade80?style=flat-square" alt="site" /></a>
  <a href="https://github.com/yoreai/relay/actions/workflows/ci.yml"><img src="https://github.com/yoreai/relay/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/yoreai/relay/releases/latest"><img src="https://img.shields.io/github/v/release/yoreai/relay?color=0e8a16" alt="Release" /></a>
  <a href="https://github.com/yoreai/homebrew-tap"><img src="https://img.shields.io/badge/brew-yoreai%2Ftap%2Frelay-fbb040" alt="Homebrew" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue.svg" alt="License" /></a>
</p>

**The interface-independent task router for AI agents.**

Site: [relayagent.dev](https://relayagent.dev)

Hand relay a task in plain English — from your terminal, or from any agent that speaks MCP
(Cursor, Claude Code, Codex). A shareable *directive* (`router.yaml`) picks the
cheapest-and-fastest capable backend + model, relay runs it headless in your repo, verifies
the result, escalates only when verification fails, and prints a receipt for what it saved you.

**And it remembers.** Memory is keyed to the repo, not the tool — so you can ask in Cursor
about work you did in Claude Code. Say *"where were we?"* in a brand-new thread and relay
catches the agent up from local files, so you never pay for a thousand-turn session just to
avoid re-explaining. See [cross-agent memory](#cross-agent-memory).

**Local harness.** No relay cloud, no accounts, no telemetry, no stored credentials.
`relay update` only *pulls* the public model catalog (and a release tag check) from
GitHub — it never uploads your tasks, code, or usage.

```
relay "fix the flaky retry test in src/api"
# → lane: quickfix · composer-2.5 · verify: ✓ · 1 file(s) changed
# relay: ~$0.08 saved — composer-2.5 cost $0.02, baseline opus-5 would've cost ~$0.10 [measured]
```

## 60-second install

```bash
# Homebrew (recommended)
brew install yoreai/tap/relay

# or curl
curl -fsSL https://raw.githubusercontent.com/yoreai/relay/main/scripts/install.sh | bash
```

From source (Bun required):

```bash
git clone git@github.com:yoreai/relay.git && cd relay
bun install
bun run src/cli.ts --dry-run "review auth.ts"
```

## Quick use

Try routing before setup, without signing in or spending tokens:

```bash
relay --dry-run "review auth.ts"
```

With the default rules this selects the `review` lane and `write: none`.
If no enabled CLI can serve the tier, `policy only` shows the preferred
route, not a runnable backend. Dry runs skip OpenCode model discovery and
Beads context, so the final model and context size may differ on a real run.

For real tasks, `setup` and `doctor` make model calls to check sign-in:

```bash
relay setup                         # probe your tools, guide sign-ins, register MCP
relay backends                      # choose which installed CLIs relay may use
relay login cursor                  # run a tool's sign-in flow (pops your browser)
relay init                          # write ~/.config/relay/router.yaml
relay doctor                        # backends found? tier resolution on this machine?
relay "fix the flaky retry test"   # route → run → verify → receipt
relay -i                            # interactive REPL
relay recall                        # catch-up digest: git + relay work + notes + sessions
relay remember "auth uses JWT now"  # deposit a durable note for future sessions
relay remember --close "auth"       # retire a finished note so recall stops surfacing it
relay savings --by-lane
relay update                        # refresh the model catalog (facts, not policy)
relay advise                        # cheaper same-class models for your tiers
relay advise --apply                # accept the suggestions into router.yaml
```

## Activate

`relay setup` registers the MCP tools and installs a small delegation hint in
each agent (a Cursor rule, a marker-fenced block in `~/.claude/CLAUDE.md` and
`~/.codex/AGENTS.md` — your existing content is untouched). From then on, just
mention relay:

```
"relay this: fix the flaky retry test"
"use relay to bump the deps and clean up lint"
```

Nothing else to configure. Relay has a built-in recursion guard: delegated
workers cannot re-delegate to relay.

### MCP tools

`relay_run`, `relay_status`, `relay_recall`, `relay_remember`, `relay_savings`,
`relay_doctor`, `relay_login`, `relay_backends`.

Setup registers relay in **Cursor, Claude Code, and Codex** automatically —
plus the **Claude desktop app** when it's installed (the Codex app shares the
CLI's config, so it's covered) — and
asks which installed CLIs relay may route work to — say no to anything your
org hasn't approved (change anytime: `relay backends enable|disable <tool>`).

## How it works

1. **Directive** — versioned `router.yaml` maps lanes → capability tiers → concrete models.
   Each tier is an ordered fallback list: the first candidate whose backend CLI is
   installed wins, so a claude-only (or cursor-only) machine routes every tier with
   zero config. `relay doctor` shows exactly where each tier lands on your machine.
2. **Route** — rules-first (verbs, file hints, walkaway); default lane if unsure
3. **Run** — headless `cursor-agent`, `claude`, `codex`, `kimi`, or `opencode` in your
   working tree (experimental adapters: `gemini`, `grok`). Every worker gets the same
   standing method, whichever CLI serves it: smallest correct diff, repo conventions
   over model defaults, honest reporting, a fixed four-line summary ending each reply.
   It ships as data (`defaults/worker.md`); create `~/.config/relay/worker.md` to
   replace it, or leave that file empty to turn it off — relay's safety guards
   (recursion, no-op, read-only) live in code, out of the override's reach.
   kimi notes: `kimi-k2.6` is
   open-platform only — pin your provider alias (e.g. `moonshotai/kimi-k2.6`); `kimi-k3`
   takes `effort: low|high|max` per tier. opencode routes through its built-in zen provider
   (`opencode/<model>`). Relay filters candidates using `opencode models` when
   available. A failed probe can reuse a stale list or leave candidates unfiltered.
4. **Verify → widen → escalate** — thin briefs that self-heal before spending frontier tokens
5. **Receipt** — savings as a named counterfactual: what the same tokens would have cost on
   your `baseline` model. The default is `opus-5`, deliberately the same model relay's own
   `deep` tier escalates to — comparing against a pricier model relay would never choose
   would inflate the number. Set it in `router.yaml` to whatever you'd otherwise run.
   Measured from backend-reported tokens for cursor/claude, byte-estimated `[estimated]`
   otherwise

**OpenCode only?** [Zen retired](https://opencode.ai/docs/zen/#deprecated-models)
Gemini 3 Flash, Gemini 3.1 Pro and GLM 5.2. The starter still covers `nano`,
`review` and `deep` through Zen. For `cheap`, `work` (including quick fixes and
builds) and `fast`, enable another listed backend or add an `opencode` entry
with a `provider/model` ID from `opencode models` to each tier you use.
Relay won't substitute a different model for you.

`relay update` refreshes the catalog, not your router or the binary's embedded
defaults. If you already have `~/.config/relay/router.yaml`, review its Zen
entries manually. Keep explicit pins for other providers and don't remove the
last candidate in a tier without choosing a replacement.

Edits land in your working tree as ordinary uncommitted changes — exactly like your
agent's own edits, nothing staged or committed for you. Walkaway lanes work in an
isolated worktree instead — committed on a `relay/*` branch (draft PR when a remote
exists), never auto-merged. Your branch and uncommitted work are never touched.

Because a walkaway lane owns its own tree, independent tasks can run at the same
time: hand your agent a list, it fires one delegation per item, and each lands on its
own branch for you to review. `max_parallel` in your directive caps the fan-out
(default 2), and verify still runs one at a time per repo — isolated worktrees don't
isolate a test suite that binds a port or a dev database. Lanes that edit your
working tree directly stay strictly one-at-a-time.

## Cross-agent memory

Long chats are the expensive habit relay exists to break: every extra turn re-sends
the whole bloated context at frontier prices. But people keep sessions alive because
starting fresh means re-explaining — so relay removes that reason. **New sessions
catch up in one call.**

Memory is keyed to your **git root, not the agent** — every tool on the machine reads
and writes the same store. Ask Cursor about a decision you made in Claude Code, or
pick up in Codex what a Cursor session left half-finished.

`relay_recall` (or `relay recall`) returns a compact per-repo digest built from
local files only:

1. **git** — branch, uncommitted changes, recent commits (works even if you never delegate)
2. **relay runs** — what was delegated, what changed, what failed and needs a retry
3. **notes** — durable one-liners past sessions deposited via `relay_remember`
   ("decided: cursor-based pagination", "watch out: flaky auth test"); finished ones are
   retired with `relay remember --close "<substring>"` and stop appearing, though the
   append-only log keeps them
4. **recent sessions** — your recent asks to Cursor / Claude Code / Codex, read
   best-effort from the hosts' own local session files

Say *"where were we?"* in a brand-new thread and the agent recalls instead of
re-reading history — or asking you. Layer 1 means this works on day one, even if you
never route a single task through relay. Nothing leaves your machine; `relay
uninstall --purge` deletes it all. It's an honest digest of what matters, not a
transcript of everything.

## The directive

`~/.config/relay/router.yaml` is yours and wins. A repo's `./router.yaml` or
`.relay/router.yaml` applies only when you have no config of your own — people share
directives, not tribal knowledge, but a file you cloned doesn't get to outrank you.
Two settings are permission grants rather than routing preferences, so they're
ignored from a repo-local file and only honored from your own config: `autonomy: full`
(unattended command execution) and `write: worktree` (the branch/commit/push/PR path,
which spends your git credentials). Relay tells you when it clamps one.

See [`defaults/router.yaml`](./defaults/router.yaml) for the full schema, and
[`AGENTS.md`](./AGENTS.md) for the design rules behind it.

## Staying current (facts vs policy)

The model market moves; a routing table nobody looks at silently overpays. Relay splits this:

- **Facts** — [`defaults/catalog.yaml`](./defaults/catalog.yaml): which models exist, prices,
  and a *quality class* per model (`nano → cheap → workhorse → opus-class → frontier`).
  `relay update` fetches the latest catalog; a scheduled CI job keeps the repo copy honest
  (it fails red when the catalog goes 45 days without review).
- **Policy** — your `router.yaml`. Relay **never** rewrites it behind your back.
  `relay advise` diffs your tiers against the catalog and proposes swaps *within the same
  quality class* (e.g. a frontier-class model at a tenth the price), citing your own local
  verify-success rates as evidence. `relay advise --apply` accepts — as a visible,
  git-diffable edit.

## Uninstall

```bash
relay uninstall          # deregister MCP (Cursor, Claude desktop+CLI, Codex) + strip activation hints
relay uninstall --purge  # …also delete ~/.config/relay and ~/.local/share/relay (incl. per-repo memory)
brew uninstall relay     # then remove the binary
```

`brew uninstall` alone only removes the binary — run `relay uninstall` first so
your agents don't keep a dead MCP entry.

## Honest limits

Things worth knowing before you rely on it:

- **Relay is only as good as its briefs.** Short sessions on cheap models win on cost, but a
  vague brief wastes a run. The `done_means` field is the real quality control — verifiable
  acceptance beats more context.
- **A cheap model that's wrong costs you review time.** The verify → escalate ladder bounds
  this, and it's why relay runs your repo's own lint/tests rather than trusting the model.
- **Workers inherit the trust model of the CLI that runs them.** Relay keeps its own posture
  conservative — read-only lanes are enforced read-only, write lanes never get `--force` unless
  your router.yaml says `autonomy: full`, and repo-committed verify commands need a one-time
  `relay trust` — but a worker still reads the repo's AGENTS.md/CLAUDE.md like any agent, and
  cursor's sandbox boundaries (including what it allowlists) are Cursor's config, not relay's.
  Treat a repo you wouldn't run `npm test` in as a repo you shouldn't point a worker at.
- **Verify runs your repo's toolchain, which is repo-authored code.** With `verify: auto`,
  relay runs whatever `npm test`, `make lint`, `pytest` or `cargo clippy` resolve to in that
  directory — the same exposure as running those yourself, but triggered by asking relay to
  fix something. Commands a repo spells out in its own config need a one-time `relay trust`;
  conventional detected ones don't. This is accepted risk, and the reason the previous bullet
  says what it says.
- **`relay doctor`, `relay setup` and `relay login` make real model calls.** Auth can only be
  confirmed by using it, so relay sends a one-token prompt (`say only: ok`) to the CLIs you
  have installed and caches the result for 24h. Tiny, but billed to your account, and it's
  egress relay causes.
- **Memory is a digest, not a transcript.** `relay recall` can omit something that mattered.
  The host-session layer reads undocumented file formats best-effort and will silently skip a
  host whose format changed.
- **Prices drift.** They live in the catalog as data, so `relay update` fixes them without a
  release — but a receipt is only as accurate as the catalog's last review. Anything relay
  can't price says so instead of guessing.
- **Savings are per-task counterfactuals**, not a promise about your monthly bill. Relay
  measures what the run cost versus what your baseline model would have cost on the same
  tokens, and labels the row measured or estimated.

## Roadmap

- Verify gemini/grok adapter flags against real installs (codex and kimi are verified)
- Success-rate-aware advise (already logs verify results per model)
- Windows, npm SDK

Anything unbuilt lives in [issues](https://github.com/yoreai/relay/issues), not in a file, so
it can be discussed and closed.

## Contributing

Contributions are welcome — fork, branch, open a PR. No access request, no CLA.

- [**CONTRIBUTING.md**](./CONTRIBUTING.md) — setup, the ground rules, and what makes a PR
  easy to merge
- [**good first issue**](https://github.com/yoreai/relay/labels/good%20first%20issue) — start here
- **Model catalog updates** are the easiest high-value contribution: prices and quality
  classes are data, and they reach installed relays via `relay update` with no release
- **Verifying an experimental backend adapter** (`gemini`, `grok`, `kimi`) needs something a
  maintainer can't provide alone — those CLIs installed on a real machine
- Found a security problem? Please [report it privately](./SECURITY.md) rather than in an issue

## Status

Stable core: setup/uninstall, backend opt-in, tree-edit lanes, pollable run
progress, recursion guard, open bench ([2026-07-24](./bench/results/latest.json):
6/6 quality parity against the `deep` tier, 5.1× median cost ratio, all 12 runs
priced from measured tokens, pinned to the shipped starter policy so you can
reproduce it). An end-to-end eval suite (`bun run evals --hosts`,
[latest report](./evals/report.md)) exercises the MCP surface and live
cursor/claude/codex delegation on every preset scenario. Young:
walkaway/worktree lane, memory (recall/remember — the transcript layer is
best-effort by design). Not yet: Windows, npm SDK, verified gemini/grok
adapters.

## License

Apache-2.0 © YoreAI / yoreai
