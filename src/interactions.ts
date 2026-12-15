import { translatePoint } from "./routing";
import type { NodeResizeCorner, DependencyEdge, PuzzleNode, GraphTab, Point, Rect } from "./types";
import {
  SNAP_GRID_SIZE,
  MIN_NODE_WIDTH,
  MIN_NODE_HEIGHT,
  MAX_NODE_WIDTH,
  MAX_NODE_HEIGHT,
  clamp,
  maxOf,
  minOf,
} from "./common";
export function rectFromPoints(start: Point, end: Point): Rect {
  return {
    left: Math.min(start.x, end.x),
    top: Math.min(start.y, end.y),
    right: Math.max(start.x, end.x),
    bottom: Math.max(start.y, end.y),
  };
}

export function rectsIntersect(a: Rect, b: Rect) {
  return a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top;
}

export function nodeResizeCornerLabel(corner: NodeResizeCorner) {
  return { nw: "top-left", ne: "top-right", sw: "bottom-left", se: "bottom-right" }[corner];
}

export function resizedNodeBounds(
  snapToGrid: boolean,
  origin: Pick<PuzzleNode, "x" | "y" | "width" | "height">,
  corner: NodeResizeCorner,
  delta: Point,
) {
  const snap = (value: number) => (snapToGrid ? snapCoordinate(value) : value);
  const right = origin.x + origin.width,
    bottom = origin.y + origin.height;
  const west = corner.endsWith("w"),
    north = corner.startsWith("n");
  // Clamp the dragged corner, keeping the diagonally opposite corner anchored.
  const x =
    west && delta.x !== 0
      ? clamp(snap(origin.x + delta.x), Math.max(0, right - MAX_NODE_WIDTH), right - MIN_NODE_WIDTH)
      : origin.x;
  const y =
    north && delta.y !== 0
      ? clamp(snap(origin.y + delta.y), Math.max(0, bottom - MAX_NODE_HEIGHT), bottom - MIN_NODE_HEIGHT)
      : origin.y;
  return {
    x,
    y,
    width: west
      ? right - x
      : delta.x === 0
        ? origin.width
        : clamp(snap(right + delta.x) - x, MIN_NODE_WIDTH, MAX_NODE_WIDTH),
    height: north
      ? bottom - y
      : delta.y === 0
        ? origin.height
        : clamp(snap(bottom + delta.y) - y, MIN_NODE_HEIGHT, MAX_NODE_HEIGHT),
  };
}

export function clampGroupDragDelta(
  world: GraphTab["world"],
  delta: Point,
  positions: Array<{ x: number; y: number; width: number; height: number }>,
): Point {
  if (positions.length === 0) {
    return delta;
  }

  const minDeltaX = maxOf(
    positions.map(position => 30 - position.x),
    Number.NEGATIVE_INFINITY,
  );
  const maxDeltaX = minOf(
    positions.map(position => world.width - Math.max(250, position.width + 40) - position.x),
    Number.POSITIVE_INFINITY,
  );
  const minDeltaY = maxOf(
    positions.map(position => 42 - position.y),
    Number.NEGATIVE_INFINITY,
  );
  const maxDeltaY = minOf(
    positions.map(position => world.height - Math.max(150, position.height + 32) - position.y),
    Number.POSITIVE_INFINITY,
  );

  return {
    x: clamp(delta.x, minDeltaX, maxDeltaX),
    y: clamp(delta.y, minDeltaY, maxDeltaY),
  };
}

export function snapCoordinate(value: number) {
  return Math.round(value / SNAP_GRID_SIZE) * SNAP_GRID_SIZE;
}

export function snapCoordinateWithin(value: number, min: number, max: number) {
  const snapped = snapCoordinate(clamp(value, min, max));

  if (snapped < min) {
    return Math.ceil(min / SNAP_GRID_SIZE) * SNAP_GRID_SIZE;
  }

  if (snapped > max) {
    return Math.floor(max / SNAP_GRID_SIZE) * SNAP_GRID_SIZE;
  }

  return snapped;
}

export type SelectionCopy = Pick<GraphTab, "nodes" | "edges" | "groups" | "id">;

export function copySelection(tab: GraphTab, ids: Set<string>): SelectionCopy {
  return {
    id: tab.id,
    nodes: tab.nodes.filter(node => ids.has(node.id)),
    edges: tab.edges.filter(edge => ids.has(edge.from) && ids.has(edge.to)),
    groups: tab.groups.filter(group => group.nodeIds.every(id => ids.has(id))),
  };
}

export function instantiateCopy(source: SelectionCopy, target: GraphTab) {
  const ids = new Map(source.nodes.map(node => [node.id, "node-" + crypto.randomUUID()]));
  const offset = SNAP_GRID_SIZE * 2;
  let delta = offset;
  const occupied = new Set(target.nodes.map(node => node.x + "," + node.y));
  while (source.nodes.some(node => occupied.has(node.x + delta + "," + (node.y + delta)))) delta += offset;
  const move = ({ x, y }: Point) => ({ x: x + delta, y: y + delta });
  const nodes = source.nodes.map(node => ({
    ...node,
    ...move(node),
    id: ids.get(node.id)!,
    narrativeReferences: node.narrativeReferences?.flatMap(ref => {
      const replacement = ids.get(ref);
      if (replacement) return [replacement];
      // IDs are tab-local. Never bind an external fact to an unrelated puzzle.
      return source.id === target.id ? [ref] : [];
    }),
  }));
  const edges = source.edges.map(edge => ({
    ...edge,
    id: "edge-" + crypto.randomUUID(),
    from: ids.get(edge.from)!,
    to: ids.get(edge.to)!,
    manualRoute: edge.manualRoute?.map(move),
    automaticRoute: undefined,
  }));
  const groups = source.groups.map(group => ({
    ...group,
    id: "group-" + crypto.randomUUID(),
    hidden: false,
    nodeIds: group.nodeIds.map(id => ids.get(id)!),
  }));
  return { nodes, edges, groups };
}

export function moveSelection(nodes: PuzzleNode[], edges: DependencyEdge[], positions: Map<string, Point>) {
  const deltas = new Map<string, Point>();
  nodes = nodes.map(node => {
    const position = positions.get(node.id);
    if (!position || (node.x === position.x && node.y === position.y)) return node;
    deltas.set(node.id, { x: position.x - node.x, y: position.y - node.y });
    return { ...node, ...position };
  });
  if (!deltas.size) return null;
  // Hand-edited bends inside a moved section travel with that section too.
  // Connections to stationary nodes retain their intentional manual bends.
  edges = edges.map(edge => {
    const from = deltas.get(edge.from),
      to = deltas.get(edge.to);
    if (!edge.manualRoute || !from || !to || from.x !== to.x || from.y !== to.y) return edge;
    return { ...edge, manualRoute: edge.manualRoute.map(point => translatePoint(point, from)) };
  });
  return { nodes, edges };
}
