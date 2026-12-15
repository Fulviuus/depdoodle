import type {
  PuzzleNode,
  DependencyEdge,
  Point,
  Rect,
  EdgeSegmentOrientation,
  RoutedNodeLayout,
  RoutedEdgeLayout,
  RoutedLayout,
} from "./types";
import { EMPTY_GRAPH_WORLD, clamp, maxOf, minOf, round } from "./common";
import { loadLayoutEngine, type D2LayoutEngine, type LayoutGeometry } from "./layout-engine";
import { RectangleIndex } from "./spatial-index";

type EdgeLookup = (id: string) => DependencyEdge | undefined;

const EDGE_LABEL_MIN_WIDTH = 68;
const EDGE_LABEL_MAX_WIDTH = 320;
const EDGE_LABEL_HEIGHT = 24;
const EDGE_LABEL_HORIZONTAL_PADDING = 24;
const EDGE_LABEL_CLEARANCE = 10;
const EDGE_ROUTE_CLEARANCE = 8;

let edgeLabelMeasureContext: CanvasRenderingContext2D | null = null;

export function anchorPointForNode(node: PuzzleNode, neighbor: Point): Point {
  const left = node.x;
  const right = node.x + node.width;
  const top = node.y;
  const bottom = node.y + node.height;
  const centerX = node.x + node.width / 2;
  const centerY = node.y + node.height / 2;
  const dx = neighbor.x - centerX;
  const dy = neighbor.y - centerY;
  const horizontalWeight = Math.abs(dx) / Math.max(node.width, 1);
  const verticalWeight = Math.abs(dy) / Math.max(node.height, 1);
  const inset = 16;

  if (horizontalWeight >= verticalWeight) {
    return {
      x: dx >= 0 ? right : left,
      y: clamp(neighbor.y, top + inset, bottom - inset),
    };
  }

  return {
    x: clamp(neighbor.x, left + inset, right - inset),
    y: dy >= 0 ? bottom : top,
  };
}

export function arrowForRoute(points: Point[]) {
  const end = points[points.length - 1];

  if (!end) {
    return [];
  }

  for (let index = points.length - 2; index >= 0; index -= 1) {
    const start = points[index];

    if (start && distanceBetween(start, end) > 0.1) {
      return arrowForLine(start, end);
    }
  }

  return [];
}

export function orthogonalizeEndpointSegments(points: Point[], from: PuzzleNode, to: PuzzleNode) {
  if (points.length < 2) {
    return points;
  }

  const result = points.map(point => ({ ...point }));
  const first = result[0];
  const second = result[1];

  if (first && second && !isOrthogonalSegment(first, second)) {
    result.splice(1, 0, bendPointForNodeAnchor(first, second, from));
  }

  const last = result[result.length - 1];
  const penultimate = result[result.length - 2];

  if (last && penultimate && !isOrthogonalSegment(penultimate, last)) {
    result.splice(result.length - 1, 0, bendPointForNodeAnchor(last, penultimate, to));
  }

  return result;
}

export function isOrthogonalSegment(start: Point, end: Point) {
  return Math.abs(start.x - end.x) < 0.1 || Math.abs(start.y - end.y) < 0.1;
}

function bendPointForNodeAnchor(anchor: Point, neighbor: Point, node: PuzzleNode): Point {
  const side = nodeAnchorSide(node, anchor);

  return side === "left" || side === "right" ? { x: neighbor.x, y: anchor.y } : { x: anchor.x, y: neighbor.y };
}

function nodeAnchorSide(node: PuzzleNode, anchor: Point) {
  const leftDistance = Math.abs(anchor.x - node.x);
  const rightDistance = Math.abs(anchor.x - (node.x + node.width));
  const topDistance = Math.abs(anchor.y - node.y);
  const bottomDistance = Math.abs(anchor.y - (node.y + node.height));
  const smallest = Math.min(leftDistance, rightDistance, topDistance, bottomDistance);

  if (smallest === leftDistance) {
    return "left";
  }

  if (smallest === rightDistance) {
    return "right";
  }

  if (smallest === topDistance) {
    return "top";
  }

  return "bottom";
}

