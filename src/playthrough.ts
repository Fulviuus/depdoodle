import type { PuzzleNode, DependencyEdge } from "./types";
import type { DependencyModel } from "./semantics";

export function tokenKey(edge: DependencyEdge) {
  return JSON.stringify([edge.from, edge.tokenType, edge.label.trim(), edge.label.trim() ? null : edge.id]);
}

export function tokenGroups(edges: DependencyEdge[]) {
  const tokens = new Map<string, DependencyEdge[]>();
  for (const edge of edges) {
    const key = tokenKey(edge);
    if (!tokens.has(key)) tokens.set(key, []);
    tokens.get(key)!.push(edge);
  }
  return [...tokens.values()];
}

/** Solve order matters for consumables. Replay in original order after edits,
 * retrying earlier blocked steps when an alternative was solved later. */
export class Playthrough {
  readonly solved = new Set<string>();
  readonly spent = new Map<string, string>();
  constructor(readonly rules: PlayRules) {}

  satisfied(edge: DependencyEdge) {
    return this.solved.has(edge.from) && (!this.spent.size || !this.spent.has(tokenKey(edge)));
  }

  private required(id: string) {
    const node = this.rules.model.byId.get(id);
    if (!node) return null;
    const incoming = this.rules.inputs.get(id) ?? [];
    if (!incoming.length) return [];
    if (node.prerequisiteMode === "any") {
      const options = incoming.filter(edge => this.satisfied(edge));
      const chosen = options.find(edge => !edge.consumesToken) ?? options[0];
      return chosen ? [chosen] : null;
    }
    return incoming.every(edge => this.satisfied(edge)) ? incoming : null;
  }

  canSolve(id: string) {
    return !this.solved.has(id) && this.required(id) !== null;
  }

  solve(id: string) {
    if (this.solved.has(id)) return false;
    const required = this.required(id);
    if (!required) return false;
    for (const edge of required) if (edge.consumesToken) this.spent.set(tokenKey(edge), id);
    this.solved.add(id);
    return true;
  }

  available() {
    return this.rules.model.nodes.filter(node => this.canSolve(node.id)).map(node => node.id);
  }
}

export class PlayRules {
  readonly inputs = new Map<string, DependencyEdge[]>();
  constructor(
    readonly model: DependencyModel,
    edges: DependencyEdge[],
  ) {
    for (const edge of edges) {
      if (!this.inputs.has(edge.to)) this.inputs.set(edge.to, []);
      this.inputs.get(edge.to)!.push(edge);
    }
  }

  replay(requested: ReadonlySet<string>) {
    const state = new Playthrough(this);
    let remaining = [...requested];
    while (remaining.length) {
      const next = remaining.filter(id => !state.solve(id));
      if (next.length === remaining.length) break;
      remaining = next;
    }
    return state;
  }

  // Never present a hypothetical order as evidence unless it can be replayed.
  counterexample(target: string, excluded: string) {
    const relevant = this.model.related(target, "upstream");
    const state = new Playthrough(this);
    for (const id of this.model.reachable(excluded)) {
      if (id === target) return state.solve(id) ? [...state.solved] : null;
      if (relevant.has(id)) state.solve(id);
    }
    return null;
  }

  sample(nodes: PuzzleNode[], runs = 100, random = Math.random) {
    const steps = new Map<string, number[]>();
    const rewards = nodes.filter(node => node.kind === "reward");
    const rewardIds = new Set(rewards.map(node => node.id));
    let complete = 0,
      forced = 0,
      choices = 0,
      peak = 0,
      total = 0;
    let shortest = nodes.length,
      longest = 0;
    let stalled: string[] | undefined;
    const blocked = new Map<string, number>();
    for (let run = 0; run < runs; run++) {
      const state = new Playthrough(this);
      const ready = state.available();
      const queued = new Set(ready);
      while (ready.length) {
        const index = Math.floor(random() * ready.length);
        const id = ready[index];
        const width = ready.length;
        ready[index] = ready[ready.length - 1];
        ready.pop();
        if (!state.solve(id)) continue;
        if (width === 1) forced++;
        peak = Math.max(peak, width);
        choices += width;
        total++;
        if (rewardIds.has(id)) {
          if (!steps.has(id)) steps.set(id, []);
          steps.get(id)!.push(state.solved.size);
        }
        if (this.inputs.get(id)?.some(edge => edge.consumesToken)) {
          for (let i = ready.length - 1; i >= 0; i--) {
            if (!state.canSolve(ready[i])) {
              queued.delete(ready[i]);
              ready.splice(i, 1);
            }
          }
        }
        for (const child of this.model.children.get(id) ?? []) {
          if (!queued.has(child) && state.canSolve(child)) {
            ready.push(child);
            queued.add(child);
          }
        }
      }
      shortest = Math.min(shortest, state.solved.size);
      longest = Math.max(longest, state.solved.size);
      if (state.solved.size === nodes.length) complete++;
      else {
        stalled ??= [...state.solved];
        for (const node of nodes) if (!state.solved.has(node.id)) blocked.set(node.id, (blocked.get(node.id) ?? 0) + 1);
      }
    }
    return {
      runs,
      complete,
      shortest,
      longest,
      peak,
      stalled,
      blocked,
      forcedPercent: Math.round((100 * forced) / Math.max(1, total)),
      averageChoices: choices / Math.max(1, total),
      rewards: rewards.map(node => {
        const values = steps.get(node.id) ?? [];
        return { node, reached: values.length, first: Math.min(...values), last: Math.max(...values) };
      }),
    };
  }
}
