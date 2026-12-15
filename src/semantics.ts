/** Dependency semantics shared by analysis, simulation and narrative checks. */
export interface SemanticNode {
  id: string;
  prerequisiteMode?: "all" | "any";
  narrativeReferences?: string[];
}
export interface SemanticEdge {
  from: string;
  to: string;
}

export class DependencyModel {
  readonly byId: Map<string, SemanticNode>;
  readonly parents = new Map<string, string[]>();
  readonly children = new Map<string, string[]>();
  private cachedCycles: Set<string> | null = null;
  private guaranteedCache = new Map<string, Set<string>>();
  constructor(
    readonly nodes: SemanticNode[],
    edges: SemanticEdge[],
  ) {
    this.byId = new Map(nodes.map(node => [node.id, node]));
    nodes.forEach(node => {
      this.parents.set(node.id, []);
      this.children.set(node.id, []);
    });
    edges.forEach(edge => {
      if (!this.byId.has(edge.from) || !this.byId.has(edge.to)) return;
      this.parents.get(edge.to)!.push(edge.from);
      this.children.get(edge.from)!.push(edge.to);
    });
  }

  related(id: string, direction: "upstream" | "downstream"): Set<string> {
    const links = direction === "upstream" ? this.parents : this.children;
    const visited = new Set<string>([id]);
    const stack = [...(links.get(id) ?? [])];
    while (stack.length) {
      const next = stack.pop()!;
      if (visited.has(next)) continue;
      visited.add(next);
      for (const linked of links.get(next) ?? []) stack.push(linked);
    }
    visited.delete(id);
    return visited;
  }

  /** Strongly connected components: downstream nodes are not labelled cyclic. */
  cycleNodes(): Set<string> {
    if (this.cachedCycles) return this.cachedCycles;
    const seen = new Set<string>();
    const order: string[] = [];
    for (const { id } of this.nodes) {
      if (seen.has(id)) continue;
      const stack: [string, number][] = [[id, 0]];
      seen.add(id);
      while (stack.length) {
        const frame = stack[stack.length - 1];
        const children = this.children.get(frame[0]) ?? [];
        if (frame[1] < children.length) {
          const child = children[frame[1]++];
          if (!seen.has(child)) {
            seen.add(child);
            stack.push([child, 0]);
          }
        } else {
          order.push(frame[0]);
          stack.pop();
        }
      }
    }
    seen.clear();
    const cyclic = new Set<string>();
    for (const id of order.reverse()) {
      if (seen.has(id)) continue;
      const component = new Set<string>();
      const stack = [id];
      while (stack.length) {
        const next = stack.pop()!;
        if (seen.has(next)) continue;
        seen.add(next);
        component.add(next);
        for (const parent of this.parents.get(next) ?? []) stack.push(parent);
      }
      if (component.size > 1 || this.children.get(id)?.includes(id)) component.forEach(node => cyclic.add(node));
    }
    this.cachedCycles = cyclic;
    return cyclic;
  }

  canSolve(id: string, solved: ReadonlySet<string>): boolean {
    const parents = this.parents.get(id) ?? [];
    if (!this.byId.has(id)) return false;
    return (
      parents.length === 0 ||
      (this.byId.get(id)?.prerequisiteMode === "any"
        ? parents.some(parent => solved.has(parent))
        : parents.every(parent => solved.has(parent)))
    );
  }

  available(solved: ReadonlySet<string>): string[] {
    return this.nodes.filter(node => !solved.has(node.id) && this.canSolve(node.id, solved)).map(node => node.id);
  }

  /** Revalidate completed work after undo or a graph edit, including OR alternatives. */
  validCompleted(requested: ReadonlySet<string>): Set<string> {
    const completed = new Set<string>();
    const seenParents = new Map<string, number>();
    const queued = new Set<string>();
    const queue = this.nodes
      .filter(node => requested.has(node.id) && !this.parents.get(node.id)?.length)
      .map(node => node.id);
    queue.forEach(id => queued.add(id));
    for (let head = 0; head < queue.length; head++) {
      const id = queue[head];
      completed.add(id);
      for (const child of this.children.get(id) ?? []) {
        const count = (seenParents.get(child) ?? 0) + 1;
        seenParents.set(child, count);
        if (!requested.has(child) || queued.has(child)) continue;
        if (this.byId.get(child)?.prerequisiteMode === "any" || count === this.parents.get(child)?.length) {
          queue.push(child);
          queued.add(child);
        }
      }
    }
    return completed;
  }

  private baseline?: Set<string>;
  private issues?: { nodeId: string; referenceId: string; missing: boolean }[];

  /** A monotone solve sweep. The set's insertion order is a valid playthrough. */
  reachable(excluded?: string) {
    if (!excluded && this.baseline) return this.baseline;
    const requested = new Set(this.byId.keys());
    if (excluded) requested.delete(excluded);
    const reached = this.validCompleted(requested);
    if (!excluded) this.baseline = reached;
    return reached;
  }