export function arrowForLine(start: Point, end: Point) {
  const angle = Math.atan2(end.y - start.y, end.x - start.x);
  const size = 12;
  const wing = 5.4;
  const back = {
    x: end.x - Math.cos(angle) * size,
    y: end.y - Math.sin(angle) * size,
  };
  const perpendicular = angle + Math.PI / 2;

  return [
    end,
    {
      x: back.x + Math.cos(perpendicular) * wing,
      y: back.y + Math.sin(perpendicular) * wing,
    },
    {
      x: back.x - Math.cos(perpendicular) * wing,
      y: back.y - Math.sin(perpendicular) * wing,
    },
  ];
}

export function pathPointsFromSvgPath(path: string) {
  const values = path.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  const points: Point[] = [];

  for (let index = 0; index + 1 < values.length; index += 2) {
    points.push({ x: values[index], y: values[index + 1] });
  }

  return points;
}

export function manhattanizeRoutePoints(points: Point[]) {
  if (points.length < 2) {
    return points;
  }

  const result: Point[] = [{ ...points[0] }];

  for (const point of points.slice(1)) {
    const previous = result[result.length - 1];

    if (!previous) {
      result.push({ ...point });
      continue;
    }

    if (!isOrthogonalSegment(previous, point)) {
      const beforePrevious = result[result.length - 2];
      result.push(bendPointForSegment(previous, point, beforePrevious));
    }

    result.push({ ...point });
  }

  return result;
}

function bendPointForSegment(start: Point, end: Point, previous?: Point) {
  const previousOrientation = previous ? segmentOrientation(previous, start) : null;

  if (previousOrientation === "vertical") {
    return { x: start.x, y: end.y };
  }

  if (previousOrientation === "horizontal") {
    return { x: end.x, y: start.y };
  }

  return Math.abs(end.x - start.x) >= Math.abs(end.y - start.y) ? { x: end.x, y: start.y } : { x: start.x, y: end.y };
}

export function simplifyRoutePoints(points: Point[]) {
  let simplified = compactRoutePoints(points);
  let changed = true;

  while (changed) {
    changed = false;

    for (let index = 1; index < simplified.length - 1; index += 1) {
      const previous = simplified[index - 1];
      const point = simplified[index];
      const next = simplified[index + 1];

      if (areCollinear(previous, point, next)) {
        simplified = [...simplified.slice(0, index), ...simplified.slice(index + 1)];
        changed = true;
        break;
      }
    }
  }

  return compactRoutePoints(simplified);
}

function areCollinear(a: Point, b: Point, c: Point) {
  return (
    (Math.abs(a.x - b.x) < 0.1 && Math.abs(b.x - c.x) < 0.1) || (Math.abs(a.y - b.y) < 0.1 && Math.abs(b.y - c.y) < 0.1)
  );
}

export function segmentOrientation(start: Point, end: Point): EdgeSegmentOrientation {
  const deltaX = Math.abs(end.x - start.x);
  const deltaY = Math.abs(end.y - start.y);

  if (deltaX < 1 && deltaY < 1) {
    return "free";
  }

  return deltaX >= deltaY ? "horizontal" : "vertical";
}

export function nearestRouteSegmentIndex(point: Point, points: Point[]) {
  if (points.length < 2) {
    return null;
  }

  let bestIndex = 0;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (let index = 0; index < points.length - 1; index += 1) {
    const distance = distanceToSegment(point, points[index], points[index + 1]);

    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = index;
    }
  }

  return bestIndex;
}

export function nearestPolylinePosition(point: Point, points: Point[]) {
  const totalLength = polylineLength(points);

  if (totalLength === 0) {
    return 0.5;
  }

  let bestDistance = Number.POSITIVE_INFINITY;
  let bestDistanceAlongPath = 0;
  let travelled = 0;

  for (let index = 0; index < points.length - 1; index += 1) {
    const start = points[index];
    const end = points[index + 1];
    const segmentLength = distanceBetween(start, end);

    if (segmentLength === 0) {
      continue;
    }

    const projection = projectedPointOnSegment(point, start, end);
    const distance = distanceBetween(point, projection.point);

    if (distance < bestDistance) {
      bestDistance = distance;
      bestDistanceAlongPath = travelled + segmentLength * projection.t;
    }

    travelled += segmentLength;
  }

  return clamp(bestDistanceAlongPath / totalLength, 0, 1);
}

