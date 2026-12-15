import { describe, it, expect } from "vitest";
import { computeTopology, bottlenecks, puzzleImpact } from "../src/analysis";
import { DependencyModel } from "../src/semantics";
import { PlayRules, tokenGroups } from "../src/playthrough";
import type { PuzzleNode, DependencyEdge } from "../src/types";
import { copySelection, instantiateCopy } from "../src/interactions";

function node(id: string, any = false): PuzzleNode {
  return {
    id,
    title: id,
    kind: "puzzle",
    color: "#222222",
    note: "",
    x: 50,
    y: 50,
    width: 216,
    height: 120,
    prerequisiteMode: any ? "any" : "all",
  };
}

function edge(from: string, to: string, consumesToken = false, label = "Key"): DependencyEdge {
  return { id: from + "-" + to, from, to, consumesToken, label, tokenType: "item" };
}

describe("structural analysis", () => {
  it("keeps a cycle with an alternative entrance solvable and separates a locked cycle", () => {
    const nodes = [node("root"), node("gate", true), node("exit"), node("a"), node("b")];
    const edges = [edge("root", "gate"), edge("gate", "exit"), edge("exit", "gate"), edge("a", "b"), edge("b", "a")];
    const model = new DependencyModel(nodes, edges);
    const topology = computeTopology(nodes, model);
    expect(topology.hasCycle).toBe(true);
    expect(topology.unreachable.map(n => n.id)).toEqual(["a", "b"]);
    expect(topology.layerByNode.get("exit")).toBe(2);
    expect(model.guaranteedAncestors("gate")).toEqual(new Set(["root"]));
    expect(bottlenecks(model)).toEqual([
      { id: "root", count: 2 },
      { id: "gate", count: 1 },
    ]);
    expect(puzzleImpact(model, "root").blocked).toEqual(["gate", "exit"]);
  });

  it("matches individual exclusion sweeps across AND and OR gates and 32-bit boundaries", () => {
    const nodes = Array.from({ length: 99 }, (_, i) => ({
      ...node(String(i), i % 4 === 1),
      narrativeReferences: ["0", "31", "32", "63", "64", "unknown"],
    }));
    const edges = nodes
      .slice(1)
      .flatMap(({ id }, i) => [edge(String(i), id), ...(i > 3 && i % 3 === 0 ? [edge(String(i - 3), id)] : [])]);
    const model = new DependencyModel(nodes, edges);
    const counts = model.mandatoryCounts();
    const issues = model.narrativeIssues();
    for (const { id } of nodes) {
      const remaining = model.reachable(id);
      expect(counts.get(id) ?? 0).toBe(nodes.length - 1 - remaining.size);
      for (const target of nodes) {
        const required = id !== target.id && !remaining.has(target.id);
        expect(model.guaranteedAncestors(target.id).has(id)).toBe(required);
        if (target.narrativeReferences.includes(id)) {
          expect(issues.some(issue => issue.nodeId === target.id && issue.referenceId === id)).toBe(!required);
        }
      }
    }
    expect(issues.filter(issue => issue.missing)).toHaveLength(nodes.length);
  });

  it("shows a real counterexample that avoids the assumed fact", () => {
    const nodes = [node("root"), node("a"), node("b"), node("gate", true), node("reward")];
    const edges = [edge("root", "a"), edge("root", "b"), edge("a", "gate"), edge("b", "gate"), edge("gate", "reward")];
    const model = new DependencyModel(nodes, edges);
    const rules = new PlayRules(model, edges);
    expect(puzzleImpact(model, "a")).toEqual({ blocked: [], alternatives: ["gate", "reward"] });
    expect(rules.counterexample("reward", "a")).toEqual(["root", "b", "gate", "reward"]);
    expect(rules.counterexample("reward", "root")).toBeNull();
  });
});

describe("resource-aware playthroughs", () => {
  it("tracks identical labels separately by producer and type, with independent unlabeled edges", () => {
    const edges = [
      edge("A", "B", true),
      edge("A", "C"),
      edge("X", "C"),
      { ...edge("A", "D"), tokenType: "fact" as const },
      edge("A", "E", true, ""),
      edge("A", "F", false, ""),
    ];
    expect(tokenGroups(edges).map(group => group.length)).toEqual([2, 1, 1, 1, 1]);
    const nodes = ["A", "B", "C", "D", "E", "F", "X"].map(id => node(id));
    const rules = new PlayRules(new DependencyModel(nodes, edges), edges);
    const state = rules.replay(new Set(["A", "X", "B", "E"]));
    expect(state.available()).toEqual(["D", "F"]);
    expect(rules.replay(new Set(["A", "X"])).canSolve("C")).toBe(true);
  });

  it("reports both a successful and a stranded run for a consumable used in the wrong order", () => {
    const nodes = [node("A"), node("B"), { ...node("C"), kind: "reward" as const }];
    const edges = [edge("A", "B", true), edge("A", "C")];
    const rules = new PlayRules(new DependencyModel(nodes, edges), edges);
    const stranded = rules.sample(nodes, 1, () => 0);
    expect(stranded.stalled).toEqual(["A", "B"]);
    expect(stranded.blocked.get("C")).toBe(1);
    expect(stranded.rewards[0].reached).toBe(0);
    const success = rules.sample(nodes, 2, () => 0.99);
    expect(success.complete).toBe(2);
    expect(success.rewards[0]).toMatchObject({ first: 2, last: 2, reached: 2 });
    expect(success.peak).toBe(2);
  });

  it("re-enables an OR gate when a later alternative replaces a spent item", () => {
    const nodes = [node("A"), node("B"), node("C", true), node("D")];
    const edges = [edge("A", "B", true), edge("A", "C"), edge("A", "D", false, "Token"), edge("D", "C")];
    const rules = new PlayRules(new DependencyModel(nodes, edges), edges);
    expect(rules.sample(nodes, 1, () => 0).complete).toBe(1);
  });

  it("prefers a reusable alternative and never consumes every OR input", () => {
    const nodes = [node("A"), node("B"), node("C", true), node("D")];
    const edges = [edge("A", "C", true), edge("B", "C"), edge("A", "D")];
    const rules = new PlayRules(new DependencyModel(nodes, edges), edges);
    expect(rules.replay(new Set(["A", "B", "C"])).canSolve("D")).toBe(true);
    expect(rules.replay(new Set(["A", "C", "B"])).canSolve("D")).toBe(false);
  });
});

it("copies complete groups and translates waypoints without linking an unrelated tab's facts", () => {
  const a = { ...node("A"), narrativeReferences: ["external"] };
  const b = node("B");
  const link = {
    ...edge("A", "B"),
    manualRoute: [
      { x: 0, y: 0 },
      { x: 32, y: 32 },
    ],
  };
  const tab = {
    id: "first",
    nodes: [a, b],
    edges: [link],
    groups: [{ id: "group", name: "Group", color: "#ffffff", nodeIds: ["A", "B"], hidden: false }],
    references: [],
    name: "First",
    description: "",
    world: { width: 1200, height: 800 },
  };
  const selection = copySelection(tab, new Set(["A", "B"]));
  const copy = instantiateCopy(selection, { ...tab, id: "second" });
  expect(copy.nodes[0].narrativeReferences).toEqual([]);
  expect(copy.groups[0].nodeIds).toEqual(copy.nodes.map(n => n.id));
  expect(copy.edges[0].manualRoute![0]).toEqual({ x: 48, y: 48 });
  expect(link.manualRoute[0]).toEqual({ x: 0, y: 0 });
});