  // One bit per mandatory event. Use a linear-memory exclusion sweep for
  // cycles and for graphs where a dense index would exceed 32 MiB.
  private masks?: Map<string, Uint32Array>;
  private guaranteeIndex() {
    if (this.masks) return this.masks;
    const words = Math.ceil(this.nodes.length / 32);
    if (this.nodes.length * words * 4 > 32 * 1024 * 1024 || this.cycleNodes().size) return null;
    const positions = new Map(this.nodes.map((node, i) => [node.id, i]));
    const masks = new Map<string, Uint32Array>();
    const pending = new Map(this.nodes.map(node => [node.id, this.parents.get(node.id)!.length]));
    const queue = this.nodes.filter(node => !pending.get(node.id)).map(node => node.id);
    for (let head = 0; head < queue.length; head++) {
      const current = queue[head];
      const parents = this.parents.get(current)!;
      const bits = new Uint32Array(words);
      const any = this.byId.get(current)?.prerequisiteMode === "any";
      for (let i = 0; i < parents.length; i++) {
        const parent = parents[i];
        const facts = masks.get(parent)!;
        const index = positions.get(parent)!;
        for (let word = 0; word < words; word++) {
          const branch = facts[word] | (word === index >>> 5 ? 1 << (index & 31) : 0);
          bits[word] = any && i > 0 ? bits[word] & branch : bits[word] | branch;
        }
      }
      masks.set(current, bits);
      for (const child of this.children.get(current)!) {
        const remaining = pending.get(child)! - 1;
        pending.set(child, remaining);
        if (!remaining) queue.push(child);
      }
    }
    this.masks = masks;
    return masks;
  }

  private forEachFact(bits: Uint32Array, visit: (id: string) => void) {
    for (let i = 0; i < bits.length; i++) {
      for (let word = bits[i]; word; word &= word - 1) {
        const index = 32 * i + 31 - Math.clz32(word & -word);
        visit(this.nodes[index].id);
      }
    }
  }

  mandatoryCounts() {
    const counts = new Map<string, number>();
    const masks = this.guaranteeIndex();
    if (masks) {
      const increment = (id: string) => {
        counts.set(id, (counts.get(id) ?? 0) + 1);
      };
      for (const bits of masks.values()) this.forEachFact(bits, increment);
    } else {
      for (const id of this.reachable()) {
        if (!this.children.get(id)?.length) continue;
        const count = this.reachable().size - this.reachable(id).size - 1;
        if (count) counts.set(id, count);
      }
    }
    return counts;
  }

  guaranteedAncestors(id: string): Set<string> {
    const cached = this.guaranteedCache.get(id);
    if (cached) return cached;
    if (!this.reachable().has(id)) return new Set();
    const result = new Set<string>();
    const bits = this.guaranteeIndex()?.get(id);
    if (bits) this.forEachFact(bits, ref => result.add(ref));
    else {
      const upstream = this.related(id, "upstream");
      const hasAlternatives = [...upstream, id].some(node => this.byId.get(node)?.prerequisiteMode === "any");
      for (const ref of upstream) if (!hasAlternatives || !this.reachable(ref).has(id)) result.add(ref);
    }
    // Keep only a small number of expanded sets for the inspector.
    if (this.guaranteedCache.size >= 16) this.guaranteedCache.clear();
    this.guaranteedCache.set(id, result);
    return result;
  }

  narrativeIssues() {
    if (this.issues) return this.issues;
    // Many puzzles tend to refer to the same event. One sweep per distinct
    // fact answers every such question without materializing all ancestors.
    const targets = new Map<string, string[]>();
    for (const node of this.nodes)
      for (const ref of node.narrativeReferences ?? []) {
        if (!targets.has(ref)) targets.set(ref, []);
        targets.get(ref)!.push(node.id);
      }
    this.issues = [];
    const masks = targets.size > 1 ? this.guaranteeIndex() : undefined;
    const positions = masks ? new Map(this.nodes.map((node, i) => [node.id, i])) : undefined;
    for (const [referenceId, ids] of targets) {
      const missing = !this.byId.has(referenceId);
      const without = missing || masks ? null : this.reachable(referenceId);
      const index = positions?.get(referenceId);
      for (const nodeId of ids) {
        const guaranteed =
          masks && index !== undefined
            ? masks.get(nodeId)![index >>> 5] & (1 << (index & 31))
            : without && nodeId !== referenceId && this.reachable().has(nodeId) && !without.has(nodeId);
        if (!guaranteed) {
          this.issues.push({ nodeId, referenceId, missing });
        }
      }
    }
    return this.issues;
  }
}