export function pointAtPolylinePosition(points: Point[], position: number): Point {
  if (points.length === 0) {
    return { x: 0, y: 0 };
  }

  if (points.length === 1) {
    return points[0];
  }

  const totalLength = polylineLength(points);

  if (totalLength === 0) {
    return midpoint(points);
  }

  const targetDistance = clamp(position, 0, 1) * totalLength;
  let travelled = 0;

  for (let index = 0; index < points.length - 1; index += 1) {
    const start = points[index];
    const end = points[index + 1];
    const segmentLength = distanceBetween(start, end);

    if (segmentLength === 0) {
      continue;
    }

    if (travelled + segmentLength >= targetDistance) {
      const t = (targetDistance - travelled) / segmentLength;

      return {
        x: start.x + (end.x - start.x) * t,
        y: start.y + (end.y - start.y) * t,
      };
    }

    travelled += segmentLength;
  }

  return points[points.length - 1];
}

function polylineLength(points: Point[]) {
  let length = 0;

  for (let index = 0; index < points.length - 1; index += 1) {
    length += distanceBetween(points[index], points[index + 1]);
  }

  return length;
}

function distanceToSegment(point: Point, start: Point, end: Point) {
  return distanceBetween(point, projectedPointOnSegment(point, start, end).point);
}

function projectedPointOnSegment(point: Point, start: Point, end: Point) {
  const deltaX = end.x - start.x;
  const deltaY = end.y - start.y;
  const lengthSquared = deltaX * deltaX + deltaY * deltaY;

  if (lengthSquared === 0) {
    return { point: start, t: 0 };
  }

  const t = clamp(((point.x - start.x) * deltaX + (point.y - start.y) * deltaY) / lengthSquared, 0, 1);

  return {
    point: {
      x: start.x + deltaX * t,
      y: start.y + deltaY * t,
    },
    t,
  };
}

export function compactRoutePoints(points: Point[]) {
  const compacted: Point[] = [];

  for (const point of points) {
    const previous = compacted[compacted.length - 1];

    if (!previous || distanceBetween(previous, point) > 0.1) {
      compacted.push(point);
    }
  }

  return compacted;
}

export function measureEdgeLabel(label: string) {
  if (!edgeLabelMeasureContext) {
    edgeLabelMeasureContext = document.createElement("canvas").getContext("2d");
  }

  const fallbackWidth = label.length * 7.2;
  let textWidth = fallbackWidth;

  if (edgeLabelMeasureContext) {
    edgeLabelMeasureContext.font =
      '12px Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    textWidth = edgeLabelMeasureContext.measureText(label).width;
  }

  return {
    width: clamp(Math.ceil(textWidth + EDGE_LABEL_HORIZONTAL_PADDING), EDGE_LABEL_MIN_WIDTH, EDGE_LABEL_MAX_WIDTH),
    height: EDGE_LABEL_HEIGHT,
  };
}

