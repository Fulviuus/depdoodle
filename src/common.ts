import type { NodeKind, PuzzleNode, DependencyEdge, PuzzleGroup } from "./types";
export const SNAP_GRID_SIZE = 24;
export const DEFAULT_NODE_WIDTH = SNAP_GRID_SIZE * 9;
export const DEFAULT_NODE_HEIGHT = SNAP_GRID_SIZE * 5;
export const MIN_NODE_WIDTH = 160;
export const MIN_NODE_HEIGHT = 84;
export const MAX_NODE_WIDTH = 1600;
export const MAX_NODE_HEIGHT = 1200;

export const EMPTY_GRAPH_WORLD = { width: 1680, height: 1040 };

export function defaultNodeColor(kind: NodeKind) {
  const colors: Record<NodeKind, string> = {
    puzzle: "#549aa3",
    gate: "#c18b2c",
    reward: "#7f6699",
  };

  return colors[kind];
}

export function defaultGroupColor(serial = 1) {
  const colors = ["#006a6a", "#6c5d8f", "#8c5a00", "#7a4d7c", "#2f6b3f", "#8a4b3e"];

  return colors[(Math.max(1, serial) - 1) % colors.length];
}

export function nodeColor(node: PuzzleNode) {
  return sanitizeColor(node.color || defaultNodeColor(node.kind));
}

export function groupColor(group: PuzzleGroup) {
  return sanitizeColor(group.color || defaultGroupColor(1));
}

export function sanitizeColor(value: string) {
  return /^#[0-9a-f]{6}$/i.test(value) ? value : "#549aa3";
}

export function labelForKind(kind: NodeKind) {
  const labels: Record<NodeKind, string> = {
    puzzle: "Puzzle",
    gate: "Gate",
    reward: "Reward",
  };

  return labels[kind];
}

export function labelForToken(token: DependencyEdge["tokenType"]) {
  const labels: Record<DependencyEdge["tokenType"], string> = {
    item: "Item",
    access: "Access",
    fact: "Fact",
    state: "State",
    permission: "Permission",
  };

  return labels[token];
}

export function compareNodesByPosition(a: PuzzleNode, b: PuzzleNode) {
  if (a.x === b.x) {
    return a.y - b.y;
  }

  return a.x - b.x;
}

export function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

// Reduce-based min/max. Spreading a large array into Math.min/Math.max
// (`Math.max(...points)`) throws a RangeError once the argument count gets big,
// so these are used on any array whose length scales with the graph size. The
// fallback is returned only for an empty array; otherwise the accumulator is
// seeded from the first element so a real extremum is always found.
export function maxOf(values: number[], fallback: number) {
  if (values.length === 0) {
    return fallback;
  }

  let result = values[0];

  for (let index = 1; index < values.length; index += 1) {
    if (values[index] > result) {
      result = values[index];
    }
  }

  return result;
}

export function minOf(values: number[], fallback: number) {
  if (values.length === 0) {
    return fallback;
  }

  let result = values[0];

  for (let index = 1; index < values.length; index += 1) {
    if (values[index] < result) {
      result = values[index];
    }
  }

  return result;
}

export function round(value: number) {
  return Math.round(value * 10) / 10;
}

export function roundZoom(value: number) {
  return Math.round(value * 100) / 100;
}

export function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export function escapeAttribute(value: string) {
  return escapeHtml(value).replace(/`/g, "&#096;");
}
