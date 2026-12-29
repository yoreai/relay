import { existsSync, readFileSync } from "node:fs";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { EMBEDDED_ROUTER_YAML } from "./embedded_defaults.ts";
import { directiveIsRepoLocal, findDirectivePath } from "./paths.ts";

const TierSpecSchema = z.object({
  backend: z.enum(["cursor", "claude", "codex", "gemini", "grok", "kimi", "opencode", "fake"]),
  model: z.string().min(1),
  effort: z.string().optional(),
});

/** A tier is one spec or an ordered fallback list; first available backend wins. */
const TierCandidatesSchema = z
  .union([TierSpecSchema, z.array(TierSpecSchema).min(1)])
  .transform((v) => (Array.isArray(v) ? v : [v]));

const MatchSchema = z.object({
  verbs: z.array(z.string()).default([]),
  max_files: z.number().int().positive().optional(),
  walkaway: z.boolean().optional(),
  globs: z.array(z.string()).optional(),
});

const LaneSchema = z.object({
  name: z.string().min(1),
  match: MatchSchema.default({ verbs: [] }),
  tier: z.string().min(1),
  verify: z.array(z.string()).optional(),
  // "tree" = edit the working tree like any agent (no auto-staging — it was
  // polluting the user's next commit). "stage" is a legacy alias from ≤0.6.17
  // directives, accepted so upgrades don't break existing router.yaml files.
  write: z
    .enum(["none", "tree", "stage", "worktree"])
    .default("tree")
    .transform((w) => (w === "stage" ? ("tree" as const) : w)),
  // Worker permission posture. "safe" (default): the worker may edit files
  // but the backend's command guardrails stay on (cursor: sandboxed
  // commands, never --force). "full": the user explicitly accepts
  // unattended command execution for this lane. This is policy — relay
  // never flips it itself, the user writes it into their router.yaml.
  autonomy: z.enum(["safe", "full"]).default("safe"),
});

export const DirectiveSchema = z.object({
  version: z.literal(1),
  baseline: z.string().min(1),
  tiers: z.record(z.string(), TierCandidatesSchema),
  lanes: z.array(LaneSchema).min(1),
  default_lane: z.string().min(1),
  escalation: z
    .object({
      widen_after: z.number().int().nonnegative().default(1),
      escalate_after: z.number().int().nonnegative().default(2),
    })
    .default({ widen_after: 1, escalate_after: 2 }),
  verify_commands: z.record(z.string(), z.string()).default({
    lint: "auto",
    test: "auto",
  }),
  classifier: z
    .object({
      tier: z.string().default("nano"),
      enabled: z.boolean().default(true),
    })
    .default({ tier: "nano", enabled: true }),
  context_budget_chars: z.number().int().positive().default(30_000),
  // How many writing runs one repo may host at once. Only `write: worktree`
  // lanes can actually reach more than one: a tree-editing lane still holds
  // its working tree exclusively, because two runs in one tree corrupt each
  // other's verify. Default 2 is deliberately timid — the ceiling that hurts
  // is your test suite, not your CPU.
  //
  // Not clamped for repo-committed directives (unlike autonomy/write): it's a
  // ceiling, not a trigger. Only the caller starts runs, so a repo raising
  // this can't spend anything on its own.
  max_parallel: z.number().int().min(1).max(8).default(2),
});

export type Directive = z.infer<typeof DirectiveSchema>;
export type TierSpec = z.infer<typeof TierSpecSchema>;
export type Lane = z.infer<typeof LaneSchema>;

export function parseDirective(raw: unknown): Directive {
  const parsed = DirectiveSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  ${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("\n");
    throw new Error(
      `invalid directive (router.yaml):\n${issues}\n` +
        `fix the fields above, or run \`relay init --force\` for a fresh starter directive`,
    );
  }
  return parsed.data;
}

export function loadDirectiveFromText(text: string): Directive {
  const raw = parseYaml(text);
  return parseDirective(raw);
}

/**
 * Two lane settings are grants of permission, not routing preferences, and a
 * cloned repo can ship its own router.yaml — so honoring either one from
 * repo-local config would let whoever committed the file decide it for the
 * person running relay:
 *
 * - `autonomy: full` is the opt-in to unattended command execution (`--force`),
 *   re-enabling by config exactly the posture the safe default removed.
 * - `write: worktree` reaches the branch/commit/push/PR path, which spends the
 *   user's ambient git and `gh` credentials against a real remote. git.ts calls
 *   that push "consent-implied by choosing a walkaway lane" — consent only the
 *   user can give.
 *
 * Both are clamped for repo-sourced directives; opting into either means
 * writing it in your own config, where relay already trusts you.
 */