export function decorateRoutedLayout(geometry: LayoutGeometry, getEdge: EdgeLookup): RoutedLayout {
  const parsedNodes = new Map<string, RoutedNodeLayout>();
  const parsedEdges = new Map<string, RoutedEdgeLayout>();
  const edgeGeometries: Array<{ edgeId: string; pathPoints: Point[]; arrowPoints: Point[]; labelPoint: Point }> = [];
  geometry.nodes.forEach(node =>
    parsedNodes.set(node.id, {
      ...node,
      center: { x: node.x + node.width / 2, y: node.y + node.height / 2 },
    }),
  );
  geometry.edges.forEach((points, edgeId) => {
    const pathPoints = compactRoutePoints(points);
    edgeGeometries.push({
      edgeId,
      pathPoints,
      arrowPoints: arrowForRoute(pathPoints),
      labelPoint: pointAtPolylinePosition(pathPoints, 0.5),
    });
  });
  const nodeObstacles = new RectangleIndex<{ rect: Rect }>();
  parsedNodes.forEach(node =>
    nodeObstacles.add({
      rect: inflateRect({ left: node.x, top: node.y, right: node.x + node.width, bottom: node.y + node.height }, 10),
    }),
  );
  const labelObstacles = new RectangleIndex<{ rect: Rect }>();
  const obstacleIndex = new RectangleIndex<{ edgeId: string; rect: Rect }>();
  edgeGeometries.forEach(geometry =>
    edgePathObstacleRects(geometry.pathPoints).forEach(rect => obstacleIndex.add({ edgeId: geometry.edgeId, rect })),
  );
  for (const geometry of edgeGeometries) {
    const source = getEdge(geometry.edgeId);
    const label = source?.label.trim() ?? "";
    const bounds = inflateRect(
      {
        left: minOf(
          geometry.pathPoints.map(p => p.x),
          0,
        ),
        top: minOf(
          geometry.pathPoints.map(p => p.y),
          0,
        ),
        right: maxOf(
          geometry.pathPoints.map(p => p.x),
          0,
        ),
        bottom: maxOf(
          geometry.pathPoints.map(p => p.y),
          0,
        ),
      },
      EDGE_LABEL_MAX_WIDTH,
    );
    const otherEdgeObstacleRects = label
      ? obstacleIndex
          .query(bounds)
          .filter(item => item.edgeId !== geometry.edgeId)
          .map(item => item.rect)
      : [];
    const labelPoint = fitLabelPoint(
      label,
      geometry.labelPoint,
      geometry.pathPoints,
      label ? nodeObstacles.query(bounds).map(item => item.rect) : [],
      otherEdgeObstacleRects,
      label ? labelObstacles.query(bounds).map(item => item.rect) : [],
    );
    if (label) {
      labelObstacles.add({ rect: inflateRect(labelRect(labelPoint, measureEdgeLabel(label)), EDGE_LABEL_CLEARANCE) });
    }

    parsedEdges.set(geometry.edgeId, {
      path: orthogonalPath(geometry.pathPoints),
      arrowPoints: geometry.arrowPoints,
      labelX: labelPoint.x,
      labelY: labelPoint.y,
    });
  }

  return {
    ...measureWorldSize(getEdge, parsedNodes, parsedEdges),
    nodes: parsedNodes,
    edges: parsedEdges,
  };
}

function fitLabelPoint(
  label: string,
  defaultPoint: Point,
  pathPoints: Point[],
  nodeRects: Rect[],
  edgeObstacleRects: Rect[],
  placedLabelRects: Rect[],
) {
  if (!label) {
    return defaultPoint;
  }

  const labelMetrics = measureEdgeLabel(label);
  const pathCandidates = labelPathCandidates(pathPoints);
  const anchorPoint = midpoint(pathCandidates);

  return (
    labelCandidates(defaultPoint, pathCandidates)
      .map(point => ({
        point,
        score: labelPlacementScore(
          point,
          labelMetrics,
          anchorPoint,
          pathCandidates,
          nodeRects,
          edgeObstacleRects,
          placedLabelRects,
        ),
        distance: distanceBetween(point, anchorPoint),
      }))
      .sort((a, b) => a.score - b.score || a.distance - b.distance)[0]?.point ?? defaultPoint
  );
}

export function labelPathCandidates(pathPoints: Point[]) {
  const candidates = [midpoint(pathPoints)];

  for (let index = 1; index + 2 < pathPoints.length; index += 3) {
    const start = pathPoints[index - 1];
    const controlA = pathPoints[index];
    const controlB = pathPoints[index + 1];
    const end = pathPoints[index + 2];

    for (const t of [0.18, 0.32, 0.5, 0.68, 0.82]) {
      candidates.push(cubicPoint(start, controlA, controlB, end, t));
    }
  }

  return uniquePoints(candidates);
}

function labelCandidates(defaultPoint: Point, pathCandidates: Point[]) {
  return uniquePoints([defaultPoint, ...pathCandidates]);
}

