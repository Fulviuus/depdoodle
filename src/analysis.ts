import type { PuzzleNode, Topology, GraphAnalysis } from "./types";
import { compareNodesByPosition } from "./common";
import type { DependencyModel } from "./semantics";

/** Process one frontier at a time. OR gates become available as soon as the
 * first alternative is solved, even when another belongs to a cycle. */
export function computeTopology(nodes: PuzzleNode[], model: DependencyModel): Topology {
  const index = new Map(nodes.map(node => [node.id, node]));
  const pending = new Map(
    nodes.map(node => [
      node.id,
      node.prerequisiteMode === "any"
        ? Math.min(1, model.parents.get(node.id)!.length)
        : model.parents.get(node.id)!.length,
    ]),
  );
  let ready = nodes.filter(node => pending.get(node.id) === 0);
  const layers: PuzzleNode[][] = [];
  const layerByNode = new Map<string, number>();
  while (ready.length) {
    const next: PuzzleNode[] = [];
    for (const node of ready) {
      layerByNode.set(node.id, layers.length);
      for (const child of model.children.get(node.id)!) {
        const count = pending.get(child)! - 1;
        pending.set(child, count);
        if (!count) next.push(index.get(child)!);
      }
    }
    layers.push(ready.sort(compareNodesByPosition));
    ready = next;
  }
  return {
    hasCycle: model.cycleNodes().size > 0,
    order: layers.flat(),
    layers,
    layerByNode,
    unreachable: nodes.filter(node => !layerByNode.has(node.id)),
  };
}

export function puzzleImpact(model: DependencyModel, id: string) {
  const reachable = model.reachable();
  const remaining = model.reachable(id);
  const blocked = [...reachable].filter(other => other !== id && !remaining.has(other));
  const alternatives = [...model.related(id, "downstream")].filter(other => remaining.has(other));
  return { blocked, alternatives };
}

export function bottlenecks(model: DependencyModel) {
  return [...model.mandatoryCounts()].map(([id, count]) => ({ id, count })).sort((a, b) => b.count - a.count);
}

export function analyzeStructure(
  nodes: PuzzleNode[],
  topology: Topology,
  model: DependencyModel,
  routingError: string | null,
): GraphAnalysis {
  const roots = nodes.filter(node => model.parents.get(node.id)!.length === 0);
  const leaves = nodes.filter(node => model.children.get(node.id)!.length === 0);
  const bottlenecks = nodes.filter(node => model.parents.get(node.id)!.length >= 2);
  const warnings: string[] = [];
  const maxLayerWidth = topology.layers.reduce((max, layer) => Math.max(max, layer.length), 0);
  const danglingLeaves = leaves.filter(node => node.kind !== "reward");

  if (topology.unreachable.length) warnings.push(`Unreachable puzzles · ${topology.unreachable.length}`);
  if (topology.hasCycle) {
    warnings.push("Cycle detected. Puzzle dependency charts should normally be acyclic.");
  }

  if (roots.length === 0 && nodes.length > 0) {
    warnings.push("No root nodes. The player may have no starting puzzle.");
  }

  if (danglingLeaves.length > 0) {
    warnings.push(`Non-reward leaves: ${danglingLeaves.map(node => node.title).join(", ")}.`);
  }

  if (maxLayerWidth > 5) {
    warnings.push(`Layer width ${maxLayerWidth} may create heavy authoring and test debt.`);
  }

  if (bottlenecks.length === 0 && nodes.length > 3) {
    warnings.push("No closers yet. Consider where branches intentionally collapse.");
  }

  if (routingError) {
    warnings.push(`Connection routing error: ${routingError}`);
  }

  return {
    roots,
    leaves,
    bottlenecks,
    warnings,
    topology,
    maxLayerWidth,
  };
}

export function criticalPath(analysis: GraphAnalysis, model: DependencyModel) {
  if (analysis.topology.hasCycle) return [];
  const { layers, layerByNode } = analysis.topology;
  const path: PuzzleNode[] = [];
  let current = layers[layers.length - 1]?.[0];
  // Every chosen parent is exactly one layer earlier. For OR nodes, later
  // alternatives cannot be the cause of the earliest available step.
  for (let layer = layers.length - 1; layer >= 0; layer--) {
    path.push(current);
    if (!layer) break;
    const parents = model.parents.get(current.id)!;
    const id = parents.find(parent => layerByNode.get(parent) === layer - 1)!;
    current = layers[layer - 1].find(node => node.id === id)!;
  }
  return path.reverse();
}

export function pacingNotes(
  analysis: GraphAnalysis,
  widestLayer: number,
  criticalPath: PuzzleNode[],
  nonRewardLeaves: PuzzleNode[],
) {
  const notes: string[] = [];

  if (analysis.topology.unreachable.length) {
    notes.push("Unreachable puzzles appear separately and do not count toward branch width.");
  }
  if (!analysis.topology.order.length) return notes;
  if (analysis.maxLayerWidth <= 1 && analysis.topology.order.length > 2) {
    notes.push(
      "Mostly linear structure: one stuck puzzle can stop the player cold unless the intent is a tight sequence.",
    );
  } else if (analysis.maxLayerWidth > 5) {
    notes.push(
      `Layer ${widestLayer} is broad: freedom is high, but dialogue, hints, state tracking, and QA combinations get expensive.`,
    );
  } else {
    notes.push("Layer width is in a manageable range for parallel adventure-game work.");
  }

  if (analysis.bottlenecks.length > 0) {
    notes.push(
      "Closers are narrative resync points: they are good places to retire inventory, move acts, or safely reference prior events.",
    );
  } else if (analysis.topology.order.length > 3) {
    notes.push("No closers yet: the chart may need a milestone where parallel threads intentionally collapse.");
  }

  if (criticalPath.length > 4) {
    notes.push(
      `Longest chain has ${criticalPath.length} steps: check whether that stretch offers enough side work while players are stuck.`,
    );
  }

  if (nonRewardLeaves.length > 0) {
    notes.push("Loose leaves should usually become rewards, optional content, or feed another puzzle.");
  }

  return notes;
}

export function layerPressureLabel(width: number) {
  if (width <= 1) {
    return "linear";
  }

  if (width <= 3) {
    return "focused";
  }

  if (width <= 5) {
    return "broad";
  }

  return "heavy";
}

export function criticalPathLabel(path: PuzzleNode[]) {
  if (path.length === 0) {
    return "none";
  }

  if (path.length === 1) {
    return path[0].title;
  }

  return `${path[0].title} -> ${path[path.length - 1].title}`;
}