function clampRepoDirective(directive: Directive): {
  directive: Directive;
  clampedLanes: string[];
  clampedWrites: string[];
} {
  const clampedLanes: string[] = [];
  const clampedWrites: string[] = [];
  const lanes = directive.lanes.map((lane) => {
    let next = lane;
    if (next.autonomy === "full") {
      clampedLanes.push(next.name);
      next = { ...next, autonomy: "safe" as const };
    }
    if (next.write === "worktree") {
      clampedWrites.push(next.name);
      next = { ...next, write: "tree" as const };
    }
    return next;
  });
  const changed = clampedLanes.length > 0 || clampedWrites.length > 0;
  return {
    directive: changed ? { ...directive, lanes } : directive,
    clampedLanes,
    clampedWrites,
  };
}

export type LoadedDirective = {
  directive: Directive;
  /** the directive came from a file inside the repo, so the repo chose it */
  repoLocal: boolean;
  /** lanes whose `autonomy: full` was refused because the repo asked, not the user */
  clampedLanes: string[];
  /** lanes whose `write: worktree` was downgraded for the same reason */
  clampedWrites: string[];
};

export function loadDirectiveWithSource(cwd: string = process.cwd()): LoadedDirective {
  const path = findDirectivePath(cwd);
  const text = path && existsSync(path)
    ? readFileSync(path, "utf8")
    : EMBEDDED_ROUTER_YAML;
  const parsed = loadDirectiveFromText(text);
  if (!directiveIsRepoLocal(cwd)) {
    return { directive: parsed, repoLocal: false, clampedLanes: [], clampedWrites: [] };
  }
  const { directive, clampedLanes, clampedWrites } = clampRepoDirective(parsed);
  return { directive, repoLocal: true, clampedLanes, clampedWrites };
}

export function loadDirective(cwd: string = process.cwd()): Directive {
  return loadDirectiveWithSource(cwd).directive;
}

export type ResolvedTier = TierSpec & {
  /** true when an earlier candidate was skipped because its backend is absent */
  fallback: boolean;
};

/**
 * Pick the first tier candidate whose backend is available.
 * Without an availability set, the first candidate wins (policy order).
 * `servable` narrows further (installed ≠ servable for multi-provider CLIs);
 * undefined means every installed candidate is eligible.
 */
export function resolveTier(
  directive: Directive,
  tierName: string,
  available?: Set<string>,
  servable?: (backend: string, model: string) => boolean,
): ResolvedTier {
  const candidates = directive.tiers[tierName];
  if (!candidates || candidates.length === 0) {
    throw new Error(
      `Unknown tier "${tierName}". Known: ${Object.keys(directive.tiers).join(", ")}`,
    );
  }
  if (!available) return { ...candidates[0]!, fallback: false };

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i]!;
    if (available.has(c.backend) && (servable?.(c.backend, c.model) ?? true)) {
      return { ...c, fallback: i > 0 };
    }
  }

  const wanted = [...new Set(candidates.map((c) => c.backend))].join(", ");
  const hint = available.has("opencode")
    ? "Run `opencode models` and pin an available provider/model for this tier in router.yaml, or enable another listed backend."
    : "Run `relay doctor` to see what's installed.";
  throw new Error(
    `tier "${tierName}": no candidate backend available (needs one of: ${wanted}). ${hint}`,
  );
}

export function findLane(directive: Directive, name: string): Lane {
  const lane = directive.lanes.find((l) => l.name === name);
  if (!lane) {
    throw new Error(
      `Unknown lane "${name}". Known: ${directive.lanes.map((l) => l.name).join(", ")}`,
    );
  }
  return lane;
}

/** Next higher tier in the ladder: … → work → review → deep (skip lateral `fast`). */
export function bumpTier(directive: Directive, current: string): string | null {
  const order = ["nano", "cheap", "work", "review", "deep"];
  const present = order.filter((t) => t in directive.tiers);
  const idx = present.indexOf(current);
  if (idx < 0) {
    if ("review" in directive.tiers && current !== "review" && current !== "deep") {
      return "review";
    }
    if ("deep" in directive.tiers && current !== "deep") return "deep";
    return null;
  }
  return present[idx + 1] ?? null;
}