function labelPlacementScore(
  point: Point,
  metrics: { width: number; height: number },
  anchorPoint: Point,
  pathCandidates: Point[],
  nodeRects: Rect[],
  edgeObstacleRects: Rect[],
  placedLabelRects: Rect[],
) {
  const rect = labelRect(point, metrics);
  const inflatedRect = inflateRect(rect, EDGE_LABEL_CLEARANCE);
  const routeDistance = nearestPointDistance(point, pathCandidates);
  const nodeOverlap = nodeRects.reduce((sum, nodeRect) => sum + intersectionArea(inflatedRect, nodeRect), 0);
  const labelOverlap = placedLabelRects.reduce(
    (sum, labelObstacle) => sum + intersectionArea(inflatedRect, labelObstacle),
    0,
  );
  const edgeOverlap = edgeObstacleRects.reduce((sum, edgeRect) => sum + intersectionArea(rect, edgeRect), 0);

  return (
    nodeOverlap * 80 +
    labelOverlap * 50 +
    edgeOverlap * 8 +
    routeDistance * 400 +
    distanceBetween(point, anchorPoint) * 0.8
  );
}

function edgePathObstacleRects(pathPoints: Point[]) {
  const rects: Rect[] = [];

  for (let index = 0; index < pathPoints.length - 1; index += 1) {
    const start = pathPoints[index];
    const end = pathPoints[index + 1];

    rects.push({
      left: Math.min(start.x, end.x) - EDGE_ROUTE_CLEARANCE,
      top: Math.min(start.y, end.y) - EDGE_ROUTE_CLEARANCE,
      right: Math.max(start.x, end.x) + EDGE_ROUTE_CLEARANCE,
      bottom: Math.max(start.y, end.y) + EDGE_ROUTE_CLEARANCE,
    });
  }

  return rects;
}

function labelRect(point: Point, metrics: { width: number; height: number }): Rect {
  return {
    left: point.x - metrics.width / 2,
    top: point.y - metrics.height / 2,
    right: point.x + metrics.width / 2,
    bottom: point.y + metrics.height / 2,
  };
}

function inflateRect(rect: Rect, amount: number): Rect {
  return {
    left: rect.left - amount,
    top: rect.top - amount,
    right: rect.right + amount,
    bottom: rect.bottom + amount,
  };
}

function intersectionArea(a: Rect, b: Rect) {
  const width = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
  const height = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

  return width * height;
}

export function translateRoutedLayout(getEdge: EdgeLookup, layout: RoutedLayout, offset: Point): RoutedLayout {
  const translatedNodes = new Map<string, RoutedNodeLayout>();
  const translatedEdges = new Map<string, RoutedEdgeLayout>();

  for (const [nodeId, node] of layout.nodes) {
    translatedNodes.set(nodeId, {
      ...node,
      center: translatePoint(node.center, offset),
      x: node.x + offset.x,
      y: node.y + offset.y,
    });
  }

  for (const [edgeId, edge] of layout.edges) {
    translatedEdges.set(edgeId, {
      path: translatePath(edge.path, offset),
      arrowPoints: edge.arrowPoints.map(point => translatePoint(point, offset)),
      labelX: edge.labelX + offset.x,
      labelY: edge.labelY + offset.y,
    });
  }

  const measured = measureWorldSize(getEdge, translatedNodes, translatedEdges);
  return {
    width: measured.width,
    height: measured.height,
    nodes: translatedNodes,
    edges: translatedEdges,
  };
}

function measureWorldSize(
  getEdge: EdgeLookup,
  layoutNodes: Map<string, RoutedNodeLayout>,
  layoutEdges: Map<string, RoutedEdgeLayout>,
) {
  const xs: number[] = [1680];
  const ys: number[] = [1040];

  layoutNodes.forEach(node => {
    xs.push(node.x + node.width + 220);
    ys.push(node.y + node.height + 220);
  });

  layoutEdges.forEach((edge, edgeId) => {
    edge.arrowPoints.forEach(point => {
      xs.push(point.x + 220);
      ys.push(point.y + 220);
    });
    const sourceEdge = getEdge(edgeId);
    const labelMetrics = measureEdgeLabel(sourceEdge?.label ?? "");
    xs.push(edge.labelX + labelMetrics.width / 2 + 220);
    ys.push(edge.labelY + labelMetrics.height / 2 + 220);
  });

  return {
    width: Math.ceil(maxOf(xs, EMPTY_GRAPH_WORLD.width)),
    height: Math.ceil(maxOf(ys, EMPTY_GRAPH_WORLD.height)),
  };
}

