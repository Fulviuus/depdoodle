export type NodeKind = "puzzle" | "gate" | "reward";
export type Tool = "select" | "node" | "connect";
export type ThemeMode = "light" | "dark";
export type ExportFormat = "png" | "jpg" | "pdf" | "svg";
export type CenterTab = "chart" | "pacing";
export type NodeResizeCorner = "nw" | "ne" | "sw" | "se";

export interface PuzzleNode {
  id: string;
  title: string;
  note: string;
  kind: NodeKind;
  color: string;
  difficulty?: number;
  prerequisiteMode?: "all" | "any";
  narrativeReferences?: string[];
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DependencyEdge {
  id: string;
  from: string;
  to: string;
  label: string;
  tokenType: "item" | "access" | "fact" | "state" | "permission";
  consumesToken?: boolean;
  manualRoute?: Point[];
  automaticRoute?: { points: Point[]; labelPosition: number };
  manualLabelPosition?: number;
}

export interface PuzzleGroup {
  id: string;
  name: string;
  color: string;
  nodeIds: string[];
  hidden: boolean;
}

export interface GraphDocumentV1 {
  format: "depdoodle.graph";
  version: 1;
  title: string;
  description?: string;
  world?: {
    width?: number;
    height?: number;
  };
  nodes: PuzzleNode[];
  edges: DependencyEdge[];
  groups?: PuzzleGroup[];
}

export interface CrossTabReference {
  id: string;
  from: string;
  toTabId: string;
  toNodeId: string;
  label: string;
  sourcePosition?: Point;
  targetPosition?: Point;
}

export interface GraphTab {
  id: string;
  name: string;
  description: string;
  world: { width: number; height: number };
  nodes: PuzzleNode[];
  edges: DependencyEdge[];
  groups: PuzzleGroup[];
  references: CrossTabReference[];
}

export interface GraphDocumentV2 {
  format: "depdoodle.graph";
  version: 2;
  title: string;
  description?: string;
  tabs: GraphTab[];
}

export type ProjectDocument = GraphDocumentV1 | GraphDocumentV2;

export interface GraphTabView {
  zoom: number;
  scrollLeft: number;
  scrollTop: number;
  centerTab: CenterTab;
  selectedNodeIds: string[];
  selectedEdgeId: string | null;
  selectedGroupId: string | null;
  diagnosticKeys: string[];
  focusIds: string[] | null;
  search: string;
  simulation: boolean;
  completedIds: string[];
  routes: RoutedLayout | null;
  routesDirty: boolean;
  routingError: string | null;
}

export interface GraphHistorySnapshot {
  project: GraphDocumentV2;
  activeTabId: string;
  inspectorMode: "selection" | "project";
  selectedNodeIds: string[];
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  selectedGroupId: string | null;
}

export interface GraphDiagnostic {
  example?: string;
  key: string;
  message: string;
  ids: string[];
}

export interface ExportBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface RasterExport {
  canvas: HTMLCanvasElement;
  bounds: ExportBounds;
}

export interface LoadedGraph {
  title: string;
  sourceName: string;
  description?: string;
  filePath?: string;
}

export interface RecentGraph {
  id: string;
  title: string;
  sourceName: string;
  openedAt: string;
  document: GraphDocumentV2;
  filePath?: string;
}

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface DragState {
  primaryNodeId: string;
  originalEdges: DependencyEdge[];
  nodeIds: string[];
  startPoint: Point;
  originPositions: Array<{
    nodeId: string;
    x: number;
    y: number;
    width: number;
    height: number;
  }>;
  offsetX: number;
  offsetY: number;
}

export interface SelectionBoxState {
  start: Point;
  current: Point;
  additive: boolean;
  initialNodeIds: Set<string>;
  hasMoved: boolean;
}

export interface GroupDragState {
  groupId: string;
  originalEdges: DependencyEdge[];
  startPoint: Point;
  originBounds: Rect;
  originPositions: Array<{
    nodeId: string;
    x: number;
    y: number;
    width: number;
    height: number;
  }>;
  offsetX: number;
  offsetY: number;
}

export type EdgeSegmentOrientation = "horizontal" | "vertical" | "free";

export interface EdgeRouteDragState {
  edgeId: string;
  segmentIndex: number;
  orientation: EdgeSegmentOrientation;
  startPoint: Point;
  originalPoints: Point[];
}

export interface EdgeLabelDragState {
  edgeId: string;
  originalPosition: number;
  startPointerPosition: number;
}

export interface Topology {
  hasCycle: boolean;
  unreachable: PuzzleNode[];
  order: PuzzleNode[];
  layerByNode: Map<string, number>;
  layers: PuzzleNode[][];
}

export interface GraphAnalysis {
  roots: PuzzleNode[];
  leaves: PuzzleNode[];
  bottlenecks: PuzzleNode[];
  warnings: string[];
  topology: Topology;
  maxLayerWidth: number;
}

export interface PacingLane {
  id: string;
  name: string;
  color: string;
  nodes: PuzzleNode[];
}

export interface PacingBar {
  node: PuzzleNode;
  laneId: string;
  startLayer: number;
  endLayer: number;
  track: number;
  incoming: number;
  outgoing: number;
  role: string;
}

export interface RoutedNodeLayout {
  center: Point;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RoutedEdgeLayout {
  path: string;
  arrowPoints: Point[];
  labelX: number;
  labelY: number;
}

export interface RoutedLayout {
  width: number;
  height: number;
  nodes: Map<string, RoutedNodeLayout>;
  edges: Map<string, RoutedEdgeLayout>;
}

export interface CrossTabPortal {
  ownerId: string;
  reference: CrossTabReference;
  localId: string;
  remoteTabId: string;
  remoteNodeId: string;
  tabName: string;
  nodeTitle: string;
  incoming: boolean;
  node: PuzzleNode;
  edge: DependencyEdge;
}