export function midpoint(points: Point[]): Point {
  return points[Math.floor(points.length / 2)] ?? { x: 0, y: 0 };
}

function cubicPoint(start: Point, controlA: Point, controlB: Point, end: Point, t: number): Point {
  const inverse = 1 - t;

  return {
    x: inverse ** 3 * start.x + 3 * inverse ** 2 * t * controlA.x + 3 * inverse * t ** 2 * controlB.x + t ** 3 * end.x,
    y: inverse ** 3 * start.y + 3 * inverse ** 2 * t * controlA.y + 3 * inverse * t ** 2 * controlB.y + t ** 3 * end.y,
  };
}

function uniquePoints(points: Point[]) {
  const seen = new Set<string>();

  return points.filter(point => {
    const key = `${round(point.x)},${round(point.y)}`;

    if (seen.has(key)) {
      return false;
    }

    seen.add(key);
    return true;
  });
}

export function distanceBetween(a: Point, b: Point) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function nearestPointDistance(point: Point, candidates: Point[]) {
  if (candidates.length === 0) {
    return Number.POSITIVE_INFINITY;
  }

  return minOf(
    candidates.map(candidate => distanceBetween(point, candidate)),
    Number.POSITIVE_INFINITY,
  );
}

export function orthogonalPath(points: Point[]) {
  if (points.length === 0) {
    return "";
  }

  const routePoints = points.filter((point, index) => {
    const previous = points[index - 1];

    return !previous || distanceBetween(previous, point) > 0.1;
  });
  const commands = [`M ${round(routePoints[0].x)} ${round(routePoints[0].y)}`];

  for (const point of routePoints.slice(1)) {
    commands.push(`L ${round(point.x)} ${round(point.y)}`);
  }

  return commands.join(" ");
}

export function translatePoint(point: Point, offset: Point): Point {
  return {
    x: point.x + offset.x,
    y: point.y + offset.y,
  };
}

function translatePath(path: string, offset: Point) {
  return path.replace(/(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g, (_, x: string, y: string) => {
    return `${round(Number(x) + offset.x)} ${round(Number(y) + offset.y)}`;
  });
}

/** At most one background request runs at a time. Position changes can reuse an
 * earlier preview during a gesture. Tab, document and content changes cannot. */
export class RoutingQueue {
  private loading?: Promise<D2LayoutEngine>;
  private pending?: Promise<void>;
  private contentRevision = 0;
  revision = 0;

  invalidate(positionsOnly = false) {
    this.revision++;
    if (!positionsOnly) this.contentRevision++;
  }

  engine() {
    this.loading ??= loadLayoutEngine().catch(error => {
      this.loading = undefined;
      throw error;
    });
    return this.loading;
  }

  ensure(callbacks: {
    ready(): boolean;
    dragging(): boolean;
    compute(engine: D2LayoutEngine): Promise<LayoutGeometry>;
    apply(geometry: LayoutGeometry, stale: boolean): void;
    failed(message: string): void;
  }) {
    const run = async () => {
      while (callbacks.ready()) {
        const { revision, contentRevision } = this;
        try {
          const engine = await this.engine();
          if (revision !== this.revision || !callbacks.ready()) continue;
          const geometry = await callbacks.compute(engine);
          if (contentRevision !== this.contentRevision) continue;
          const stale = revision !== this.revision;
          if (stale && !callbacks.dragging()) continue;
          if (callbacks.ready()) callbacks.apply(geometry, stale);
        } catch (error) {
          if (revision === this.revision && callbacks.ready()) {
            callbacks.failed(error instanceof Error ? error.message : "Unable to route connections.");
          }
        }
      }
    };
    this.pending ??= run().finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  }
}
