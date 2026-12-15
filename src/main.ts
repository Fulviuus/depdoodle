import { snapshots, saveSnapshot, snapshot, deleteSnapshot } from "./snapshots";
import { searchProject, showPanel, showInsights, explainLock } from "./insights";
import { PlayRules, Playthrough, tokenKey, tokenGroups } from "./playthrough";
import { GraphHistory, sameProject } from "./history";
import type {
  NodeKind, Tool, ThemeMode, ExportFormat, CenterTab, NodeResizeCorner, PuzzleNode, DependencyEdge, PuzzleGroup,
  GraphDocumentV1, CrossTabReference, GraphTab, GraphDocumentV2, ProjectDocument, GraphTabView,
  GraphHistorySnapshot, GraphDiagnostic, LoadedGraph, RecentGraph, Point, Rect, DragState, SelectionBoxState,
  GroupDragState, EdgeRouteDragState, EdgeLabelDragState, Topology, GraphAnalysis, PacingLane, PacingBar,
  RoutedNodeLayout, RoutedEdgeLayout, RoutedLayout, CrossTabPortal,
} from "./types";
import {
  SNAP_GRID_SIZE, DEFAULT_NODE_WIDTH, DEFAULT_NODE_HEIGHT, EMPTY_GRAPH_WORLD, defaultNodeColor,
  defaultGroupColor, nodeColor, groupColor, sanitizeColor, labelForKind, labelForToken, compareNodesByPosition,
  clamp, maxOf, minOf, round, roundZoom, escapeHtml, escapeAttribute,
} from "./common";
import {
  RECOVERY_STORAGE_KEY, cloneTab, documentDataKey, readRecovery, filePathDisplayName, downloadBlob,
  readProjectFile, writeProjectFile, graphFilenameBase, normalizeProjectDocument, loadRecentGraphs,
  saveRecentGraphs, cloneGraphDocument, cloneEdge, cloneGroup, recentGraphId, measureGraphBounds, nextSerial,
} from "./document";
import {
  type SelectionCopy, copySelection, instantiateCopy, moveSelection, rectFromPoints, rectsIntersect,
  nodeResizeCornerLabel, resizedNodeBounds, clampGroupDragDelta, snapCoordinate, snapCoordinateWithin,
} from "./interactions";
import {
  computeTopology, puzzleImpact, analyzeStructure, criticalPath, pacingNotes, layerPressureLabel,
  criticalPathLabel,
} from "./analysis";
import {
  RoutingQueue, anchorPointForNode, arrowForRoute, orthogonalizeEndpointSegments, isOrthogonalSegment,
  arrowForLine, pathPointsFromSvgPath, manhattanizeRoutePoints, simplifyRoutePoints, segmentOrientation,
  nearestRouteSegmentIndex, nearestPolylinePosition, pointAtPolylinePosition, compactRoutePoints,
  measureEdgeLabel, decorateRoutedLayout, labelPathCandidates, translateRoutedLayout, distanceBetween,
  nearestPointDistance, orthogonalPath, translatePoint,
} from "./routing";
import {
  extensionForExportFormat, acceptedExtensionsForExportFormat, filterForExportFormat, ensureFileExtension,
  isExportFormat, createExporter,
} from "./export";
import {
  Activity,
  createIcons,
  Download,
  Eye,
  EyeOff,
  FilePlus2,
  FolderOpen,
  GitBranchPlus,
  Group as GroupIcon,
  History,
  House,
  Layers3,
  Magnet,
  Maximize2,
  Moon,
  MousePointer2,
  Save,
  ZoomIn,
  ZoomOut,
  PanelRight,
  SquarePlus,
  Sun,
  Trash2,
  TriangleAlert,
  Redo2,
  Undo2,
  Ungroup,
  Workflow,
} from "lucide";
import type { LayoutMode } from "./layout-engine";
import { isTauri } from "@tauri-apps/api/core";
import { ask, open as showOpenDialog, save as showSaveDialog } from "@tauri-apps/plugin-dialog";
import { writeFile } from "@tauri-apps/plugin-fs";

import { DependencyModel } from "./semantics";
import { getCurrentWindow } from "@tauri-apps/api/window";

declare global {
  interface Window {
    __depdoodleDebug?: {
      autoLayout: () => Promise<void>;
      labelAttachmentReport: () => ReturnType<typeof edgeLabelAttachmentReport>;
      loadGraph: (document: ProjectDocument) => void;
      waitForRouting: () => Promise<void>;
    };
  }
}

const GROUP_PADDING_X = 32;
const GROUP_PADDING_TOP = 52;
const GROUP_PADDING_BOTTOM = 32;
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 2.5;
const ZOOM_STEP = 1.2;
const AUTO_LAYOUT_CONFIRM_MESSAGE = "Auto Layout will move all nodes and reference cards in this tab and replace its connector routes and label positions. You can undo it afterward. Continue?";
const REROUTE_CONFIRM_MESSAGE = "Replace the routes and label positions of visible connections in this tab? Node positions will stay the same. You can undo it afterward.";
const THEME_STORAGE_KEY = "depdoodle.theme";
const SNAP_TO_GRID_STORAGE_KEY = "depdoodle.snapToGrid";
let savedProject: GraphDocumentV2 | null = null;
let savedDocumentKey = "";
let documentSession = 0;
let saving = false;
let recoveryTimer: number | null = null;
let recoveryAvailable = true;
let nativeCloseApproved = false;
let closeDecisionPending = false;

let world = {
  ...EMPTY_GRAPH_WORLD,
};

let nodes: PuzzleNode[] = [];
let edges: DependencyEdge[] = [];
let groups: PuzzleGroup[] = [];
let graphTabs: GraphTab[] = [];
let activeGraphTabId = "";
let crossTabReferences: CrossTabReference[] = [];
const graphTabViews = new Map<string, GraphTabView>();
let currentGraph: LoadedGraph | null = null;
let recentGraphs: RecentGraph[] = loadRecentGraphs();

let clipboard: SelectionCopy | null = null;
let selectedNodeIds = new Set<string>();
let selectedNodeId: string | null = null;
let selectedEdgeId: string | null = null;
let selectedGroupId: string | null = null;
let selectedDiagnosticKeys = new Set<string>();
let diagnosticNodeIds = new Set<string>();
let diagnosticEdgeIds = new Set<string>();
let activeTool: Tool = "select";
let pendingConnectionFrom: string | null = null;
let dragState: DragState | null = null;
let canvasPanState: {
  nodeId?: string;
  pointerId: number;
  start: Point;
  scrollLeft: number;
  scrollTop: number;
} | null = null;
let nodeResizeState: {
  nodeId: string;
  corner: NodeResizeCorner;
  pointerId: number;
  originalEdges: DependencyEdge[];
  start: Point;
  origin: Pick<PuzzleNode, "x" | "y" | "width" | "height">;
} | null = null;
let groupDragState: GroupDragState | null = null;
let selectionBoxState: SelectionBoxState | null = null;
let edgeRouteDragState: EdgeRouteDragState | null = null;
let edgeLabelDragState: EdgeLabelDragState | null = null;
let nodeSerial = nodes.length + 1;
let edgeSerial = edges.length + 1;
let groupSerial = groups.length + 1;
const edits = new GraphHistory(captureGraphHistorySnapshot);
let inspectorMode: "selection" | "project" = "selection";
let graphTabDragState: { id: string; startX: number; startY: number; moved: boolean; targetId: string | null; after: boolean } | null = null;
let suppressTabClickUntil = 0;
let referenceDragState: {
  ownerId: string;
  referenceId: string;
  incoming: boolean;
  start: Point;
  origin: Point;
  pointerStart: Point;
  moved: boolean;
} | null = null;
let suppressReferenceClick: { ownerId: string; referenceId: string; until: number } | null = null;
const router = new RoutingQueue();
let layoutActionRunning = false;
let routingError: string | null = null;
let automaticRoutes: RoutedLayout | null = null;
let automaticRoutesDirty = true;
let edgePreviewHandle: number | null = null;
let nodeGhostPosition: Point | null = null;
let zoom = 1;
let themeMode: ThemeMode = loadThemeMode();
let snapToGrid = loadSnapToGrid();
let exportMenuOpen = false;
let activeCenterTab: CenterTab = "chart";
let modelNodes: PuzzleNode[] | null = null;
let modelEdges: DependencyEdge[] | null = null;
let cachedModel: DependencyModel;
let skippedId: string | null = null;
let focusNodeIds: Set<string> | null = null;
let simulationActive = false;
let completedNodeIds = new Set<string>();
let playthrough: Playthrough | null = null;
let availablePuzzles = new Set<string>();

function refreshPlaythrough() {
  if (!simulationActive) {
    playthrough = null;
    return;
  }
  playthrough = new PlayRules(dependencyModel(), edges).replay(completedNodeIds);
  completedNodeIds = new Set(playthrough.solved);
  availablePuzzles = new Set(playthrough.available());
}

const app = document.querySelector<HTMLDivElement>("#app");

if (!app) {
  throw new Error("Missing #app mount point");
}

app.innerHTML = `
  <div class="app-shell">
    <header class="topbar">
      <div class="brand">
        <button class="tool-button" id="back-to-welcome" type="button" title="Back to welcome screen" aria-label="Back to welcome screen">
          <i data-lucide="house"></i>
          <span>Welcome</span>
        </button>
      </div>
      <nav class="toolbar" aria-label="Chart tools">
        <div class="save-control">
        <button class="tool-button" id="save-graph" type="button" title="Save all graph tabs as one .depdoodle project">
          <i data-lucide="save"></i>
          <span>Save</span>
        </button>
        <button id="save-options" class="tool-button" type="button" aria-expanded="false" aria-controls="save-menu" aria-label="More save options">▾</button>
        <div class="export-menu" id="save-menu" hidden>
          <button type="button" id="save-as">Save As…</button>
          <button type="button" id="versions">Snapshots…</button>
        </div></div>
        <div class="export-control">
          <button class="tool-button" id="export-graph" type="button" title="Export chart" aria-haspopup="menu" aria-expanded="false">
            <i data-lucide="download"></i>
            <span>Export</span>
          </button>
          <div class="export-menu" id="export-menu" role="menu" hidden>
            <button type="button" role="menuitem" data-export-format="png" title="Export as PNG">PNG</button>
            <button type="button" role="menuitem" data-export-format="jpg" title="Export as JPG">JPG</button>
            <button type="button" role="menuitem" data-export-format="pdf" title="Export as PDF">PDF</button>
            <button type="button" role="menuitem" data-export-format="svg" title="Export as SVG">SVG</button>
          </div>
        </div>
        <span class="toolbar-separator" aria-hidden="true"></span>
        <button class="tool-button icon-tool" id="undo-graph" type="button" title="Undo" aria-label="Undo" disabled>
          <i data-lucide="undo-2"></i>
        </button>
        <button class="tool-button icon-tool" id="redo-graph" type="button" title="Redo" aria-label="Redo" disabled>
          <i data-lucide="redo-2"></i>
        </button>
        <span class="toolbar-separator" aria-hidden="true"></span>
        <button class="tool-button" id="tool-select" type="button" title="Select and move nodes">
          <i data-lucide="mouse-pointer-2"></i>
          <span>Select</span>
        </button>
        <button class="tool-button" id="tool-node" type="button" title="Click the canvas to add a puzzle">
          <i data-lucide="square-plus"></i>
          <span>Node</span>
        </button>
        <button class="tool-button" id="tool-connect" type="button" title="Click one node, then another, to add a dependency">
          <i data-lucide="git-branch-plus"></i>
          <span>Connect</span>
        </button>
        <span class="toolbar-separator" aria-hidden="true"></span>
        <button class="tool-button" id="auto-layout" type="button" title="Auto layout">
          <i data-lucide="workflow"></i>
          <span id="layout-action-label">Auto Layout</span>
        </button>
        <button class="tool-button" id="snap-grid" type="button" title="Snap nodes to the grid" aria-pressed="true">
          <i data-lucide="magnet"></i>
          <span>Snap</span>
        </button>
        <span class="toolbar-separator" aria-hidden="true"></span>
        <div class="zoom-control" aria-label="Canvas zoom">
          <button class="tool-button icon-tool" id="zoom-out" type="button" title="Zoom out" aria-label="Zoom out">
            <i data-lucide="zoom-out"></i>
          </button>
          <button class="tool-button zoom-reset" id="zoom-reset" type="button" title="Reset zoom to 100%">
            <span id="zoom-level">100%</span>
          </button>
          <button class="tool-button icon-tool" id="zoom-in" type="button" title="Zoom in" aria-label="Zoom in">
            <i data-lucide="zoom-in"></i>
          </button>
          <button class="tool-button icon-tool" id="zoom-fit" type="button" title="Fit chart to view" aria-label="Fit chart to view">
            <i data-lucide="maximize-2"></i>
          </button>
        </div>
      </nav>
      <button class="theme-toggle" id="theme-toggle" type="button" aria-pressed="false" title="Switch to dark theme">
        <span class="theme-toggle-track" aria-hidden="true">
          <i class="theme-icon theme-icon-light" data-lucide="sun"></i>
          <i class="theme-icon theme-icon-dark" data-lucide="moon"></i>
          <span class="theme-toggle-thumb"></span>
        </span>
        <span id="theme-label">Light</span>
      </button>
    </header>

    <main class="welcome-screen" id="welcome-screen">
      <section class="welcome-main">
        <div class="welcome-logo">
          <img class="welcome-logo-light" src="/depdoodle-logo.svg" alt="DepDoodle" width="600" height="152" />
          <img class="welcome-logo-dark" src="/depdoodle-logo-dark.svg" alt="DepDoodle" width="600" height="152" />
        </div>
        <h1>Puzzle dependency charts editor</h1>
        <p class="welcome-copy">Create a project, open a saved <code>.depdoodle</code> file, or reopen recent work.</p>
        <div class="welcome-actions">
          <button class="secondary-button" id="recover-draft" type="button" hidden>Recover unsaved draft</button>
          <button class="welcome-action primary" id="new-graph" type="button" title="Create a new project">
            <i data-lucide="file-plus-2"></i>
            <span>New Project</span>
          </button>
          <button class="welcome-action" id="load-graph" type="button" title="Open a .depdoodle project">
            <i data-lucide="folder-open"></i>
            <span>Open Project</span>
          </button>
        </div>
      </section>

      <aside class="recent-sidebar">
        <div class="recent-heading">
          <i data-lucide="history"></i>
          <h2>Recent Files</h2>
          <button class="recent-clear" id="clear-recent" type="button" title="Clear recent files" aria-label="Clear recent files">
            <i data-lucide="trash-2"></i>
          </button>
        </div>
        <button type="button" id="welcome-versions" class="secondary-button">Browse snapshots…</button>
        <div class="recent-list" id="recent-list"></div>
      </aside>
    </main>

    <div class="workbench" id="workbench">
      <div class="graph-tabbar" aria-label="Project graphs">
        <div id="graph-tabs" class="graph-tabs" role="tablist" aria-label="Graph tabs"></div>
        <button id="add-graph-tab" class="tab-action" type="button" title="Add a separate graph" aria-label="Add graph tab">+</button>
        <button id="delete-graph-tab" class="tab-action" type="button" title="Delete the active tab and its contents">Delete tab…</button>
      </div>
      <aside class="analysis-pane">
        <section class="explorer"><label for="node-search">Search project</label>
          <input id="node-search" type="search" placeholder="Puzzles, memos, tokens…" />
          <div id="search-results" class="search-results"></div>
          <button id="clear-focus" class="secondary-button" type="button" hidden>Show entire graph</button>
        </section>
        <section class="study">
          <div class="pane-heading"><i data-lucide="activity"></i><h2>Explore this tab</h2></div>
          <div class="study-actions">
            <button type="button" data-study="tokens">Tokens</button>
            <button type="button" data-study="bottlenecks">Bottlenecks</button>
            <button type="button" data-study="samples">Sample playthroughs</button>
          </div>
          <div id="impact-report" hidden></div>
        </section>
        <section><label class="simulation-toggle"><input id="simulate-toggle" type="checkbox" /> Simulate playthrough</label>
          <div id="simulation-panel" hidden></div>
        </section>
        <section>
          <div class="pane-heading">
            <i data-lucide="activity"></i>
            <h2>Structure</h2>
          </div>
          <div class="metric-grid" id="metric-grid"></div>
          <button class="secondary-button reroute-action" id="reroute-graph" type="button" title="Recalculate visible connector routes after confirmation">Reroute connections…</button>
        </section>

        <section>
          <div class="pane-heading">
            <i data-lucide="layers-3"></i>
            <h2>Branch Width</h2>
          </div>
          <div class="width-bars" id="width-bars"></div>
        </section>

        <section>
          <div class="pane-heading">
            <i data-lucide="triangle-alert"></i>
            <h2>Checks</h2>
          </div>
          <p id="checks-scope" class="field-help"></p>
          <div class="warnings" id="warnings"></div>
        </section>
      </aside>

      <main class="canvas-pane" id="graph-tab-content" role="tabpanel">
        <div class="project-heading">
          <button id="project-title-button" type="button" title="Edit project name and description" aria-pressed="false">Untitled Project</button>
          <p id="project-description-summary" hidden></p>
        </div>
        <div class="center-tabs" role="tablist" aria-label="Graph views">
          <button class="center-tab active" id="view-chart" type="button" role="tab" aria-selected="true" aria-controls="chart-panel" title="Show dependency chart">
            <i data-lucide="workflow"></i>
            <span>Chart</span>
          </button>
          <button class="center-tab" id="view-pacing" type="button" role="tab" aria-selected="false" aria-controls="pacing-panel" title="Show pacing analysis">
            <i data-lucide="activity"></i>
            <span>Pacing</span>
          </button>
          <span id="save-status" role="status" aria-live="polite"></span>
        </div>

        <section class="chart-panel" id="chart-panel" role="tabpanel" aria-labelledby="view-chart">
          <div id="impact-banner" class="focus-banner" hidden><span></span><button type="button" id="end-impact">End preview</button></div>
          <div id="focus-banner" class="focus-banner" role="status" hidden>
            <span id="focus-count"></span><button type="button" data-clear-focus>Show entire graph</button>
          </div>
          <div class="canvas-ruler horizontal"></div>
          <div class="canvas-ruler vertical"></div>
          <div class="canvas-scroll" id="canvas-scroll" role="region" aria-label="Graph canvas. Scroll to zoom; right-drag to pan.">
            <div class="graph-viewport" id="graph-viewport">
              <div class="graph-space" id="graph-space">
                <div class="group-layer" id="group-layer"></div>
                <svg class="edge-layer" id="edge-layer" width="${world.width}" height="${world.height}" viewBox="0 0 ${world.width} ${world.height}">
                </svg>
                <div class="node-layer" id="node-layer"></div>
                <div class="cross-tab-layer" id="cross-tab-layer"></div>
              </div>
            </div>
          </div>
        </section>

        <section class="pacing-panel" id="pacing-panel" role="tabpanel" aria-labelledby="view-pacing" hidden>
          <div class="pacing-scroll" id="pacing-scroll">
            <div class="pacing-board" id="pacing-board"></div>
          </div>
        </section>
      </main>

      <aside class="inspector-pane">
        <section>
          <div class="pane-heading">
            <i data-lucide="panel-right"></i>
            <h2 id="inspector-heading">Tab inspector</h2>
          </div>
          <div id="copy-actions" class="study-actions" hidden>
            <button type="button" id="copy-selection">Copy</button>
            <button type="button" id="duplicate-selection">Duplicate</button>
            <button type="button" id="paste-selection">Paste</button>
          </div>
          <div id="inspector"></div>
        </section>
      </aside>
    </div>
    <input class="hidden-file-input" id="graph-file-input" type="file" accept=".depdoodle,.depdoodle.json,application/json" />
  </div>
`;

const appShell = must<HTMLDivElement>(".app-shell");
const welcomeScreen = must<HTMLElement>("#welcome-screen");
const workbench = must<HTMLDivElement>("#workbench");
const chartPanel = must<HTMLElement>("#chart-panel");
const pacingPanel = must<HTMLElement>("#pacing-panel");
const pacingBoard = must<HTMLDivElement>("#pacing-board");
const graphSpace = must<HTMLDivElement>("#graph-space");
const graphViewport = must<HTMLDivElement>("#graph-viewport");
const groupLayer = must<HTMLDivElement>("#group-layer");
const edgeLayer = must<SVGSVGElement>("#edge-layer");
const nodeLayer = must<HTMLDivElement>("#node-layer");
const inspector = must<HTMLDivElement>("#inspector");
const metricGrid = must<HTMLDivElement>("#metric-grid");
const widthBars = must<HTMLDivElement>("#width-bars");
const warningsPanel = must<HTMLDivElement>("#warnings");
const canvasScroll = must<HTMLDivElement>("#canvas-scroll");
const themeToggle = must<HTMLButtonElement>("#theme-toggle");
const themeLabel = must<HTMLSpanElement>("#theme-label");
const autoLayoutButton = must<HTMLButtonElement>("#auto-layout");
const snapGridButton = must<HTMLButtonElement>("#snap-grid");
const layoutActionLabel = must<HTMLSpanElement>("#layout-action-label");
const zoomLevel = must<HTMLSpanElement>("#zoom-level");
const zoomOutButton = must<HTMLButtonElement>("#zoom-out");
const zoomInButton = must<HTMLButtonElement>("#zoom-in");
const graphFileInput = must<HTMLInputElement>("#graph-file-input");
const recentList = must<HTMLDivElement>("#recent-list");
const exportButton = must<HTMLButtonElement>("#export-graph");
const exportMenu = must<HTMLDivElement>("#export-menu");
const undoButton = must<HTMLButtonElement>("#undo-graph");
const redoButton = must<HTMLButtonElement>("#redo-graph");
const clearRecentButton = must<HTMLButtonElement>("#clear-recent");

resizeWorld(world.width, world.height);
applyTheme(themeMode);

must<HTMLButtonElement>("#new-graph").addEventListener("click", () => {
  void createNewGraph();
});

must<HTMLButtonElement>("#load-graph").addEventListener("click", () => {
  void openGraphFile();
});

graphFileInput.addEventListener("change", () => {
  void handleGraphFileInput();
});

clearRecentButton.addEventListener("click", () => {
  clearRecentGraphs();
});

must<HTMLButtonElement>("#back-to-welcome").addEventListener("click", () => {
  void showWelcomeScreen();
});

must<HTMLButtonElement>("#view-chart").addEventListener("click", () => {
  setCenterTab("chart");
});

must<HTMLButtonElement>("#view-pacing").addEventListener("click", () => {
  setCenterTab("pacing");
});

must<HTMLButtonElement>("#save-graph").addEventListener("click", () => {
  void saveGraph();
});

must<HTMLButtonElement>("#project-title-button").addEventListener("click", openProjectInspector);
must<HTMLButtonElement>("#add-graph-tab").addEventListener("click", addGraphTab);
must<HTMLButtonElement>("#delete-graph-tab").addEventListener("click", () => { void deleteGraphTab(); });
must<HTMLElement>("#graph-tabs").addEventListener("click", event => {
  if (event.detail && Date.now() < suppressTabClickUntil) return;
  const button = (event.target as Element).closest<HTMLButtonElement>("[data-graph-tab]");
  if (button?.dataset.graphTab) activateGraphTabFromBar(button.dataset.graphTab);
});
must<HTMLElement>("#graph-tabs").addEventListener("dblclick", event => {
  if ((event.target as Element).closest("[data-graph-tab]")) focusTabName();
});
must<HTMLElement>("#graph-tabs").addEventListener("pointerdown", event => {
  const button = (event.target as Element).closest<HTMLButtonElement>("[data-graph-tab]");
  if (event.button !== 0 || !button?.dataset.graphTab) return;
  event.preventDefault();
  graphTabDragState = { id: button.dataset.graphTab, startX: event.clientX, startY: event.clientY,
    moved: false, targetId: null, after: false };
  window.addEventListener("pointermove", handleGraphTabDragMove);
  window.addEventListener("pointerup", finishGraphTabDrag, { once: true });
  window.addEventListener("pointercancel", cancelGraphTabDrag, { once: true });
});
must<HTMLElement>("#graph-tabs").addEventListener("keydown", event => {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  const index = graphTabs.findIndex(tab => tab.id === activeGraphTabId);
  if (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
    const target = index + (event.key === "ArrowRight" ? 1 : -1);
    if (target >= 0 && target < graphTabs.length) reorderGraphTab(activeGraphTabId, graphTabs[target].id, target > index);
    [...document.querySelectorAll<HTMLButtonElement>("[data-graph-tab]")].find(button => button.dataset.graphTab === activeGraphTabId)?.focus();
    return;
  }
  const next = event.key === "Home" ? 0 : event.key === "End" ? graphTabs.length - 1
    : (index + (event.key === "ArrowRight" ? 1 : -1) + graphTabs.length) % graphTabs.length;
  switchGraphTab(graphTabs[next].id);
  [...document.querySelectorAll<HTMLButtonElement>("[data-graph-tab]")].find(button => button.dataset.graphTab === activeGraphTabId)?.focus();
});
function handleReferenceNavigation(event: MouseEvent) {
  const target = (event.target as Element).closest<HTMLElement>("[data-jump-tab]");
  if (target?.dataset.jumpTab && target.dataset.jumpNode) {
    event.stopPropagation();
    if (event.detail && suppressReferenceClick && Date.now() < suppressReferenceClick.until &&
        target.dataset.referenceOwner === suppressReferenceClick.ownerId && target.dataset.referenceId === suppressReferenceClick.referenceId) {
      event.preventDefault();
      suppressReferenceClick = null;
      return;
    }
    jumpToTabNode(target.dataset.jumpTab, target.dataset.jumpNode);
  }
}
must<HTMLElement>("#cross-tab-layer").addEventListener("pointerdown", beginReferenceDrag);
must<HTMLElement>("#cross-tab-layer").addEventListener("click", handleReferenceNavigation);
function editReferenceLabel(input: HTMLInputElement) {
  beginGraphEdit();
  graphTabs = tabsWithActiveGraph().map(tab => tab.id === input.dataset.referenceOwner
    ? { ...tab, references: tab.references.map(reference => reference.id === input.dataset.referenceLabel
      ? { ...reference, label: input.value.trim() } : reference) } : tab);
  crossTabReferences = graphTabs.find(tab => tab.id === activeGraphTabId)!.references;
  renderCrossTabReferences();
  noteGraphChanged();
}
for (const type of ["input", "change"]) inspector.addEventListener(type, event => {
  const input = (event.target as Element).closest<HTMLInputElement>("[data-reference-label]");
  if (!input) return;
  editReferenceLabel(input);
  if (type === "change") commitGraphEdit();
});
inspector.addEventListener("focusout", event => {
  if ((event.target as Element).matches("[data-reference-label]")) commitGraphEdit();
});
inspector.addEventListener("click", event => {
  handleReferenceNavigation(event);
  const target = (event.target as Element).closest<HTMLElement>("[data-remove-cross-reference]");
  if (target?.dataset.referenceOwner && target.dataset.removeCrossReference) {
    removeCrossTabReference(target.dataset.referenceOwner, target.dataset.removeCrossReference);
  }
});

undoButton.addEventListener("click", () => {
  undoGraphEdit();
});

redoButton.addEventListener("click", () => {
  redoGraphEdit();
});

exportButton.addEventListener("click", (event) => {
  event.stopPropagation();
  setSaveMenu(false);
  setExportMenuOpen(!exportMenuOpen);
});

exportMenu.addEventListener("click", (event) => {
  event.stopPropagation();
  const target = event.target;

  if (!(target instanceof HTMLButtonElement)) {
    return;
  }

  const format = target.dataset.exportFormat;

  if (!isExportFormat(format)) {
    return;
  }

  setExportMenuOpen(false);
  void exportGraph(format);
});

themeToggle.addEventListener("click", () => {
  setTheme(themeMode === "dark" ? "light" : "dark");
});

must<HTMLButtonElement>("#tool-select").addEventListener("click", () => {
  setTool("select");
});

must<HTMLButtonElement>("#tool-node").addEventListener("click", () => {
  setTool("node");
});

must<HTMLButtonElement>("#tool-connect").addEventListener("click", () => {
  setTool("connect");
});

autoLayoutButton.addEventListener("click", () => {
  void autoArrange();
});

snapGridButton.addEventListener("click", () => {
  setSnapToGrid(!snapToGrid);
});

zoomOutButton.addEventListener("click", () => {
  setZoom(zoom / ZOOM_STEP);
});

zoomInButton.addEventListener("click", () => {
  setZoom(zoom * ZOOM_STEP);
});

must<HTMLButtonElement>("#zoom-reset").addEventListener("click", () => {
  setZoom(1);
});

must<HTMLButtonElement>("#zoom-fit").addEventListener("click", () => {
  fitGraphToView();
});

canvasScroll.addEventListener(
  "wheel",
  (event) => {
    if (!event.deltaY) return;
    event.preventDefault();
    if (canvasPanState || canvasEditGestureActive()) return;
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? SNAP_GRID_SIZE
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? canvasScroll.clientHeight : 1;
    const delta = clamp(event.deltaY * unit, -100, 100);
    setZoom(zoom * Math.exp(-delta * 0.002), {
      clientX: event.clientX,
      clientY: event.clientY,
    });
  },
  { passive: false },
);

// Capture right-clicks before node, edge, and reference handlers can edit data.
canvasScroll.addEventListener("pointerdown", () => {
  const selection = window.getSelection();
  if (selection && Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index))
    .some(range => range.intersectsNode(canvasScroll))) selection.removeAllRanges();
}, { capture: true });
// The webview must never start native text/image selection on the drawing
// surface. Its selection can otherwise cover the canvas when a drag redraws
// the element that received pointerdown. Inspector text stays selectable.
canvasScroll.addEventListener("selectstart", event => event.preventDefault(), { capture: true });
canvasScroll.addEventListener("dragstart", event => event.preventDefault(), { capture: true });
canvasScroll.addEventListener("pointerdown", beginCanvasPan, { capture: true });
canvasScroll.addEventListener("contextmenu", event => event.preventDefault());
canvasScroll.addEventListener("auxclick", event => {
  if (event.button === 2) { event.preventDefault(); event.stopPropagation(); }
}, { capture: true });
window.addEventListener("blur", () => finishCanvasPan());

graphSpace.addEventListener("pointermove", (event) => {
  if (activeTool !== "node") {
    return;
  }

  const point = getCanvasPoint(event.clientX, event.clientY);

  nodeGhostPosition = positionNodeForPlacement(point.x - DEFAULT_NODE_WIDTH / 2, point.y - DEFAULT_NODE_HEIGHT / 2);
  renderNodeGhost();
});

graphSpace.addEventListener("pointerleave", () => {
  if (activeTool !== "node") {
    return;
  }

  nodeGhostPosition = null;
  renderNodeGhost();
});

graphSpace.addEventListener("pointerdown", (event) => {
  const target = event.target as Element;

  if (target.closest(".node") || target.closest(".edge-pick") || target.closest(".group-box")) {
    return;
  }

  const point = getCanvasPoint(event.clientX, event.clientY);

  if (activeTool === "node") {
    const ghostPosition = nodeGhostPosition ?? positionNodeForPlacement(point.x - DEFAULT_NODE_WIDTH / 2, point.y - DEFAULT_NODE_HEIGHT / 2);
    addNodeAt(ghostPosition.x, ghostPosition.y);
    return;
  }

  if (activeTool === "select") {
    beginSelectionBox(event, point);
    return;
  }

  clearSelection();
  render();
});

document.addEventListener("keydown", (event) => {
  if (document.querySelector("dialog[open]")) return;
  if (event.key === "Escape" && canvasPanState) {
    event.preventDefault();
    finishCanvasPan();
    return;
  }
  if (event.key === "Escape" && nodeResizeState) {
    event.preventDefault();
    cancelNodeResize();
    return;
  }
  if (event.key === "Escape") {
    setExportMenuOpen(false);
    setSaveMenu(false);
  }

  const target = event.target;
  const editing = target instanceof HTMLElement &&
    (target.matches("input, textarea, select") || target.isContentEditable);
  if (editing && !((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s")) return;

  if (currentGraph && (event.metaKey || event.ctrlKey) && !event.altKey) {
    const key = event.key.toLowerCase();
    if (key === "v" && clipboard) { event.preventDefault(); pasteSelection(clipboard); return; }
    if ((key === "c" || key === "d") && (selectedNodeIds.size || selectedGroupId)) {
      event.preventDefault();
      copyOrDuplicate(key === "d");
      return;
    }
  }

  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
    event.preventDefault();
    if (event.shiftKey) {
      redoGraphEdit();
    } else {
      undoGraphEdit();
    }
    return;
  }

  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "y") {
    event.preventDefault();
    redoGraphEdit();
    return;
  }

  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
    event.preventDefault();
    void saveGraph(event.shiftKey);
    return;
  }

  if (event.metaKey || event.ctrlKey) {
    if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      setZoom(zoom * ZOOM_STEP);
      return;
    }

    if (event.key === "-") {
      event.preventDefault();
      setZoom(zoom / ZOOM_STEP);
      return;
    }

    if (event.key === "0") {
      event.preventDefault();
      setZoom(1);
      return;
    }
  }

  if (event.metaKey || event.ctrlKey || event.altKey) {
    return;
  }

  if (event.key === "Delete" || event.key === "Backspace") {
    deleteSelection();
  }

  if (event.key.toLowerCase() === "v") {
    setTool("select");
  }

  if (event.key.toLowerCase() === "n") {
    setTool("node");
  }

  if (event.key.toLowerCase() === "c") {
    setTool("connect");
  }

  if (event.key.toLowerCase() === "l") {
    void autoArrange();
  }
});

document.addEventListener("click", () => {
  setExportMenuOpen(false);
});

function must<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);

  if (!element) {
    throw new Error(`Missing element ${selector}`);
  }

  return element;
}

function setTool(tool: Tool) {
  activeTool = tool;
  pendingConnectionFrom = null;
  nodeGhostPosition = null;
  render();
}

function setCenterTab(tab: CenterTab) {
  activeCenterTab = tab;
  render();
}

function isSelectionModifier(event: MouseEvent | PointerEvent) {
  return event.shiftKey || event.metaKey || event.ctrlKey;
}

function selectOnlyNode(nodeId: string) {
  inspectorMode = "selection";
  selectedNodeIds = new Set([nodeId]);
  selectedNodeId = nodeId;
  selectedEdgeId = null;
  selectedGroupId = null;
  pendingConnectionFrom = null;
}

function setSelectedNodes(nodeIds: Iterable<string>, primaryNodeId?: string) {
  inspectorMode = "selection";
  const knownNodeIds = new Set(nodes.map((node) => node.id));
  selectedNodeIds = new Set([...nodeIds].filter((nodeId) => knownNodeIds.has(nodeId)));
  selectedNodeId =
    primaryNodeId && selectedNodeIds.has(primaryNodeId)
      ? primaryNodeId
      : nodes.find((node) => selectedNodeIds.has(node.id))?.id ?? null;
  selectedGroupId = null;

  if (selectedNodeId) {
    selectedEdgeId = null;
  }
}

function toggleNodeSelection(nodeId: string) {
  const nextSelection = new Set(selectedNodeIds);

  if (nextSelection.has(nodeId)) {
    nextSelection.delete(nodeId);
  } else {
    nextSelection.add(nodeId);
  }

  setSelectedNodes(nextSelection, nextSelection.has(nodeId) ? nodeId : undefined);
}

function selectOnlyEdge(edgeId: string) {
  inspectorMode = "selection";
  selectedNodeIds = new Set();
  selectedNodeId = null;
  selectedEdgeId = edgeId;
  selectedGroupId = null;
  pendingConnectionFrom = null;
}

function selectOnlyGroup(groupId: string) {
  inspectorMode = "selection";
  selectedNodeIds = new Set();
  selectedNodeId = null;
  selectedEdgeId = null;
  selectedGroupId = groupId;
  pendingConnectionFrom = null;
}

function clearSelection() {
  inspectorMode = "selection";
  selectedNodeIds = new Set();
  selectedNodeId = null;
  selectedEdgeId = null;
  selectedGroupId = null;
  pendingConnectionFrom = null;
}

function syncPrimarySelection() {
  if (selectedGroupId) {
    selectedNodeIds = new Set();
    selectedNodeId = null;
    selectedEdgeId = null;
    return;
  }

  setSelectedNodes(selectedNodeIds, selectedNodeId ?? undefined);
}

function tabsWithActiveGraph(): GraphTab[] {
  return graphTabs.map(tab => tab.id === activeGraphTabId
    ? { ...tab, world: { ...world }, nodes, edges, groups, references: crossTabReferences }
    : tab);
}

function createProjectDocument(clone = true): GraphDocumentV2 {
  const description = currentGraph?.description?.trim();
  return {
    format: "depdoodle.graph", version: 2,
    title: currentGraph?.title.trim() || "Untitled Project",
    ...(description ? { description } : {}),
    tabs: clone ? tabsWithActiveGraph().map(cloneTab) : tabsWithActiveGraph(),
  };
}

function resetGraphInteraction() {
  skippedId = null;
  finishCanvasPan();
  pendingConnectionFrom = null;
  activeTool = "select";
  nodeGhostPosition = null;
  dragState = null;
  nodeResizeState = null;
  delete graphSpace.dataset.resizeCorner;
  window.removeEventListener("pointermove", handleNodeResizeMove);
  window.removeEventListener("pointerup", finishNodeResize);
  window.removeEventListener("pointercancel", cancelNodeResize);
  groupDragState = null;
  selectionBoxState = null;
  edgeRouteDragState = null;
  edgeLabelDragState = null;
  referenceDragState = null;
  suppressReferenceClick = null;
  graphTabDragState = null;
  window.removeEventListener("pointermove", handleGraphTabDragMove);
  window.removeEventListener("pointerup", finishGraphTabDrag);
  window.removeEventListener("pointercancel", cancelGraphTabDrag);
  cancelScheduledEdgePreview();
  for (const listener of [handleDragMove, handleGroupDragMove, handleSelectionBoxMove, handleEdgeRouteDragMove, handleEdgeLabelDragMove, handleReferenceDragMove]) {
    window.removeEventListener("pointermove", listener);
  }
  for (const listener of [finishDrag, finishGroupDrag, finishSelectionBox, finishEdgeRouteDrag, finishEdgeLabelDrag, finishReferenceDrag]) {
    window.removeEventListener("pointerup", listener);
  }
  window.removeEventListener("pointercancel", finishReferenceDrag);
  renderSelectionBox();
}

function rememberActiveTabView() {
  if (!activeGraphTabId) return;
  graphTabs = tabsWithActiveGraph();
  graphTabViews.set(activeGraphTabId, {
    zoom, scrollLeft: canvasScroll.scrollLeft, scrollTop: canvasScroll.scrollTop,
    centerTab: activeCenterTab, selectedNodeIds: [...selectedNodeIds], selectedEdgeId, selectedGroupId,
    diagnosticKeys: [...selectedDiagnosticKeys], focusIds: focusNodeIds ? [...focusNodeIds] : null,
    search: must<HTMLInputElement>("#node-search").value,
    simulation: simulationActive, completedIds: [...completedNodeIds],
    routes: automaticRoutes, routesDirty: automaticRoutesDirty, routingError,
  });
}

function loadGraphTab(tab: GraphTab) {
  resetGraphInteraction();
  activeGraphTabId = tab.id;
  nodes = tab.nodes;
  edges = tab.edges;
  groups = tab.groups;
  crossTabReferences = tab.references;
  const view = graphTabViews.get(tab.id);
  clearSelection();
  clearDiagnosticSelection();
  selectedNodeIds = new Set(view?.selectedNodeIds ?? []);
  selectedNodeId = [...selectedNodeIds][0] ?? null;
  selectedEdgeId = view?.selectedEdgeId ?? null;
  selectedGroupId = view?.selectedGroupId ?? null;
  if (selectedEdgeId && !edges.some(edge => edge.id === selectedEdgeId)) selectedEdgeId = null;
  if (selectedGroupId && !groups.some(group => group.id === selectedGroupId)) selectedGroupId = null;
  syncPrimarySelection();
  selectedDiagnosticKeys = new Set(view?.diagnosticKeys ?? []);
  focusNodeIds = view?.focusIds ? new Set(view.focusIds.filter(id => !!getNode(id))) : null;
  simulationActive = view?.simulation ?? false;
  completedNodeIds = new Set(view?.completedIds ?? []);
  must<HTMLInputElement>("#simulate-toggle").checked = simulationActive;
  must<HTMLInputElement>("#node-search").value = view?.search ?? "";
  activeCenterTab = view?.centerTab ?? "chart";
  zoom = view?.zoom ?? 1;
  nodeSerial = nextSerial(nodes.flatMap(node => [node.id, ...node.narrativeReferences ?? []]), "n-custom-");
  edgeSerial = nextSerial(edges.map(edge => edge.id), "e-custom-");
  groupSerial = nextSerial(groups.map(group => group.id), "g-custom-");
  invalidateAutomaticRoutes(); // Results for the previous tab must never be applied here.
  automaticRoutes = view?.routes ?? savedAutomaticLayout();
  automaticRoutesDirty = view?.routesDirty ?? true;
  routingError = view?.routingError ?? null;
  const measured = measureGraphBounds(nodes, edges);
  resizeWorld(Math.max(tab.world.width, measured.width, EMPTY_GRAPH_WORLD.width),
    Math.max(tab.world.height, measured.height, EMPTY_GRAPH_WORLD.height));
}

function switchGraphTab(tabId: string, commit = true) {
  if (!currentGraph || tabId === activeGraphTabId || !graphTabs.some(tab => tab.id === tabId)) return;
  if (commit) commitGraphEdit();
  rememberActiveTabView();
  loadGraphTab(graphTabs.find(tab => tab.id === tabId)!);
  render();
  const view = graphTabViews.get(tabId);
  canvasScroll.scrollLeft = view?.scrollLeft ?? 0;
  canvasScroll.scrollTop = view?.scrollTop ?? 0;
}

function addGraphTab() {
  if (!currentGraph) return;
  const id = `tab-${crypto.randomUUID()}`;
  withGraphEdit(() => {
    graphTabs.push({ id, name: `Tab ${graphTabs.length + 1}`, description: "", world: { ...EMPTY_GRAPH_WORLD },
      nodes: [], edges: [], groups: [], references: [] });
    switchGraphTab(id, false);
  });
  focusTabName();
}

function focusTabName() {
  commitGraphEdit();
  clearSelection();
  render();
  const input = must<HTMLInputElement>("#tab-name");
  input.focus();
  input.select();
}

async function deleteGraphTab() {
  if (graphTabs.length <= 1) return;
  const id = activeGraphTabId;
  const session = documentSession;
  const tab = graphTabs.find(tab => tab.id === id)!;
  const answer = await graphChoice("Delete graph tab?", `Delete “${tab.name}”, all its elements, and references to it? You can undo this.`,
    [["cancel", "Cancel"], ["delete", "Delete tab"]]);
  if (answer !== "delete" || session !== documentSession || activeGraphTabId !== id || graphTabs.length <= 1) return;
  withGraphEdit(() => {
    rememberActiveTabView();
    const index = graphTabs.findIndex(tab => tab.id === id);
    graphTabs = graphTabs.filter(tab => tab.id !== id).map(tab => ({ ...tab,
      references: tab.references.filter(reference => reference.toTabId !== id) }));
    graphTabViews.delete(id);
    invalidateReferenceRoutes();
    loadGraphTab(graphTabs[Math.min(index, graphTabs.length - 1)]);
    render();
  });
}

function activateGraphTabFromBar(tabId: string) {
  if (tabId === activeGraphTabId) {
    commitGraphEdit(); clearSelection(); renderNodes(); renderEdges(); renderInspector();
  } else switchGraphTab(tabId);
}

function handleGraphTabDragMove(event: PointerEvent) {
  const state = graphTabDragState;
  if (!state) return;
  if (!state.moved && Math.hypot(event.clientX - state.startX, event.clientY - state.startY) < 5) return;
  state.moved = true;
  event.preventDefault();
  const container = must<HTMLElement>("#graph-tabs");
  const bounds = container.getBoundingClientRect();
  clearTabDropIndicators();
  if (event.clientY < bounds.top - 32 || event.clientY > bounds.bottom + 32) { state.targetId = null; return; }
  if (event.clientX < bounds.left + 24) container.scrollLeft -= 12;
  else if (event.clientX > bounds.right - 24) container.scrollLeft += 12;
  const buttons = [...container.querySelectorAll<HTMLElement>("[data-graph-tab]")];
  const target = buttons.find(button => event.clientX <= button.getBoundingClientRect().right) ?? buttons[buttons.length - 1];
  if (!target) return;
  const rect = target.getBoundingClientRect();
  state.targetId = target.dataset.graphTab!;
  state.after = event.clientX >= rect.left + rect.width / 2;
  buttons.find(button => button.dataset.graphTab === state.id)?.classList.add("tab-dragging");
  if (state.targetId !== state.id) target.classList.add(state.after ? "drop-after" : "drop-before");
}

function cancelGraphTabDrag() {
  graphTabDragState = null;
  window.removeEventListener("pointermove", handleGraphTabDragMove);
  window.removeEventListener("pointerup", finishGraphTabDrag);
  window.removeEventListener("pointercancel", cancelGraphTabDrag);
  clearTabDropIndicators();
}

function finishGraphTabDrag() {
  const state = graphTabDragState;
  cancelGraphTabDrag();
  if (!state) return;
  suppressTabClickUntil = Date.now() + 600;
  if (!state.moved) activateGraphTabFromBar(state.id);
  else if (state.targetId) reorderGraphTab(state.id, state.targetId, state.after);
}

function reorderGraphTab(tabId: string, targetId: string, after = false) {
  if (tabId === targetId || !graphTabs.some(tab => tab.id === tabId) || !graphTabs.some(tab => tab.id === targetId)) return;
  commitGraphEdit();
  withGraphEdit(() => {
    const tabs = tabsWithActiveGraph();
    const moved = tabs.find(tab => tab.id === tabId)!;
    const rest = tabs.filter(tab => tab.id !== tabId);
    rest.splice(rest.findIndex(tab => tab.id === targetId) + Number(after), 0, moved);
    graphTabs = rest;
    renderGraphTabs();
  });
}

function clearTabDropIndicators() {
  document.querySelectorAll(".graph-tab").forEach(tab => tab.classList.remove("tab-dragging", "drop-before", "drop-after"));
}

function renderGraphTabs() {
  const container = must<HTMLElement>("#graph-tabs");
  const focusedId = (document.activeElement as HTMLElement | null)?.dataset.graphTab;
  container.innerHTML = tabsWithActiveGraph().map(tab => `<button type="button" role="tab"
    class="graph-tab" draggable="false" data-reorderable="true" id="graph-tab-${graphTabs.findIndex(candidate => candidate.id === tab.id)}" data-graph-tab="${escapeAttribute(tab.id)}" aria-selected="${tab.id === activeGraphTabId}"
    tabindex="${tab.id === activeGraphTabId ? 0 : -1}" aria-controls="graph-tab-content"
    title="${escapeAttribute(`${tab.name} · ${tab.nodes.length} nodes · Drag to reorder`)}">${escapeHtml(tab.name)}</button>`).join("");
  if (focusedId) [...container.querySelectorAll<HTMLButtonElement>("[data-graph-tab]")]
    .find(button => button.dataset.graphTab === focusedId)?.focus({ preventScroll: true });
  [...container.querySelectorAll<HTMLButtonElement>("[data-graph-tab]")]
    .find(button => button.dataset.graphTab === activeGraphTabId)?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  must<HTMLButtonElement>("#delete-graph-tab").disabled = graphTabs.length <= 1;
  must<HTMLElement>("#graph-tab-content").setAttribute("aria-labelledby", `graph-tab-${graphTabs.findIndex(tab => tab.id === activeGraphTabId)}`);
  const name = graphTabs.find(tab => tab.id === activeGraphTabId)?.name ?? "this tab";
  must<HTMLElement>("#checks-scope").textContent = `Checks apply only to ${name}. Cross-tab references are excluded.`;
}

function crossTabPortals(includeHidden = false): CrossTabPortal[] {
  const tabs = tabsWithActiveGraph();
  const all = tabs.flatMap(owner => owner.references.flatMap(reference => {
    const incoming = owner.id !== activeGraphTabId;
    if (incoming && reference.toTabId !== activeGraphTabId) return [];
    const localId = incoming ? reference.toNodeId : reference.from;
    const local = getNode(localId);
    const remoteTabId = incoming ? owner.id : reference.toTabId;
    const remoteNodeId = incoming ? reference.from : reference.toNodeId;
    const remoteTab = tabs.find(tab => tab.id === remoteTabId);
    const remote = remoteTab?.nodes.find(node => node.id === remoteNodeId);
    if (!local || !remoteTab || !remote) return [];
    return [{ ownerId: owner.id, reference, localId, remoteTabId, remoteNodeId,
      tabName: remoteTab.name, nodeTitle: remote.title, incoming, local }];
  })).sort((a, b) => a.local.y - b.local.y || a.local.x - b.local.x || a.reference.id.localeCompare(b.reference.id));
  const railX = maxOf(nodes.map(node => node.x + node.width), 0) + 120;
  let bottom = 24;
  const visible = new Set(visibleNodes().map(node => node.id));
  return all.flatMap(item => {
    let id = `cross-tab:${JSON.stringify([item.ownerId, item.reference.id])}`;
    while (nodes.some(node => node.id === id) || edges.some(edge => edge.id === id)) id = `_${id}`;
    const automaticY = Math.max(bottom, item.local.y + item.local.height / 2 - 46);
    bottom = automaticY + 108;
    const position = item.incoming ? item.reference.targetPosition : item.reference.sourcePosition;
    const x = position?.x ?? railX;
    const y = position?.y ?? automaticY;
    const node: PuzzleNode = { id, title: item.nodeTitle, note: "", kind: "puzzle", color: "#8264b4",
      x, y, width: 240, height: 92 };
    const edge: DependencyEdge = { id, from: item.incoming ? id : item.localId,
      to: item.incoming ? item.localId : id, label: "", tokenType: "state" };
    return includeHidden || visible.has(item.localId) ? [{ ...item, node, edge }] : [];
  });
}

function referenceRoute(portal: CrossTabPortal) {
  const local = getNode(portal.localId)!;
  const from = portal.incoming ? portal.node : local;
  const to = portal.incoming ? local : portal.node;
  const cached = automaticRoutes?.edges.get(portal.edge.id);
  if (cached) {
    const points = automaticRoutePreview(portal.edge, cached, from, to) ?? pathPointsFromSvgPath(cached.path);
    return { path: orthogonalPath(points), points, arrow: arrowForRoute(points) };
  }
  const start = { x: local.x + local.width, y: local.y + local.height / 2 };
  const end = { x: portal.node.x, y: portal.node.y + portal.node.height / 2 };
  const bend = end.x - 44;
  const points = [start, { x: bend, y: start.y }, { x: bend, y: end.y }, end];
  if (portal.incoming) points.reverse();
  return { path: orthogonalPath(points), points, arrow: arrowForRoute(points) };
}

function renderCrossTabReferences() {
  const portals = crossTabPortals();
  const layer = must<HTMLElement>("#cross-tab-layer");
  if (portals.length) resizeWorld(Math.max(world.width, maxOf(portals.map(item => item.node.x + item.node.width), 0) + 64),
    Math.max(world.height, maxOf(portals.map(item => item.node.y + item.node.height), 0) + 64));
  const available = simulationAvailableNodes();
  layer.innerHTML = `<svg class="cross-tab-paths" width="${world.width}" height="${world.height}" aria-hidden="true">${portals.map(portal => {
    const route = referenceRoute(portal);
    const blocked = available && !available.has(portal.localId) && !completedNodeIds.has(portal.localId);
    return `<g class="cross-tab-connector${blocked ? " simulation-blocked" : ""}" data-node-id="${escapeAttribute(portal.localId)}">
      <path d="${route.path}"/><polygon points="${route.arrow.map(point => `${point.x},${point.y}`).join(" ")}"/></g>`;
  }).join("")}</svg>${portals.map(portal => {
    const blocked = available && !available.has(portal.localId) && !completedNodeIds.has(portal.localId);
    return `<button class="cross-tab-card${blocked ? " simulation-blocked" : ""}" type="button"
      data-node-id="${escapeAttribute(portal.localId)}" data-reference-owner="${escapeAttribute(portal.ownerId)}" data-reference-id="${escapeAttribute(portal.reference.id)}" data-jump-tab="${escapeAttribute(portal.remoteTabId)}" data-jump-node="${escapeAttribute(portal.remoteNodeId)}"
      style="left:${portal.node.x}px;top:${portal.node.y}px;width:${portal.node.width}px;height:${portal.node.height}px"
      title="${escapeAttribute(`Drag to move; click to open ${portal.nodeTitle} in ${portal.tabName}`)}">
      <span class="cross-tab-badge">${portal.incoming ? "From" : "To"} another tab ↗</span>
      <strong>${escapeHtml(portal.nodeTitle)}</strong><span>${escapeHtml(portal.tabName)}</span>
      ${portal.reference.label ? `<small>${escapeHtml(portal.reference.label)}</small>` : ""}</button>`;
  }).join("")}`;
  applyDiagnosticHighlights(layer);
}

function updateReferencePosition(ownerId: string, referenceId: string, incoming: boolean, position: Point) {
  graphTabs = tabsWithActiveGraph().map(tab => tab.id === ownerId ? { ...tab,
    references: tab.references.map(reference => reference.id === referenceId
      ? { ...reference, [incoming ? "targetPosition" : "sourcePosition"]: { ...position } } : reference) } : tab);
  crossTabReferences = graphTabs.find(tab => tab.id === activeGraphTabId)!.references;
}

function beginReferenceDrag(event: PointerEvent) {
  const card = (event.target as Element).closest<HTMLElement>("[data-reference-id]");
  if (event.button !== 0 || !card) return;
  const portal = crossTabPortals().find(portal => portal.ownerId === card.dataset.referenceOwner && portal.reference.id === card.dataset.referenceId);
  if (!portal) return;
  event.stopPropagation();
  suppressReferenceClick = null;
  referenceDragState = { ownerId: portal.ownerId, referenceId: portal.reference.id,
    incoming: portal.incoming, start: getCanvasPoint(event.clientX, event.clientY),
    pointerStart: { x: event.clientX, y: event.clientY }, origin: { x: portal.node.x, y: portal.node.y }, moved: false };
  window.addEventListener("pointermove", handleReferenceDragMove);
  window.addEventListener("pointerup", finishReferenceDrag, { once: true });
  window.addEventListener("pointercancel", finishReferenceDrag, { once: true });
}

function handleReferenceDragMove(event: PointerEvent) {
  const state = referenceDragState;
  if (!state) return;
  if (!state.moved) {
    if (Math.hypot(event.clientX - state.pointerStart.x, event.clientY - state.pointerStart.y) < 5) return;
    beginGraphEdit();
    state.moved = true;
  }
  event.preventDefault();
  const point = getCanvasPoint(event.clientX, event.clientY);
  const coordinate = (value: number) => Math.max(24, snapToGrid ? snapCoordinate(value) : value);
  updateReferencePosition(state.ownerId, state.referenceId, state.incoming,
    { x: coordinate(state.origin.x + point.x - state.start.x), y: coordinate(state.origin.y + point.y - state.start.y) });
  invalidateAutomaticRoutes(true);
  renderEdges();
}

function finishReferenceDrag() {
  const state = referenceDragState;
  referenceDragState = null;
  window.removeEventListener("pointermove", handleReferenceDragMove);
  window.removeEventListener("pointerup", finishReferenceDrag);
  window.removeEventListener("pointercancel", finishReferenceDrag);
  if (!state?.moved) return;
  suppressReferenceClick = { ownerId: state.ownerId, referenceId: state.referenceId, until: Date.now() + 600 };
  render();
  commitGraphEdit();
}

function jumpToTabNode(tabId: string, nodeId: string) {
  switchGraphTab(tabId);
  if (getNode(nodeId)) inspectNodes([nodeId], nodeId);
}

function crossTabInspector(nodeId: string) {
  const tabs = tabsWithActiveGraph();
  const outgoing = crossTabReferences.filter(reference => reference.from === nodeId);
  const choices = tabs.filter(tab => tab.id !== activeGraphTabId).map(tab => {
    const available = tab.nodes.filter(node => !outgoing.some(reference => reference.toTabId === tab.id && reference.toNodeId === node.id));
    return available.length ? `<optgroup label="${escapeAttribute(tab.name)}">${available.map(node =>
      `<option value="${escapeAttribute(JSON.stringify([tab.id, node.id]))}">${escapeHtml(node.title)}</option>`).join("")}</optgroup>` : "";
  }).join("");
  const linked = tabs.flatMap(owner => owner.references.flatMap(reference => {
    const incoming = owner.id !== activeGraphTabId;
    if (incoming ? reference.toTabId !== activeGraphTabId || reference.toNodeId !== nodeId : reference.from !== nodeId) return [];
    const otherTab = tabs.find(tab => tab.id === (incoming ? owner.id : reference.toTabId));
    const otherNode = otherTab?.nodes.find(node => node.id === (incoming ? reference.from : reference.toNodeId));
    if (!otherTab || !otherNode) return [];
    return [`<div class="cross-reference-item"><button type="button" data-jump-tab="${escapeAttribute(otherTab.id)}" data-jump-node="${escapeAttribute(otherNode.id)}">
      ${incoming ? "← From" : "To →"} ${escapeHtml(otherTab.name)} / ${escapeHtml(otherNode.title)} ↗</button>
      <input data-reference-owner="${escapeAttribute(owner.id)}" data-reference-label="${escapeAttribute(reference.id)}"
        value="${escapeAttribute(reference.label)}" placeholder="Optional reference label" aria-label="Label for reference to ${escapeAttribute(otherNode.title)}" />
      <button type="button" class="remove-cross-reference" data-reference-owner="${escapeAttribute(owner.id)}" data-remove-cross-reference="${escapeAttribute(reference.id)}" aria-label="Remove reference to ${escapeAttribute(otherNode.title)}">Remove</button></div>`];
  }));
  return `<section class="cross-tab-editor"><h3>Other tabs</h3><p class="field-help">References link to another graph without affecting this tab’s checks or playthrough.</p>
    <div class="cross-reference-list">${linked.join("")}</div>
    <label for="cross-tab-target">Reference an element</label>
    <select id="cross-tab-target" ${choices ? "" : "disabled"}><option value="">${choices ? "Choose from another tab…" : "No other elements available"}</option>${choices}</select>
    <input id="cross-tab-label" placeholder="Optional reference label" aria-label="Reference label" />
    <button type="button" id="add-cross-reference" class="secondary-button" ${choices ? "" : "disabled"}>Add reference</button></section>`;
}

function invalidateReferenceRoutes() {
  for (const view of graphTabViews.values()) view.routesDirty = true;
  invalidateAutomaticRoutes();
}

function addCrossTabReference(from: string, toTabId: string, toNodeId: string, label = "") {
  if (!getNode(from) || toTabId === activeGraphTabId || !graphTabs.find(tab => tab.id === toTabId)?.nodes.some(node => node.id === toNodeId)) return;
  if (crossTabReferences.some(reference => reference.from === from && reference.toTabId === toTabId && reference.toNodeId === toNodeId)) return;
  withGraphEdit(() => {
    crossTabReferences = [...crossTabReferences, { id: `ref-${crypto.randomUUID()}`, from, toTabId, toNodeId, label: label.trim() }];
    invalidateReferenceRoutes();
    render();
  });
}

function removeCrossTabReference(ownerId: string, referenceId: string) {
  withGraphEdit(() => {
    graphTabs = tabsWithActiveGraph().map(tab => tab.id === ownerId
      ? { ...tab, references: tab.references.filter(reference => reference.id !== referenceId) } : tab);
    crossTabReferences = graphTabs.find(tab => tab.id === activeGraphTabId)!.references;
    invalidateReferenceRoutes();
    render();
  });
}

function captureGraphHistorySnapshot(): GraphHistorySnapshot {
  return {
    project: createProjectDocument(false), activeTabId: activeGraphTabId, inspectorMode,
    selectedNodeIds: [...selectedNodeIds], selectedNodeId, selectedEdgeId, selectedGroupId,
  };
}

function restoreGraphHistorySnapshot(snapshot: GraphHistorySnapshot) {
  rememberActiveTabView();
  graphTabs = snapshot.project.tabs.slice();
  for (const view of graphTabViews.values()) { view.routes = null; view.routesDirty = true; }
  if (currentGraph) currentGraph = { ...currentGraph, title: snapshot.project.title, description: snapshot.project.description };
  loadGraphTab(graphTabs.find(tab => tab.id === snapshot.activeTabId) ?? graphTabs[0]);
  selectedNodeIds = new Set(snapshot.selectedNodeIds);
  selectedNodeId = snapshot.selectedNodeId;
  selectedEdgeId = snapshot.selectedEdgeId;
  selectedGroupId = snapshot.selectedGroupId;
  syncPrimarySelection();
  inspectorMode = snapshot.inspectorMode;
  render();
  noteGraphChanged();
}

function beginGraphEdit() {
  if (currentGraph) edits.begin();
}

function commitGraphEdit() {
  if (edits.commit()) noteGraphChanged();
  updateHistoryControls();
}

function resetGraphHistory() {
  edits.reset();
  updateHistoryControls();
}

function withGraphEdit(action: () => void) {
  beginGraphEdit();
  action();
  commitGraphEdit();
}

function stepHistory(direction: "undo" | "redo") {
  if (!currentGraph) return;
  const snapshot = edits.step(direction);
  if (snapshot) restoreGraphHistorySnapshot(snapshot);
  updateHistoryControls();
}

function undoGraphEdit() { stepHistory("undo"); }
function redoGraphEdit() { stepHistory("redo"); }

function updateHistoryControls() {
  undoButton.disabled = !currentGraph || !edits.canUndo;
  redoButton.disabled = !currentGraph || !edits.canRedo;
  undoButton.title = undoButton.disabled ? "Nothing to undo" : "Undo";
  redoButton.title = redoButton.disabled ? "Nothing to redo" : "Redo";
}

function ensureButtonTooltips(root: ParentNode = document) {
  root.querySelectorAll<HTMLButtonElement>("button").forEach((button) => {
    if (button.title.trim()) {
      return;
    }

    const label = button.getAttribute("aria-label") ?? button.textContent?.replace(/\s+/g, " ").trim();

    if (label) {
      button.title = label;
    }
  });
}

function activeTab() {
  return tabsWithActiveGraph().find(tab => tab.id === activeGraphTabId)!;
}

function updateCopyActions() {
  const hasSelection = !!(selectedNodeIds.size || selectedGroupId);
  must<HTMLElement>("#copy-actions").hidden = !hasSelection && !clipboard;
  must<HTMLButtonElement>("#copy-selection").disabled = !hasSelection;
  must<HTMLButtonElement>("#duplicate-selection").disabled = !hasSelection;
  must<HTMLButtonElement>("#paste-selection").disabled = !clipboard;
  must<HTMLButtonElement>("#paste-selection").title = clipboard ? `Paste ${clipboard.nodes.length} puzzles` : "Copy puzzles first";
}

function copyOrDuplicate(duplicate: boolean) {
  const ids = selectedGroupId ? new Set(getGroup(selectedGroupId)?.nodeIds) : selectedNodeIds;
  if (!ids.size) return;
  const copy = copySelection(activeTab(), ids);
  if (duplicate) pasteSelection(copy);
  else { clipboard = copy; updateCopyActions(); }
}

function pasteSelection(copy: SelectionCopy) {
  if (!currentGraph || !copy.nodes.length) return;
  commitGraphEdit();
  const added = instantiateCopy(copy, activeTab());
  withGraphEdit(() => {
    nodes = nodes.concat(added.nodes);
    edges = edges.concat(added.edges);
    groups = groups.concat(added.groups);
    clearSavedAutomaticRoutes();
    invalidateAutomaticRoutes();
    const bounds = measureGraphBounds(nodes, edges);
    resizeWorld(Math.max(world.width, bounds.width), Math.max(world.height, bounds.height));
    const ids = added.nodes.map(node => node.id);
    focusNodeIds = null;
    skippedId = null;
    clearDiagnosticSelection();
    pendingConnectionFrom = null;
    activeTool = "select";
    activeCenterTab = "chart";
    setSelectedNodes(ids);
    render();
    revealNodesAtCurrentZoom(ids);
  });
}

must<HTMLElement>("#copy-selection").addEventListener("click", () => copyOrDuplicate(false));
must<HTMLElement>("#duplicate-selection").addEventListener("click", () => copyOrDuplicate(true));
must<HTMLElement>("#paste-selection").addEventListener("click", () => { if (clipboard) pasteSelection(clipboard); });

function addNodeAt(x: number, y: number) {
  withGraphEdit(() => {
    const position = positionNodeForPlacement(x, y);
    const node: PuzzleNode = {
      id: `n-custom-${nodeSerial}`,
      title: `Puzzle ${nodeSerial}`,
      note: "Describe the player action and the dependency token it creates.",
      kind: "puzzle",
      color: defaultNodeColor("puzzle"),
      x: position.x,
      y: position.y,
      width: DEFAULT_NODE_WIDTH,
      height: DEFAULT_NODE_HEIGHT,
    };

    nodeSerial += 1;
    nodes = [...nodes, node];
    clearSavedAutomaticRoutes();
    invalidateAutomaticRoutes();
    if (focusNodeIds) focusNodeIds = new Set([...focusNodeIds, node.id]);
    selectOnlyNode(node.id);
    activeTool = "select";
    nodeGhostPosition = null;
    render();
  });
}

function addDependency(from: string, to: string) {
  if (from === to || edges.some((edge) => edge.from === from && edge.to === to)) {
    pendingConnectionFrom = null;
    setTool("select");
    return;
  }

  withGraphEdit(() => {
    const edge: DependencyEdge = {
      id: `e-custom-${edgeSerial}`,
      from,
      to,
      label: "",
      tokenType: "state",
    };

    edgeSerial += 1;
    edges = [...edges, edge];
    invalidateAutomaticRoutes();
    selectOnlyEdge(edge.id);
    pendingConnectionFrom = null;
    activeTool = "select";
    render();
  });
}

async function createNewGraph() {
  if (!(await confirmLeaveGraph())) return;
  clearRecovery();
  openGraphDocument({
    format: "depdoodle.graph", version: 2, title: "Untitled Project",
    tabs: [{ id: "tab-1", name: "Tab 1", description: "", world: { ...EMPTY_GRAPH_WORLD },
      nodes: [], edges: [], groups: [], references: [] }],
  }, "Unsaved graph", false);
}

async function handleGraphFileInput() {
  const file = graphFileInput.files?.[0];
  graphFileInput.value = "";

  if (!file) {
    return;
  }

  try {
    const document = normalizeProjectDocument(JSON.parse(await file.text()));
    if (!(await confirmLeaveGraph())) return;
    clearRecovery();
    openGraphDocument(document, file.name);
  } catch (error) {
    window.alert(error instanceof Error ? error.message : "Unable to load graph file.");
  }
}

function openGraphDocument(document: ProjectDocument, sourceName: string, updateRecent = true, filePath?: string) {
  const normalized = normalizeProjectDocument(document);
  documentSession += 1;
  cancelRecoveryTimer();
  clipboard = null;
  graphTabViews.clear();
  graphTabs = normalized.tabs.map(cloneTab);
  currentGraph = { title: normalized.title, sourceName, description: normalized.description, filePath };
  loadGraphTab(graphTabs[0]);
  resetGraphHistory();
  canvasScroll.scrollLeft = 0;
  canvasScroll.scrollTop = 0;
  if (updateRecent) rememberGraph(normalized, sourceName, filePath);
  savedProject = createProjectDocument(false);
  savedDocumentKey = documentDataKey(savedProject);
  render();
  updateSaveStatus();
}

async function showWelcomeScreen() {
  if (!(await confirmLeaveGraph())) return;
  clearRecovery();
  documentSession += 1;
  currentGraph = null;
  savedProject = null;
  clearDiagnosticSelection();
  clearSelection();
  activeTool = "select";
  nodeGhostPosition = null;
  selectionBoxState = null;
  renderSelectionBox();
  resetGraphHistory();
  setExportMenuOpen(false);
  activeCenterTab = "chart";
  render();
}

function hasUnsavedChanges() {
  if (!currentGraph) return false;
  const project = createProjectDocument(false);
  return savedProject ? !sameProject(project, savedProject) : documentDataKey(project) !== savedDocumentKey;
}

function cancelRecoveryTimer() {
  if (recoveryTimer !== null) window.clearTimeout(recoveryTimer);
  recoveryTimer = null;
}

function noteGraphChanged() {
  if (!currentGraph) return;
  cancelRecoveryTimer();
  recoveryTimer = window.setTimeout(persistRecovery, 300);
  updateSaveStatus();
}

function persistRecovery() {
  cancelRecoveryTimer();
  if (!currentGraph) return;
  try {
    if (!hasUnsavedChanges()) localStorage.removeItem(RECOVERY_STORAGE_KEY);
    else localStorage.setItem(RECOVERY_STORAGE_KEY, JSON.stringify({ document: createProjectDocument(false),
      sourceName: currentGraph.sourceName, filePath: currentGraph.filePath, savedKey: savedDocumentKey }));
    recoveryAvailable = true;
  } catch { recoveryAvailable = false; }
  updateSaveStatus();
}

function clearRecovery() {
  cancelRecoveryTimer();
  try { localStorage.removeItem(RECOVERY_STORAGE_KEY); } catch { /* Storage can be disabled. */ }
}

function updateSaveStatus() {
  const status = document.querySelector<HTMLElement>("#save-status");
  if (!status) return;
  status.textContent = !currentGraph ? "" : saving ? "Saving…" : hasUnsavedChanges()
    ? recoveryAvailable ? "Unsaved changes" : "Unsaved · recovery unavailable"
    : currentGraph.sourceName === "Unsaved graph" ? "Unsaved graph" : "Saved";
}

function graphChoice(title: string, message: string, choices: Array<[string, string]>): Promise<string> {
  return new Promise(resolve => {
    const dialog = document.createElement("dialog");
    dialog.className = "save-dialog";
    dialog.setAttribute("aria-labelledby", "save-prompt-title");
    dialog.innerHTML = `<form method="dialog"><h2 id="save-prompt-title">${escapeHtml(title)}</h2>
      <p>${escapeHtml(message)}</p><div class="dialog-actions">${choices.map(([value, label], index) =>
        `<button value="${escapeAttribute(value)}" ${index === 0 ? "autofocus" : ""}>${escapeHtml(label)}</button>`).join("")}</div></form>`;
    dialog.addEventListener("close", () => { const value = dialog.returnValue; dialog.remove(); resolve(value); }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
  });
}

function openRecoveryDraft() {
  const recovery = readRecovery();
  if (!recovery) return;
  openGraphDocument(recovery.document, recovery.sourceName, false, recovery.filePath);
  savedProject = null;
  savedDocumentKey = recovery.savedKey;
  noteGraphChanged();
}

async function confirmLeaveGraph() {
  if (!currentGraph && readRecovery()) {
    const choice = await graphChoice("An unsaved draft is available", "Recover your previous work before opening another graph, or discard the draft.",
      [["cancel", "Cancel"], ["discard", "Discard draft"], ["recover", "Recover draft"]]);
    if (choice === "recover") openRecoveryDraft();
    return choice === "discard";
  }
  if (!hasUnsavedChanges()) return true;
  persistRecovery();
  const choice = await graphChoice("Save your changes?", "Your changes have not been saved to a graph file.",
    [["cancel", "Cancel"], ["discard", "Discard changes"], ["save", "Save"]]);
  if (choice === "discard") return true;
  return choice === "save" && await saveGraph() && !hasUnsavedChanges();
}

async function openGraphFile(defaultPath?: string) {
  if (!isTauriRuntime()) { graphFileInput.click(); return; }
  const path = await showOpenDialog({ title: "Open DepDoodle Project", defaultPath,
    multiple: false, directory: false, filters: [{ name: "DepDoodle", extensions: ["depdoodle", "json"] }] });
  if (typeof path !== "string") return;
  try {
    const graph = await readProjectFile(path);
    if (!(await confirmLeaveGraph())) return;
    clearRecovery();
    openGraphDocument(graph, filePathDisplayName(path), true, path);
  } catch (error) { window.alert(error instanceof Error ? error.message : "Unable to open graph."); }
}

function refreshNodeDetails(id: string, field: "title" | "note" | "difficulty" | "color") {
  const node = getNode(id);
  if (!node) return;
  const box = [...nodeLayer.querySelectorAll<HTMLElement>(".node")].find(el => el.dataset.nodeId === id);
  if (box) {
    if (field === "title") {
      box.querySelector("h3")!.textContent = node.title;
      const solve = box.querySelector("[data-toggle-solved]");
      solve?.setAttribute("aria-label", (completedNodeIds.has(id) ? "Undo completion of " : "Mark solved: ") + node.title);
      box.querySelectorAll<HTMLElement>("[data-resize-corner]").forEach(handle =>
        handle.setAttribute("aria-label", "Resize " + node.title + " from " +
          nodeResizeCornerLabel(handle.dataset.resizeCorner as NodeResizeCorner) + " corner"));
    }
    if (field === "note") box.querySelector("p")!.textContent = node.note;
    if (field === "color") box.style.setProperty("--node-color", nodeColor(node));
    if (field === "difficulty") {
      const footer = box.querySelector(".node-footer")!;
      footer.querySelector(".difficulty")?.remove();
      if (node.difficulty !== undefined) {
        const label = document.createElement("span");
        label.className = "difficulty";
        label.textContent = "Difficulty " + node.difficulty;
        footer.insertBefore(label, footer.querySelector("button"));
      }
    }
  }
  if (field === "title") {
    if (skippedId) renderImpact();
    renderWarnings(analyzeGraph());
    renderSimulation();
  }
  if ((field === "title" || field === "note") && must<HTMLInputElement>("#node-search").value) renderExplorer();
  if (activeCenterTab === "pacing" && field !== "note") {
    const bar = [...pacingBoard.querySelectorAll<HTMLElement>(".pacing-bar")].find(el => el.dataset.nodeId === id);
    if (!bar) return;
    if (field === "title") {
      bar.querySelector(".pacing-bar-title")!.textContent = node.title;
      bar.title = node.title + bar.dataset.detail;
      delete bar.dataset.hasSafeCount;
    }
    if (field === "color") bar.style.setProperty("--node-color", nodeColor(node));
    if (field === "difficulty") {
      const meta = bar.querySelector(".pacing-bar-meta")!;
      meta.textContent = meta.textContent!.replace(/ · D[0-9.]+$/, "") + (node.difficulty ? " · D" + node.difficulty : "");
    }
  }
}

function setSaveMenu(open: boolean) {
  must<HTMLElement>("#save-menu").hidden = !open;
  must<HTMLElement>("#save-options").setAttribute("aria-expanded", String(open));
}
must<HTMLElement>("#save-options").addEventListener("click", event => {
  event.stopPropagation();
  setExportMenuOpen(false);
  setSaveMenu(must<HTMLElement>("#save-menu").hidden);
});
document.addEventListener("click", () => setSaveMenu(false));
must<HTMLElement>("#save-as").addEventListener("click", () => { void saveGraph(true); });
for (const id of ["#versions", "#welcome-versions"]) {
  must<HTMLElement>(id).addEventListener("click", () => { void showSnapshots(); });
}

async function showSnapshots() {
  const session = documentSession;
  const panel = showPanel("Project snapshots", `
    <p>These named versions stay on this device. Open a copy to experiment without changing the saved file.</p>
    ${currentGraph ? `<form class="version-form"><input aria-label="Snapshot name" placeholder="Snapshot name" required maxlength="120">
      <button type="submit">Create snapshot</button></form>` : ""}
    <p role="status"></p><div class="version-list"></div>`);
  const status = panel.querySelector<HTMLElement>("[role=status]")!;
  const list = panel.querySelector<HTMLElement>(".version-list")!;
  const form = panel.querySelector("form");
  const failed = () => { status.textContent = "Could not access local snapshots. Check available storage and save a project file."; };
  async function refresh() {
    const versions = await snapshots();
    list.innerHTML = versions.map(row => `<div class="version-row">
      <div><strong>${escapeHtml(row.name)}</strong><small>${escapeHtml(row.project)} · ${new Date(row.created).toLocaleString()}</small></div>
      <button data-open-version="${escapeAttribute(row.id)}">Open copy</button>
      <button data-delete-version="${escapeAttribute(row.id)}" aria-label="Delete ${escapeAttribute(row.name)}">Delete</button></div>`).join("") || "<p>No snapshots yet.</p>";
  }
  form?.addEventListener("submit", async event => {
    event.preventDefault();
    const input = form.querySelector("input")!;
    if (!input.value.trim() || session !== documentSession) return;
    const button = form.querySelector("button")!;
    button.disabled = true;
    try {
      await saveSnapshot(input.value.trim(), createProjectDocument(false));
      input.value = "";
      status.textContent = "Snapshot created.";
      await refresh();
    } catch { failed(); } finally { button.disabled = false; }
  });
  list.addEventListener("click", async event => {
    const button = (event.target as Element).closest("button");
    if (!button || session !== documentSession) return;
    button.disabled = true;
    try {
      const { openVersion, deleteVersion } = button.dataset;
      if (deleteVersion) {
        const name = button.closest(".version-row")!.querySelector("strong")!.textContent;
        if (await graphChoice("Delete snapshot?", `Delete “${name}” from this device?`, [["cancel", "Cancel"], ["delete", "Delete"]]) === "delete") {
          await deleteSnapshot(deleteVersion);
          await refresh();
        }
      } else if (openVersion) {
        const project = await snapshot(openVersion);
        if (!panel.open || session !== documentSession) return;
        panel.close();
        if (!(await confirmLeaveGraph()) || session !== documentSession) return;
        clearRecovery();
        openGraphDocument(project, "Unsaved graph", false);
        savedProject = null;
        savedDocumentKey = "";
        persistRecovery();
      }
    } catch { failed(); } finally { button.disabled = false; }
  });
  try { await refresh(); } catch { failed(); }
}

function setExportMenuOpen(open: boolean) {
  exportMenuOpen = open && currentGraph !== null;
  exportMenu.hidden = !exportMenuOpen;
  exportButton.setAttribute("aria-expanded", String(exportMenuOpen));
}

async function saveGraph(saveAs = false): Promise<boolean> {
  if (!currentGraph || saving) return false;
  commitGraphEdit();
  saving = true;
  const session = documentSession;
  const document = createProjectDocument(false);
  const key = documentDataKey(document);
  updateSaveStatus();
  try {
    const destination = await writeProjectFile(document, currentGraph, saveAs, isTauriRuntime());
    if (!destination || session !== documentSession || !currentGraph) return false;
    currentGraph = { ...currentGraph, ...destination };
    rememberGraph(document, destination.sourceName, destination.filePath);
    const projectFile = inspector.querySelector("#project-file");
    if (projectFile) projectFile.textContent = currentGraph.sourceName;
    savedProject = document;
    savedDocumentKey = key;
    if (!hasUnsavedChanges()) clearRecovery();
    else persistRecovery();
    return true;
  } catch (error) {
    window.alert(error instanceof Error ? error.message : "Unable to save graph.");
    return false;
  } finally {
    saving = false;
    updateSaveStatus();
  }
}

async function exportGraph(format: ExportFormat) {
  if (!currentGraph) return;
  const session = documentSession;
  const tabId = activeGraphTabId;
  try {
    await ensureAutomaticRouting();
    if (session !== documentSession || tabId !== activeGraphTabId || !currentGraph) return;
    const tabName = graphTabs.find(tab => tab.id === tabId)?.name ?? "Graph";
    const projectBase = graphFilenameBase(currentGraph.title, currentGraph.sourceName);
    const basename = graphTabs.length > 1 ? `${projectBase} - ${graphFilenameBase(tabName, "")}` : projectBase;
    const extension = extensionForExportFormat(format);
    const filename = `${basename}.${extension}`;
    // Capture the active graph before a file dialog or encoding yields control.
    const blob = await exporter().blobForExportFormat(format);
    if (isTauriRuntime()) {
      const filePath = await showSaveDialog({
        title: `Export ${tabName} as ${format.toUpperCase()}`, defaultPath: filename,
        filters: [filterForExportFormat(format)], canCreateDirectories: true,
      });
      if (!filePath) return;
      await writeFile(ensureFileExtension(filePath, extension, acceptedExtensionsForExportFormat(format)),
        new Uint8Array(await blob.arrayBuffer()));
      return;
    }
    downloadBlob(blob, filename);
  } catch (error) {
    window.alert(error instanceof Error ? error.message : "Unable to export chart.");
  }
}

function createGraphDocument(): GraphDocumentV1 {
  const description = currentGraph?.description?.trim();

  return {
    format: "depdoodle.graph",
    version: 1,
    title: currentGraph?.title.trim() || "Untitled Project",
    ...(description ? { description } : {}),
    world: { ...world },
    nodes: nodes.map((node) => ({ ...node })),
    edges: edges.map(cloneEdge),
    groups: groups.map(cloneGroup),
  };
}

function exporter() {
  return createExporter({ groups, themeMode, visibleNodes, visibleEdges, groupBounds, crossTabPortals, referenceRoute,
    analyzeGraph, incomingEdges, outgoingEdges, routeForEdge, refreshAutomaticRoutesIfNeeded });
}
function renderGraphToCanvas() { return exporter().renderGraphToCanvas(); }
function renderGraphToSvgBlob() { return exporter().renderGraphToSvgBlob(); }

function routeForEdge(edge: DependencyEdge): RoutedEdgeLayout | null {
  if (!edge.manualRoute && edge.automaticRoute) {
    const { points, labelPosition } = edge.automaticRoute;
    const label = pointAtPolylinePosition(points, edge.manualLabelPosition ?? labelPosition);
    return { path: orthogonalPath(points), arrowPoints: arrowForRoute(points), labelX: label.x, labelY: label.y };
  }
  const baseRoute = baseRouteForEdge(edge);

  if (!baseRoute) {
    return null;
  }

  const manualPoints = edge.manualRoute ? routePointsForEdge(edge, edge.manualRoute)
    : automaticRoutePreview(edge, baseRoute);

  if (!manualPoints) {
    const basePoints = pathPointsFromSvgPath(baseRoute.path);
    const manualLabelPoint =
      typeof edge.manualLabelPosition === "number"
        ? pointAtPolylinePosition(basePoints, edge.manualLabelPosition)
        : null;

    return manualLabelPoint
      ? {
          ...baseRoute,
          labelX: manualLabelPoint.x,
          labelY: manualLabelPoint.y,
        }
      : baseRoute;
  }

  const labelPoint =
    typeof edge.manualLabelPosition === "number"
      ? pointAtPolylinePosition(manualPoints, edge.manualLabelPosition)
      : pointAtPolylinePosition(manualPoints, edge.manualRoute ? 0.5
        : nearestPolylinePosition({ x: baseRoute.labelX, y: baseRoute.labelY }, pathPointsFromSvgPath(baseRoute.path)));

  return {
    path: orthogonalPath(manualPoints),
    arrowPoints: arrowForRoute(manualPoints),
    labelX: labelPoint.x,
    labelY: labelPoint.y,
  };
}

// While D2 is working, retain its chosen ports and bend directions. Reattaching
// by guessing a side from the next bend made ports flip during an otherwise
// unchanged drag, and moving every label to the midpoint added another jump.
function automaticRoutePreview(edge: DependencyEdge, route: RoutedEdgeLayout,
  from: Pick<PuzzleNode, "x" | "y" | "width" | "height"> | undefined = getNode(edge.from),
  to: Pick<PuzzleNode, "x" | "y" | "width" | "height"> | undefined = getNode(edge.to)): Point[] | null {
  const oldFrom = automaticRoutes?.nodes.get(edge.from), oldTo = automaticRoutes?.nodes.get(edge.to);
  if (!oldFrom || !oldTo || !from || !to) return null;
  const unchanged = (before: RoutedNodeLayout, after: Pick<PuzzleNode, "x" | "y" | "width" | "height">) =>
    before.x === after.x && before.y === after.y && before.width === after.width && before.height === after.height;
  if (unchanged(oldFrom, from) && unchanged(oldTo, to)) return null;
  const points = pathPointsFromSvgPath(route.path);
  if (points.length < 2) return null;
  const fromDelta = { x: from.x - oldFrom.x, y: from.y - oldFrom.y };
  const toDelta = { x: to.x - oldTo.x, y: to.y - oldTo.y };
  if (fromDelta.x === toDelta.x && fromDelta.y === toDelta.y &&
      from.width === oldFrom.width && from.height === oldFrom.height &&
      to.width === oldTo.width && to.height === oldTo.height) {
    return points.map(point => translatePoint(point, fromDelta));
  }
  const startHorizontal = Math.abs(points[0].y - points[1].y) < 0.1;
  const endHorizontal = Math.abs(points[points.length - 1].y - points[points.length - 2].y) < 0.1;
  if (points.length === 3 && startHorizontal === endHorizontal) {
    points.splice(2, 0, { ...points[1] });
  }
  const movePort = (point: Point, before: RoutedNodeLayout, after: Pick<PuzzleNode, "x" | "y" | "width" | "height">) => ({
    x: after.x + (point.x - before.x) * after.width / before.width,
    y: after.y + (point.y - before.y) * after.height / before.height,
  });
  points[0] = movePort(points[0], oldFrom, from);
  points[points.length - 1] = movePort(points[points.length - 1], oldTo, to);
  if (points.length === 2) {
    const [start, end] = points;
    if (!isOrthogonalSegment(start, end)) {
      if (startHorizontal) {
        const x = (start.x + end.x) / 2;
        points.splice(1, 0, { x, y: start.y }, { x, y: end.y });
      } else {
        const y = (start.y + end.y) / 2;
        points.splice(1, 0, { x: start.x, y }, { x: end.x, y });
      }
    }
  } else {
    if (startHorizontal) points[1].y = points[0].y;
    else points[1].x = points[0].x;
    if (endHorizontal) points[points.length - 2].y = points[points.length - 1].y;
    else points[points.length - 2].x = points[points.length - 1].x;
  }
  return compactRoutePoints(points);
}

function baseRouteForEdge(edge: DependencyEdge): RoutedEdgeLayout | null {
  const routed = automaticRoutes?.edges.get(edge.id);
  if (routed) return routed;
  const from = getNode(edge.from);
  const to = getNode(edge.to);

  if (!from || !to) {
    return null;
  }

  const start = { x: from.x + from.width, y: from.y + from.height / 2 };
  const end = { x: to.x, y: to.y + to.height / 2 };

  return {
    path: `M ${round(start.x)} ${round(start.y)} L ${round(end.x)} ${round(end.y)}`,
    arrowPoints: arrowForLine(start, end),
    labelX: (start.x + end.x) / 2,
    labelY: (start.y + end.y) / 2,
  };
}

function routePointsForEdge(edge: DependencyEdge, points: Point[]) {
  const routePoints = compactRoutePoints(points);

  if (routePoints.length < 2) {
    return null;
  }

  const from = getNode(edge.from);
  const to = getNode(edge.to);

  if (!from || !to) {
    return routePoints;
  }

  const adjusted = routePoints.map((point) => ({ ...point }));
  adjusted[0] = anchorPointForNode(from, adjusted[1]);
  adjusted[adjusted.length - 1] = anchorPointForNode(to, adjusted[adjusted.length - 2]);

  return compactRoutePoints(orthogonalizeEndpointSegments(adjusted, from, to));
}

function movedRoutePoints(state: EdgeRouteDragState, point: Point) {
  const points = state.originalPoints.map((routePoint) => ({ ...routePoint }));
  const start = points[state.segmentIndex];
  const end = points[state.segmentIndex + 1];

  if (!start || !end) {
    return points;
  }

  const deltaX = point.x - state.startPoint.x;
  const deltaY = point.y - state.startPoint.y;

  if (state.orientation === "horizontal") {
    const nextY = routeDragCoordinate((start.y + end.y) / 2 + deltaY, "y");
    points[state.segmentIndex] = { ...start, y: nextY };
    points[state.segmentIndex + 1] = { ...end, y: nextY };
  } else if (state.orientation === "vertical") {
    const nextX = routeDragCoordinate((start.x + end.x) / 2 + deltaX, "x");
    points[state.segmentIndex] = { ...start, x: nextX };
    points[state.segmentIndex + 1] = { ...end, x: nextX };
  } else {
    points[state.segmentIndex] = clampPointToWorld({ x: start.x + deltaX, y: start.y + deltaY });
    points[state.segmentIndex + 1] = clampPointToWorld({ x: end.x + deltaX, y: end.y + deltaY });
  }

  return cleanManualRoutePoints(points);
}

function cleanManualRoutePoints(points: Point[]) {
  return simplifyRoutePoints(manhattanizeRoutePoints(compactRoutePoints(points.map(clampPointToWorld))));
}

function routeDragCoordinate(value: number, axis: "x" | "y") {
  const max = axis === "x" ? world.width : world.height;

  if (snapToGrid) {
    return snapCoordinateWithin(value, 0, max);
  }

  return clamp(value, 0, max);
}

function clampPointToWorld(point: Point): Point {
  return {
    x: clamp(point.x, 0, world.width),
    y: clamp(point.y, 0, world.height),
  };
}

function isTauriRuntime() {
  return isTauri();
}

async function confirmAutoLayout() {
  if (isTauriRuntime()) {
    return ask(AUTO_LAYOUT_CONFIRM_MESSAGE, {
      title: "Auto Layout",
      kind: "warning",
      okLabel: "Auto Layout",
      cancelLabel: "Cancel",
    });
  }

  return window.confirm(AUTO_LAYOUT_CONFIRM_MESSAGE);
}

async function autoArrange() {
  if (layoutActionRunning || !currentGraph) return;
  const session = documentSession;
  const tabId = activeGraphTabId;
  layoutActionRunning = true;
  try {
    if (!(await confirmAutoLayout()) || (session !== documentSession || tabId !== activeGraphTabId)) return;
    const revision = router.revision;
    try {
      const portals = crossTabPortals(true);
      const layout = await computeRoutedLayout("auto");
      if ((session !== documentSession || tabId !== activeGraphTabId) || revision !== router.revision) return;
      withGraphEdit(() => {
        nodes = nodes.map(node => {
          const position = layout.nodes.get(node.id);
          return position ? { ...node, x: position.x, y: position.y } : node;
        });
        // Reference cards take part in layout as local visual endpoints. Save
        // this end's position alongside the nodes so rendering and reopening
        // use the same non-overlapping geometry returned by D2.
        for (const portal of portals) {
          const position = layout.nodes.get(portal.node.id);
          if (position) updateReferencePosition(portal.ownerId, portal.reference.id, portal.incoming,
            { x: position.x, y: position.y });
        }
        acceptRoutedLayout(layout);
        routingError = null;
        canvasScroll.scrollLeft = 0;
        canvasScroll.scrollTop = 0;
        render();
      });
    } catch (error) {
      if ((session !== documentSession || tabId !== activeGraphTabId)) return;
      routingError = error instanceof Error ? error.message : "Unable to arrange this graph.";
      render();
    }
  } finally { layoutActionRunning = false; }
}

async function rerouteConnections() {
  if (layoutActionRunning || !currentGraph || !visibleEdges().length) return;
  const session = documentSession;
  const tabId = activeGraphTabId;
  layoutActionRunning = true;
  try {
    const visibleIds = new Set(visibleEdges().map(edge => edge.id));
    const confirmed = isTauriRuntime()
      ? await ask(REROUTE_CONFIRM_MESSAGE, { title: "Reroute connections", kind: "warning", okLabel: "Reroute", cancelLabel: "Cancel" })
      : window.confirm(REROUTE_CONFIRM_MESSAGE);
    if (!confirmed || (session !== documentSession || tabId !== activeGraphTabId)) return;
    const revision = router.revision;
    try {
      const layout = await computeRoutedLayout("fixed");
      if ((session !== documentSession || tabId !== activeGraphTabId) || revision !== router.revision) return;
      withGraphEdit(() => {
        acceptRoutedLayout(layout, visibleIds);
        routingError = null;
        render();
      });
    } catch (error) {
      if ((session !== documentSession || tabId !== activeGraphTabId)) return;
      routingError = error instanceof Error ? error.message : "Unable to reroute connections.";
      render();
    }
  } finally { layoutActionRunning = false; }
}

// Persist generated geometry for reopen/export without turning it into a
// manual override. A later box edit invalidates these snapshots and reroutes.
function acceptRoutedLayout(layout: RoutedLayout, scope?: Set<string>) {
  router.invalidate();
  edges = edges.map(edge => {
    if (scope && !scope.has(edge.id)) return edge;
    const route = layout.edges.get(edge.id);
    if (!route) return edge;
    const points = compactRoutePoints(pathPointsFromSvgPath(route.path));
    if (points.length < 2) return edge;
    const { manualRoute: _manual, manualLabelPosition: _label, ...rest } = edge;
    return { ...rest, automaticRoute: { points,
      labelPosition: nearestPolylinePosition({ x: route.labelX, y: route.labelY }, points) } };
  });
  if (scope && automaticRoutes) {
    for (const edge of edges) {
      const previous = automaticRoutes.edges.get(edge.id);
      if (!scope.has(edge.id) && previous) layout.edges.set(edge.id, previous);
    }
  }
  automaticRoutes = layout;
  automaticRoutesDirty = false;
  resizeWorld(Math.max(world.width, layout.width), Math.max(world.height, layout.height));
}

function deleteSelection() {
  if (selectedGroupId) {
    void deleteGroupWithConfirmation(selectedGroupId);
    return;
  }

  if (selectedNodeIds.size > 0) {
    withGraphEdit(() => {
      const nodeIds = new Set(selectedNodeIds);

      if (nodeIds.size === 0) {
        return;
      }

      deleteNodesById(nodeIds);
      clearSelection();
      render();
    });
    return;
  }

  if (selectedEdgeId) {
    withGraphEdit(() => {
      const edgeId = selectedEdgeId;

      if (!edgeId) {
        return;
      }

      edges = edges.filter((edge) => edge.id !== edgeId);
      invalidateAutomaticRoutes();
      clearSelection();
      render();
    });
  }
}

function createGroupFromSelection() {
  const nodeIds = [...selectedNodeIds].filter((nodeId) => getNode(nodeId));

  if (nodeIds.length < 2) {
    return;
  }

  withGraphEdit(() => {
    const selectedIds = new Set(nodeIds);
    const group: PuzzleGroup = {
      id: `g-custom-${groupSerial}`,
      name: `Group ${groupSerial}`,
      color: defaultGroupColor(groupSerial),
      nodeIds,
      hidden: false,
    };

    groupSerial += 1;
    groups = [
      ...groups
        .map((candidate) => ({
          ...candidate,
          nodeIds: candidate.nodeIds.filter((nodeId) => !selectedIds.has(nodeId)),
        }))
        .filter((candidate) => candidate.nodeIds.length > 0),
      group,
    ];
    selectOnlyGroup(group.id);
    render();
  });
}

function toggleGroupHidden(groupId: string) {
  const group = getGroup(groupId);

  if (!group) {
    return;
  }

  withGraphEdit(() => {
    updateGroup(groupId, { hidden: !group.hidden });
    selectOnlyGroup(groupId);
    render();
  });
}

function ungroup(groupId: string) {
  const group = getGroup(groupId);

  if (!group) {
    return;
  }

  withGraphEdit(() => {
    groups = groups.filter((candidate) => candidate.id !== groupId);
    setSelectedNodes(group.nodeIds, group.nodeIds[0]);
    render();
  });
}

async function deleteGroupWithConfirmation(groupId: string) {
  const group = getGroup(groupId);

  if (!group) {
    return;
  }

  const memberCount = group.nodeIds.filter((nodeId) => getNode(nodeId)).length;
  const message = `Delete "${group.name || "Untitled group"}" and its ${memberCount} nodes? This also removes connected dependencies.`;
  const confirmed = isTauriRuntime()
    ? await ask(message, {
        title: "Delete Group",
        kind: "warning",
        okLabel: "Delete",
        cancelLabel: "Cancel",
      })
    : window.confirm(message);

  if (!confirmed) {
    return;
  }

  withGraphEdit(() => {
    deleteNodesById(new Set(group.nodeIds));
    groups = groups.filter((candidate) => candidate.id !== groupId);
    clearSelection();
    render();
  });
}

function deleteNodesById(nodeIds: Set<string>) {
  clearSavedAutomaticRoutes();
  graphTabs = tabsWithActiveGraph().map(tab => ({ ...tab, references: tab.references.filter(reference =>
    !(tab.id === activeGraphTabId && nodeIds.has(reference.from)) &&
    !(reference.toTabId === activeGraphTabId && nodeIds.has(reference.toNodeId))) }));
  crossTabReferences = graphTabs.find(tab => tab.id === activeGraphTabId)!.references;
  invalidateReferenceRoutes();
  nodes = nodes.filter((node) => !nodeIds.has(node.id));
  edges = edges.filter((edge) => !nodeIds.has(edge.from) && !nodeIds.has(edge.to));
  groups = groups
    .map((group) => ({
      ...group,
      nodeIds: group.nodeIds.filter((nodeId) => !nodeIds.has(nodeId)),
    }))
    .filter((group) => group.nodeIds.length > 0);

  if (selectedGroupId && !groups.some((group) => group.id === selectedGroupId)) {
    selectedGroupId = null;
  }

}

function render() {
  refreshPlaythrough();
  renderAppMode();

  if (!currentGraph) {
    renderWelcome();
    ensureButtonTooltips();
    hydrateIcons();
    return;
  }

  refreshAutomaticRoutesIfNeeded();
  const analysis = analyzeGraph();

  renderGraphTabs();
  renderProjectHeading();
  renderCenterTabs();
  renderToolbar();
  renderGroups();
  renderEdges();
  renderNodes(analysis);
  renderSelectionBox();
  renderMetrics(analysis);
  renderWidthBars(analysis);
  renderWarnings(analysis);
  if (activeCenterTab === "pacing") renderPacingView(analysis);
  renderInspector();
  renderExplorer();
  renderSimulation();
  renderImpact();
  updateSaveStatus();
  ensureButtonTooltips();
  hydrateIcons();
}

function renderAppMode() {
  const isWelcome = !currentGraph;
  appShell.classList.toggle("is-welcome", isWelcome);
  welcomeScreen.hidden = !isWelcome;
  workbench.hidden = isWelcome;
}

function renderCenterTabs() {
  const chartButton = must<HTMLButtonElement>("#view-chart");
  const pacingButton = must<HTMLButtonElement>("#view-pacing");
  const isChart = activeCenterTab === "chart";

  chartPanel.hidden = !isChart;
  pacingPanel.hidden = isChart;

  chartButton.classList.toggle("active", isChart);
  pacingButton.classList.toggle("active", !isChart);
  chartButton.setAttribute("aria-selected", String(isChart));
  pacingButton.setAttribute("aria-selected", String(!isChart));
  chartButton.tabIndex = isChart ? 0 : -1;
  pacingButton.tabIndex = isChart ? -1 : 0;
}

function renderWelcome() {
  must<HTMLButtonElement>("#recover-draft").hidden = !readRecovery();
  clearRecentButton.hidden = recentGraphs.length === 0;

  if (recentGraphs.length === 0) {
    recentList.innerHTML = `
      <p class="recent-empty">No recent graphs yet. Start a new graph or load a graph file.</p>
    `;
    return;
  }

  recentList.innerHTML = recentGraphs
    .map(
      (recent) => `
        <div class="recent-item" data-recent-id="${escapeAttribute(recent.id)}">
          <button class="recent-open" type="button" data-recent-open="${escapeAttribute(recent.id)}" title="Open ${escapeAttribute(recent.title)}">
            <strong>${escapeHtml(recent.title)}</strong>
            <span>${escapeHtml(recent.sourceName)}</span>
          </button>
          <button class="recent-delete" type="button" data-recent-delete="${escapeAttribute(recent.id)}" title="Remove from recent files" aria-label="Remove ${escapeAttribute(recent.title)} from recent files">
            <i data-lucide="trash-2"></i>
          </button>
        </div>
      `,
    )
    .join("");

  recentList.querySelectorAll<HTMLButtonElement>(".recent-open").forEach((button) => {
    button.addEventListener("click", async () => {
      const recent = recentGraphs.find((candidate) => candidate.id === button.dataset.recentOpen);

      if (!recent) {
        return;
      }

      const session = documentSession;
      if (!(await confirmLeaveGraph()) || session !== documentSession) return;
      if (isTauriRuntime() && recent.filePath) {
        try {
          const document = await readProjectFile(recent.filePath);
          if (session !== documentSession) return;
          clearRecovery();
          openGraphDocument(document, recent.sourceName, true, recent.filePath);
        } catch {
          if (session !== documentSession) return;
          window.alert("This file could not be opened. Locate it again, or recover an unsaved draft if one is available.");
          await openGraphFile(recent.filePath);
        }
      } else {
        clearRecovery();
        openGraphDocument(recent.document, recent.sourceName, true);
      }
    });
  });

  recentList.querySelectorAll<HTMLButtonElement>(".recent-delete").forEach((button) => {
    button.addEventListener("click", () => {
      const recentId = button.dataset.recentDelete;

      if (!recentId) {
        return;
      }

      forgetRecentGraph(recentId);
    });
  });
}

function renderToolbar() {
  for (const tool of ["select", "node", "connect"] as Tool[]) {
    const button = must<HTMLButtonElement>(`#tool-${tool}`);
    button.classList.toggle("active", activeTool === tool);
  }

  updateHistoryControls();
  must<HTMLButtonElement>("#reroute-graph").disabled = visibleEdges().length === 0;
  updateSnapGridControl();
  layoutActionLabel.textContent = "Auto Layout";
  autoLayoutButton.title = "Arrange nodes and reference cards without overlaps";
}

function renderNodes(analysis: GraphAnalysis = analyzeGraph()) {
  const roots = new Set(analysis.roots.map((node) => node.id));
  const leaves = new Set(analysis.leaves.map((node) => node.id));
  const available = simulationAvailableNodes();

  nodeLayer.innerHTML = visibleNodes()
    .map((node) => {
      const incoming = incomingEdges(node.id).length;
      const outgoing = outgoingEdges(node.id).length;
      const selected = (selectedNodeIds.has(node.id) ? " selected" : "") +
        simulationNodeClass(node.id, available);
      const pending = node.id === pendingConnectionFrom ? " pending-connect" : "";
      const role = roots.has(node.id) ? "Root" : leaves.has(node.id) ? "Leaf" : "Linked";
      const difficultyMarkup =
        typeof node.difficulty === "number" ? `<span class="difficulty">Difficulty ${node.difficulty}</span>` : "";

      return `
        <article
          class="node node-${node.kind}${selected}${pending}"
          data-node-id="${escapeHtml(node.id)}"
          style="left: ${node.x}px; top: ${node.y}px; width: ${node.width}px; height: ${node.height}px; --node-color: ${nodeColor(node)};"
        >
          ${completionCross(node.id)}
          <div class="node-content">
            <div class="node-topline">
              <span class="kind-swatch" aria-hidden="true"></span>
              <span>${escapeHtml(labelForKind(node.kind))}</span>
              <span class="node-role">${role}</span>
            </div>
            <h3>${escapeHtml(node.title)}</h3>
            <p>${escapeHtml(node.note)}</p>
            <div class="node-footer">
              <span>${incoming} in</span>
              <span>${outgoing} out</span>
              ${difficultyMarkup}
              ${available && (available.has(node.id) || completedNodeIds.has(node.id))
                ? `<button class="node-solve-action" type="button" data-toggle-solved="${escapeAttribute(node.id)}" aria-pressed="${completedNodeIds.has(node.id)}" aria-label="${escapeAttribute(`${completedNodeIds.has(node.id) ? "Undo completion of" : "Mark solved:"} ${node.title}`)}">${completedNodeIds.has(node.id) ? "Undo" : "Solve"}</button>` : ""}
            </div>
          </div>
          ${activeTool === "select" && selectedNodeIds.has(node.id) ? (["nw", "ne", "sw", "se"] as const).map(corner => `
            <button class="node-resize-handle resize-${corner}" type="button" data-resize-corner="${corner}"
              aria-label="${escapeAttribute(`Resize ${node.title} from ${nodeResizeCornerLabel(corner)} corner`)}"
              title="Drag to resize; use arrow keys for fine adjustments"></button>`).join("") : ""}
        </article>
      `;
    })
    .join("");

  nodeLayer.querySelectorAll<HTMLElement>(".node").forEach((element) => {
    element.addEventListener("pointerdown", (event) => {
      const nodeId = element.dataset.nodeId;

      if (!nodeId) {
        return;
      }

      event.stopPropagation();
      handleNodePointerDown(event, nodeId);
    });
  });

  nodeLayer.querySelectorAll<HTMLButtonElement>("[data-toggle-solved]").forEach(button => {
    button.addEventListener("pointerdown", event => event.stopPropagation());
    button.addEventListener("click", event => {
      event.stopPropagation();
      const id = button.dataset.toggleSolved!;
      toggleCompleted(id);
      // The Solve button becomes Undo; keep keyboard focus on that control.
      [...nodeLayer.querySelectorAll<HTMLButtonElement>("[data-toggle-solved]")]
        .find(candidate => candidate.dataset.toggleSolved === id)?.focus({ preventScroll: true });
    });
  });

  nodeLayer.querySelectorAll<HTMLButtonElement>(".node-resize-handle").forEach(handle => {
    const nodeId = handle.closest<HTMLElement>(".node")!.dataset.nodeId!;
    const corner = handle.dataset.resizeCorner as NodeResizeCorner;
    handle.addEventListener("pointerdown", event => beginNodeResize(event, nodeId, corner));
    handle.addEventListener("keydown", event => handleNodeResizeKey(event, nodeId, corner));
  });

  renderNodeGhost();
  applyDiagnosticHighlights(nodeLayer);
}

function renderNodeGhost() {
  const existingGhost = nodeLayer.querySelector<HTMLElement>(".node-placement-ghost");

  if (activeTool !== "node" || !nodeGhostPosition) {
    existingGhost?.remove();
    return;
  }

  const ghost =
    existingGhost ??
    (() => {
      const element = document.createElement("article");
      element.className = "node node-placement-ghost";
      element.setAttribute("aria-hidden", "true");
      nodeLayer.appendChild(element);
      return element;
    })();

  ghost.style.left = `${nodeGhostPosition.x}px`;
  ghost.style.top = `${nodeGhostPosition.y}px`;
  ghost.style.width = `${DEFAULT_NODE_WIDTH}px`;
  ghost.style.height = `${DEFAULT_NODE_HEIGHT}px`;
  ghost.innerHTML = `
    <div class="node-content">
      <div class="node-topline">
        <span class="kind-swatch" aria-hidden="true"></span>
        <span>Puzzle</span>
        <span class="node-role">New</span>
      </div>
      <h3>New puzzle</h3>
      <p>Click to place this node.</p>
      <div class="node-footer">
        <span>0 in</span>
        <span>0 out</span>
      </div>
    </div>
  `;
}

function renderSelectionBox() {
  const existingBox = graphSpace.querySelector<HTMLElement>(".selection-box");

  if (!selectionBoxState?.hasMoved) {
    existingBox?.remove();
    return;
  }

  const rect = rectFromPoints(selectionBoxState.start, selectionBoxState.current);
  const box =
    existingBox ??
    (() => {
      const element = document.createElement("div");
      element.className = "selection-box";
      graphSpace.appendChild(element);
      return element;
    })();

  box.style.left = `${rect.left}px`;
  box.style.top = `${rect.top}px`;
  box.style.width = `${rect.right - rect.left}px`;
  box.style.height = `${rect.bottom - rect.top}px`;
}

function renderGroups() {
  const available = simulationAvailableNodes();
  groupLayer.innerHTML = groups
    .map((group) => {
      const bounds = groupBounds(group);

      if (!bounds) {
        return "";
      }

      const selected = group.id === selectedGroupId ? " selected" : "";
      const blocked = available && group.nodeIds.length && group.nodeIds.every(id =>
        !completedNodeIds.has(id) && !available.has(id)) ? " simulation-blocked" : "";
      const hidden = group.hidden ? " hidden" : "";
      const icon = group.hidden ? "eye-off" : "eye";
      const title = group.hidden ? "Show group" : "Hide group";
      const name = group.name.trim() || "Untitled group";
      const color = groupColor(group);

      return `
        <section
          class="group-box${selected}${hidden}${blocked}"
          data-group-id="${escapeAttribute(group.id)}"
          style="left: ${bounds.left}px; top: ${bounds.top}px; width: ${bounds.right - bounds.left}px; height: ${bounds.bottom - bounds.top}px; --group-color: ${escapeAttribute(color)};"
        >
          <div class="group-header">
            <span class="group-name" title="${escapeAttribute(name)}">${escapeHtml(name)}</span>
            <button class="group-visibility" type="button" data-group-toggle="${escapeAttribute(group.id)}" title="${title}" aria-label="${title}">
              <i data-lucide="${icon}"></i>
            </button>
          </div>
        </section>
      `;
    })
    .join("");

  groupLayer.querySelectorAll<HTMLElement>(".group-box").forEach((element) => {
    element.addEventListener("pointerdown", (event) => {
      const groupId = element.dataset.groupId;

      if (!groupId) {
        return;
      }

      event.stopPropagation();
      handleGroupPointerDown(event, groupId);
    });
  });

  groupLayer.querySelectorAll<HTMLButtonElement>(".group-visibility").forEach((button) => {
    button.addEventListener("pointerdown", (event) => {
      event.stopPropagation();
    });
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      const groupId = button.dataset.groupToggle;

      if (groupId) {
        toggleGroupHidden(groupId);
      }
    });
  });
  applyDiagnosticHighlights(groupLayer);
}

function renderEdges(onlyIds?: Set<string>) {
  refreshAutomaticRoutesIfNeeded();
  const available = simulationAvailableNodes();
  const edgeMarkup = visibleEdges().filter(edge => !onlyIds || onlyIds.has(edge.id))
    .map((edge) => {
      const route = routeForEdge(edge);

      if (!route) {
        return "";
      }

      const selected = edge.id === selectedEdgeId ||
        (selectedNodeIds.has(edge.from) && selectedNodeIds.has(edge.to)) ? " selected" : "";
      const flowing = available && available.has(edge.to) && playthrough?.satisfied(edge);
      const simulation = !available ? "" : flowing ? " simulation-flowing"
        : completedNodeIds.has(edge.from) && completedNodeIds.has(edge.to) ? " simulation-traversed" : " simulation-blocked";
      const rawLabel = edge.label.trim();
      const label = escapeHtml(rawLabel);
      const labelMetrics = measureEdgeLabel(rawLabel);
      const labelMarkup = rawLabel
        ? `
          <rect class="edge-label-bg edge-pick edge-label-pick" data-edge-id="${escapeHtml(edge.id)}" x="${route.labelX - labelMetrics.width / 2}" y="${route.labelY - labelMetrics.height / 2}" width="${labelMetrics.width}" height="${labelMetrics.height}" rx="6"></rect>
          <text class="edge-label edge-pick edge-label-pick" data-edge-id="${escapeHtml(edge.id)}" x="${route.labelX}" y="${route.labelY + 4}">${label}</text>
        `
        : "";
      const arrowPoints = route.arrowPoints
        .map((point) => `${round(point.x)},${round(point.y)}`)
        .join(" ");
      const arrow = arrowPoints ? `<polygon class="edge-arrow" points="${arrowPoints}"></polygon>` : "";

      return `
        <g class="edge-group${selected}${simulation}" data-edge-id="${escapeHtml(edge.id)}">
          <path class="edge-path" d="${route.path}"></path>
          ${flowing ? `<path class="edge-flow" d="${route.path}" aria-hidden="true"></path>` : ""}
          ${arrow}
          <path class="edge-hit edge-pick" d="${route.path}" data-edge-id="${escapeHtml(edge.id)}"></path>
          ${labelMarkup}
        </g>
      `;
    })
    .join("");

  if (!onlyIds) edgeLayer.innerHTML = edgeMarkup;
  else {
    const staging = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    staging.innerHTML = edgeMarkup;
    const replacements = new Map([...staging.children].map(element => [(element as SVGElement).dataset.edgeId, element]));
    edgeLayer.querySelectorAll<SVGElement>(".edge-group").forEach(element => {
      if (!onlyIds.has(element.dataset.edgeId ?? "")) return;
      const replacement = replacements.get(element.dataset.edgeId);
      if (replacement) element.replaceWith(replacement); else element.remove();
    });
  }
  applyDiagnosticHighlights(edgeLayer);
  renderCrossTabReferences();
}

// Checks and search navigate without changing which graph elements are shown.
// Only the explicit Focus actions isolate a subgraph.
function inspectNodes(ids: Iterable<string>, primaryId?: string) {
  const known = [...new Set(ids)].filter(id => !!getNode(id));
  if (!known.length) return;
  const wasFocused = focusNodeIds !== null;
  focusNodeIds = null;
  setSelectedNodes(known, primaryId);
  activeCenterTab = "chart";
  if (wasFocused) {
    render();
  } else {
    renderCenterTabs();
    renderGroups();
    renderNodes();
    renderEdges();
    renderInspector();
    renderExplorer();
    if (skippedId) renderImpact();
    ensureButtonTooltips();
    hydrateIcons();
  }
  revealNodesAtCurrentZoom(known);
}

function revealNodesAtCurrentZoom(ids: string[]) {
  const candidates = ids.map(id => getNode(id)).filter((node): node is PuzzleNode => !!node && !isNodeHidden(node.id));
  if (!candidates.length) return;
  const margin = 32 / zoom;
  const width = canvasScroll.clientWidth / zoom;
  const height = canvasScroll.clientHeight / zoom;
  if (width <= 0 || height <= 0) return;
  let left = minOf(candidates.map(node => node.x), 0) - margin;
  let top = minOf(candidates.map(node => node.y), 0) - margin;
  let right = maxOf(candidates.map(node => node.x + node.width), 0) + margin;
  let bottom = maxOf(candidates.map(node => node.y + node.height), 0) + margin;
  // Widely separated warnings may not fit. Reveal the first target rather than
  // zooming out and making the whole chart unexpectedly tiny.
  if (right - left > width || bottom - top > height) {
    const first = candidates[0];
    left = first.x - margin; top = first.y - margin;
    right = first.x + first.width + margin; bottom = first.y + first.height + margin;
  }
  const scrollX = canvasScroll.scrollLeft / zoom;
  const scrollY = canvasScroll.scrollTop / zoom;
  if (left < scrollX) canvasScroll.scrollLeft = Math.max(0, left * zoom);
  else if (right > scrollX + width) canvasScroll.scrollLeft = Math.max(0, (right - width) * zoom);
  if (top < scrollY) canvasScroll.scrollTop = Math.max(0, top * zoom);
  else if (bottom > scrollY + height) canvasScroll.scrollTop = Math.max(0, (bottom - height) * zoom);
}

function clearFocus() {
  focusNodeIds = null;
  render();
  fitGraphToView();
}

function focusOnNodes(ids: Iterable<string>, selectedId?: string) {
  skippedId = null;
  const known = [...ids].filter(id => !!getNode(id));
  focusNodeIds = new Set(known);
  // A requested focus should remain visible even inside a hidden group.
  if (selectedId) selectOnlyNode(selectedId); else setSelectedNodes(known);
  activeCenterTab = "chart";
  render();
  fitNodesToView(known);
}

function fitNodesToView(ids: string[]) {
  const focus = ids.map(id => getNode(id)).filter((node): node is PuzzleNode => !!node);
  if (!focus.length) return;
  const left = minOf(focus.map(node => node.x), 0);
  const top = minOf(focus.map(node => node.y), 0);
  const right = maxOf(focus.map(node => node.x + node.width), world.width);
  const bottom = maxOf(focus.map(node => node.y + node.height), world.height);
  zoom = clamp(Math.min((canvasScroll.clientWidth - 80) / Math.max(1, right-left), (canvasScroll.clientHeight - 80) / Math.max(1, bottom-top), 1.5), MIN_ZOOM, MAX_ZOOM);
  applyZoom();
  canvasScroll.scrollLeft = Math.max(0, left * zoom - 40);
  canvasScroll.scrollTop = Math.max(0, top * zoom - 40);
}

function visitResult(id: string, action: "node" | "impact" | "edge") {
  const edge = action === "edge" ? getEdge(id) : null;
  const ids = edge ? [edge.from, edge.to] : [id];
  if (!ids.every(id => getNode(id))) return;
  if (action === "impact") {
    clearDiagnosticSelection();
    skippedId = id;
  }
  focusNodeIds = null;
  if (ids.some(isNodeHidden)) focusNodeIds = new Set([...visibleNodes().map(node => node.id), ...ids]);
  activeCenterTab = "chart";
  if (edge) selectOnlyEdge(edge.id);
  else selectOnlyNode(id);
  render();
  revealNodesAtCurrentZoom(ids);
  if (action === "impact") must<HTMLElement>("#impact-report").scrollIntoView?.({ block: "nearest" });
}

function renderImpact() {
  const report = must<HTMLElement>("#impact-report");
  const banner = must<HTMLElement>("#impact-banner");
  const skipped = skippedId && getNode(skippedId);
  report.hidden = banner.hidden = !skipped;
  if (!skipped) {
    if (report.childElementCount) {
      document.querySelectorAll(".impact-source, .impact-blocked, .impact-alternative").forEach(box =>
        box.classList.remove("impact-source", "impact-blocked", "impact-alternative"));
      report.innerHTML = "";
    }
    skippedId = null;
    return;
  }
  const impact = puzzleImpact(dependencyModel(), skipped.id);
  const blocked = new Set(impact.blocked);
  const alternatives = new Set(impact.alternatives);
  document.querySelectorAll<HTMLElement>(".node, .pacing-bar").forEach(box => {
    const id = box.dataset.nodeId!;
    box.classList.toggle("impact-source", id === skipped.id);
    box.classList.toggle("impact-blocked", blocked.has(id));
    box.classList.toggle("impact-alternative", alternatives.has(id));
  });
  const links = (ids: string[]) => ids.map(id =>
    `<button type="button" data-inspect="${escapeAttribute(id)}">${escapeHtml(getNode(id)!.title)}</button>`).join("");
  const rewards = impact.blocked.filter(id => getNode(id)?.kind === "reward");
  banner.querySelector("span")!.textContent = `Skip “${skipped.title}” · ${blocked.size} blocked`;
  report.innerHTML = `<h3>Skip ${escapeHtml(skipped.title)}</h3>
    <p>Structural preview before resource use. Your playthrough stays intact.</p>
    <strong>${blocked.size} blocked · ${rewards.length} ${rewards.length === 1 ? "reward" : "rewards"}</strong>${links(impact.blocked)}
    <strong>${alternatives.size} reachable by another route</strong>${links(impact.alternatives)}
    <button type="button" data-end-impact>End preview</button>`;
  report.querySelector("[data-end-impact]")!.addEventListener("click", () => { skippedId = null; render(); });
}

function renderExplorer() {
  const query = must<HTMLInputElement>("#node-search").value.trim().toLowerCase();
  must<HTMLElement>("#search-results").innerHTML = searchProject(tabsWithActiveGraph(), activeGraphTabId, query);
  document.querySelectorAll<HTMLButtonElement>("[data-study]").forEach(button => {
    button.disabled = button.dataset.study === "tokens" ? !edges.length : !nodes.length;
  });
  must<HTMLButtonElement>("#clear-focus").hidden = !focusNodeIds;
  must<HTMLElement>("#focus-banner").hidden = !focusNodeIds;
  must<HTMLElement>("#focus-count").textContent = focusNodeIds ? `Focused view: ${visibleNodes().length} of ${nodes.length} puzzles` : "";
}

function simulationAvailableNodes(): Set<string> | null {
  return simulationActive ? availablePuzzles : null;
}

function simulationNodeClass(id: string, available: ReadonlySet<string> | null) {
  return !available ? "" : completedNodeIds.has(id) ? " simulation-complete"
    : available.has(id) ? " simulation-available" : " simulation-blocked";
}

function completionCross(id: string) {
  return simulationActive && completedNodeIds.has(id)
    ? `<svg class="completion-cross" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="M 4 4 L 96 96 M 96 4 L 4 96" vector-effect="non-scaling-stroke" /></svg>` : "";
}

function renderSimulation() {
  const panel = must<HTMLElement>("#simulation-panel");
  panel.hidden = !simulationActive;
  if (!simulationActive) return;
  const available = [...availablePuzzles];
  const blocked = nodes.length - completedNodeIds.size - available.length;
  panel.innerHTML = `<p role="status">${completedNodeIds.size} solved · ${available.length} available · ${blocked} blocked</p>
    <p class="field-help">Solve puzzles on the chart; use Undo to reopen them.</p>
    <div class="simulation-list">${available.map(id => `<button type="button" data-solve="${escapeAttribute(id)}">Solve: ${escapeHtml(getNode(id)?.title ?? id)}</button>`).join("")}</div>
    ${!available.length && blocked ? `<p>No available puzzles. Check circular locks and spent tokens.</p>` : ""}
    <button type="button" id="reset-simulation">Reset playthrough</button>`;
}

function toggleCompleted(id: string) {
  if (completedNodeIds.has(id)) completedNodeIds.delete(id);
  else if (availablePuzzles.has(id)) completedNodeIds.add(id);
  render();
}

function renderMetrics(analysis: GraphAnalysis) {
  metricGrid.innerHTML = `
    <div class="metric">
      <strong>${nodes.length}</strong>
      <span>Nodes</span>
    </div>
    <div class="metric">
      <strong>${edges.length}</strong>
      <span>Dependencies</span>
    </div>
    <div class="metric">
      <strong>${analysis.roots.length}</strong>
      <span>Roots</span>
    </div>
    <div class="metric">
      <strong>${analysis.bottlenecks.length}</strong>
      <span>Closers</span>
    </div>
  `;
}

function renderWidthBars(analysis: GraphAnalysis) {
  const maxWidth = Math.max(analysis.maxLayerWidth, 1);

  widthBars.innerHTML = analysis.topology.layers
    .map((layer, index) => {
      const percent = (layer.length / maxWidth) * 100;

      return `
        <div class="width-row">
          <span>L${index + 1}</span>
          <div class="width-track">
            <div class="width-fill" style="width: ${percent}%"></div>
          </div>
          <strong>${layer.length}</strong>
        </div>
      `;
    })
    .join("");
}

function graphDiagnostics(analysis: GraphAnalysis): GraphDiagnostic[] {
  const diagnostics: GraphDiagnostic[] = [];
  if (analysis.topology.hasCycle) diagnostics.push({ key: "cycle", message: "Cycle detected. Select to inspect the circular dependencies.", ids: [...dependencyModel().cycleNodes()] });
  if (analysis.topology.unreachable.length) {
    diagnostics.push({ key: "unreachable", message: "Unreachable puzzles · " + analysis.topology.unreachable.length,
      ids: analysis.topology.unreachable.map(node => node.id) });
  }
  for (const token of tokenGroups(edges)) {
    if (token.length < 2 || !token.some(edge => edge.consumesToken)) continue;
    const first = token[0];
    diagnostics.push({ key: "consumption:" + tokenKey(first),
      message: "Possible dead end. Using “" + first.label + "” may lock another puzzle.",
      ids: [first.from, ...token.map(edge => edge.to)] });
  }
  if (!analysis.roots.length && nodes.length) diagnostics.push({ key: "no-roots", message: "No root nodes. The player may have no starting puzzle.", ids: nodes.map(node => node.id) });
  analysis.leaves.filter(node => node.kind !== "reward").forEach(node => diagnostics.push({ key: JSON.stringify(["leaf", node.id]), message: `Non-reward leaf: ${node.title}.`, ids: [node.id] }));
  analysis.topology.layers.forEach((layer, index) => {
    if (layer.length > 5) diagnostics.push({ key: `broad-layer:${index}`, message: `Broad layer: ${layer.length} puzzles.`, ids: layer.map(node => node.id) });
  });
  dependencyModel().narrativeIssues().forEach(issue => diagnostics.push({
    key: JSON.stringify(["narrative", issue.nodeId, issue.referenceId]),
    message: `${getNode(issue.nodeId)?.title}: ${issue.missing ? "missing" : "unguaranteed"} narrative reference to ${getNode(issue.referenceId)?.title ?? issue.referenceId}.`,
    ids: [issue.nodeId, ...(issue.missing ? [] : [issue.referenceId])],
    example: issue.missing ? undefined : JSON.stringify([issue.nodeId, issue.referenceId]),
  }));
  if (routingError) diagnostics.push({ key: "routing", message: `Connection routing error: ${routingError}`, ids: [] });
  if (!analysis.bottlenecks.length && nodes.length > 3) diagnostics.push({ key: "no-closers", message: "No closers yet. Consider where branches intentionally collapse.", ids: [] });
  return diagnostics;
}

function clearDiagnosticSelection() {
  selectedDiagnosticKeys.clear();
  diagnosticNodeIds.clear();
  diagnosticEdgeIds.clear();
}

function reconcileDiagnosticSelection(diagnostics: GraphDiagnostic[]) {
  const active = diagnostics.filter(item => item.ids.length && selectedDiagnosticKeys.has(item.key));
  selectedDiagnosticKeys = new Set(active.map(item => item.key));
  diagnosticNodeIds = new Set(active.flatMap(item => item.ids));
  diagnosticEdgeIds = new Set(edges
    .filter(edge => diagnosticNodeIds.has(edge.from) && diagnosticNodeIds.has(edge.to))
    .map(edge => edge.id));
}

function applyDiagnosticHighlights(root: ParentNode = document) {
  const active = selectedDiagnosticKeys.size > 0;
  root.querySelectorAll<HTMLElement | SVGElement>(".node, .edge-group, .group-box, .pacing-bar, .cross-tab-card, .cross-tab-connector").forEach(element => {
    const highlighted = active && (element.matches(".edge-group")
      ? diagnosticEdgeIds.has(element.dataset.edgeId ?? "")
      : diagnosticNodeIds.has(element.dataset.nodeId ?? ""));
    element.classList.toggle("check-highlighted", highlighted);
    element.classList.toggle("check-dimmed", active && !highlighted);
  });
}

function toggleDiagnostic(key: string) {
  if (skippedId) { skippedId = null; render(); }
  const analysis = analyzeGraph();
  const diagnostics = graphDiagnostics(analysis);
  if (selectedDiagnosticKeys.has(key)) selectedDiagnosticKeys.delete(key);
  else selectedDiagnosticKeys.add(key);
  reconcileDiagnosticSelection(diagnostics);
  if (diagnosticNodeIds.size) inspectNodes(diagnosticNodeIds);
  else {
    clearSelection();
    focusNodeIds = null;
    render();
  }
  renderWarnings(analysis);
}

function renderWarnings(analysis: GraphAnalysis) {
  const diagnostics = graphDiagnostics(analysis);
  reconcileDiagnosticSelection(diagnostics);
  const focusedKey = (document.activeElement as HTMLElement | null)?.dataset.diagnostic;
  warningsPanel.innerHTML = diagnostics.length ? diagnostics.map(item => item.ids.length
    ? `<button class="warning-item diagnostic" data-diagnostic="${escapeAttribute(item.key)}" type="button" aria-pressed="${selectedDiagnosticKeys.has(item.key)}"><span class="diagnostic-indicator" aria-hidden="true"></span><span>${escapeHtml(item.message)}</span></button>
      ${item.example ? `<button class="example-link" type="button" data-example="${escapeAttribute(item.example)}">Show example playthrough</button>` : ""}`
    : `<p class="warning-item">${escapeHtml(item.message)}</p>`).join("")
    : `<p class="empty-state">No structural warnings in this chart.</p>`;
  warningsPanel.querySelectorAll<HTMLButtonElement>("[data-diagnostic]").forEach(button => {
    button.addEventListener("click", () => toggleDiagnostic(button.dataset.diagnostic!));
    if (button.dataset.diagnostic === focusedKey) button.focus({ preventScroll: true });
  });
  applyDiagnosticHighlights();
}

function renderPacingView(analysis: GraphAnalysis) {
  const available = simulationAvailableNodes();
  if (nodes.length === 0) {
    pacingBoard.innerHTML = `
      <div class="pacing-empty">
        <h2>Pacing</h2>
        <p>Add puzzle nodes and dependencies to see the adventure pacing map.</p>
      </div>
    `;
    return;
  }

  const unresolved = analysis.topology.unreachable.length;
  const layerCount = analysis.topology.layers.length + Number(unresolved > 0);
  const lanes = buildPacingLanes(analysis);
  const bars = buildPacingBars(analysis, lanes, layerCount);
  const barsByLane = new Map<string, PacingBar[]>(lanes.map(lane => [lane.id, []]));
  bars.forEach(bar => barsByLane.get(bar.laneId)?.push(bar));
  const layerWidths = Array.from({ length: analysis.topology.layers.length }, (_, index) => analysis.topology.layers[index]?.length ?? 0);
  const widestLayerWidth = maxOf(layerWidths, 0);
  const widestLayer = Math.max(0, layerWidths.indexOf(widestLayerWidth));
  const criticalPath = criticalPathForAnalysis(analysis);
  const nonRewardLeaves = analysis.leaves.filter((node) => node.kind !== "reward");
  const rewardLeaves = analysis.leaves.filter((node) => node.kind === "reward");
  const notes = pacingNotes(analysis, widestLayer + 1, criticalPath, nonRewardLeaves);

  pacingBoard.style.setProperty("--layer-count", `${layerCount}`);
  pacingBoard.innerHTML = `
    <section class="pacing-summary" aria-label="Pacing summary">
      <div class="pacing-stat">
        <span>Widest Layer</span>
        <strong>${widestLayerWidth}</strong>
        <small>${widestLayerWidth ? `L${widestLayer + 1} ${escapeHtml(layerPressureLabel(widestLayerWidth))}` : "No available layer"}</small>
      </div>
      <div class="pacing-stat">
        <span>Closers</span>
        <strong>${analysis.bottlenecks.length}</strong>
        <small>${analysis.bottlenecks.length === 1 ? "resync point" : "resync points"}</small>
      </div>
      <div class="pacing-stat">
        <span>Critical Path</span>
        <strong>${criticalPath.length}</strong>
        <small>${escapeHtml(criticalPathLabel(criticalPath))}</small>
      </div>
      <div class="pacing-stat">
        <span>Loose Leaves</span>
        <strong>${nonRewardLeaves.length}</strong>
        <small>${rewardLeaves.length} reward ${rewardLeaves.length === 1 ? "leaf" : "leaves"}</small>
      </div>
    </section>

    <section class="pacing-notes" aria-label="Adventure pacing signals">
      <h2>Adventure Signals</h2>
      <div class="pacing-note-list">
        ${notes.map((note) => `<p>${escapeHtml(note)}</p>`).join("")}
      </div>
    </section>

    <section class="pacing-timeline" aria-label="Puzzle availability by dependency layer">
      <div class="pacing-header-row">
        <div class="pacing-lane-heading">Thread</div>
        ${layerWidths
          .map(
            (width, index) => `
              <div class="pacing-layer-heading">
                <strong>L${index + 1}</strong>
                <span>${width} ${width === 1 ? "node" : "nodes"}</span>
              </div>
            `,
          )
          .join("")}
        ${unresolved ? `<div class="pacing-layer-heading"><strong>Unreachable</strong><span>${unresolved} blocked</span></div>` : ""}
      </div>
      ${lanes
        .map((lane) => renderPacingLane(lane, barsByLane.get(lane.id) ?? [], layerCount, available))
        .join("")}
    </section>
  `;

  pacingBoard.querySelectorAll<HTMLButtonElement>(".pacing-bar").forEach((button) => {
    button.addEventListener("click", () => {
      const nodeId = button.dataset.nodeId;

      if (!nodeId) {
        return;
      }

      selectOnlyNode(nodeId);
      render();
    });
  });
  applyDiagnosticHighlights(pacingBoard);
}

function renderPacingLane(lane: PacingLane, bars: PacingBar[], layerCount: number, available: ReadonlySet<string> | null) {
  const trackCount = Math.max(1, maxOf(bars.map((bar) => bar.track + 1), 1));
  const nodeCount = bars.length;

  return `
    <div class="pacing-lane" style="--lane-tracks: ${trackCount}; --lane-color: ${escapeAttribute(lane.color)};">
      <div class="pacing-lane-label">
        <span class="pacing-lane-color" aria-hidden="true"></span>
        <strong title="${escapeAttribute(lane.name)}">${escapeHtml(lane.name)}</strong>
        <small>${nodeCount} ${nodeCount === 1 ? "node" : "nodes"}</small>
      </div>
      ${Array.from({ length: layerCount }, (_, index) => `<div class="pacing-cell" style="grid-column: ${index + 2}; grid-row: 1 / span ${trackCount};"></div>`).join("")}
      ${bars.map((bar) => renderPacingBar(bar, available)).join("")}
    </div>
  `;
}

function renderPacingBar(bar: PacingBar, available: ReadonlySet<string> | null) {
  const selected = (selectedNodeIds.has(bar.node.id) ? " selected" : "") + simulationNodeClass(bar.node.id, available);
  const range = bar.role === "Unreachable" ? "" : ` Layers ${bar.startLayer + 1}-${bar.endLayer + 1}.`;
  const title = `${bar.node.title}: ${bar.role}.${range} ${bar.incoming} in, ${bar.outgoing} out.`;
  const difficulty = typeof bar.node.difficulty === "number" ? ` · D${bar.node.difficulty}` : "";

  return `
    <button
      class="pacing-bar node-${bar.node.kind}${selected}"
      type="button"
      data-node-id="${escapeAttribute(bar.node.id)}" data-detail="${escapeAttribute(title.slice(bar.node.title.length))}"
      title="${escapeAttribute(title)}"
      style="grid-column: ${bar.startLayer + 2} / ${bar.endLayer + 3}; grid-row: ${bar.track + 1}; --node-color: ${escapeAttribute(nodeColor(bar.node))};"
    >
      ${completionCross(bar.node.id)}
      <span class="pacing-bar-title">${escapeHtml(bar.node.title)}</span>
      <span class="pacing-bar-meta">${escapeHtml(bar.role)} · ${bar.incoming} in · ${bar.outgoing} out${difficulty}</span>
    </button>
  `;
}

function buildPacingLanes(analysis: GraphAnalysis): PacingLane[] {
  const assignedNodeIds = new Set<string>();
  const lanes: PacingLane[] = [];

  groups.forEach((group) => {
    const laneNodes = group.nodeIds
      .map((nodeId) => getNode(nodeId))
      .filter((node): node is PuzzleNode => node !== undefined && !assignedNodeIds.has(node.id) && (!focusNodeIds || focusNodeIds.has(node.id)));

    if (laneNodes.length === 0) {
      return;
    }

    laneNodes.forEach((node) => assignedNodeIds.add(node.id));
    lanes.push({
      id: `group:${group.id}`,
      name: group.name.trim() || "Untitled group",
      color: groupColor(group),
      nodes: laneNodes,
    });
  });

  const ungroupedNodes = nodes.filter((node) => !assignedNodeIds.has(node.id) && (!focusNodeIds || focusNodeIds.has(node.id)));

  if (ungroupedNodes.length > 0) {
    lanes.push({
      id: "ungrouped",
      name: "Ungrouped",
      color: defaultGroupColor(lanes.length + 1),
      nodes: ungroupedNodes,
    });
  }

  return lanes.sort((a, b) => laneStartLayer(a, analysis) - laneStartLayer(b, analysis) || a.name.localeCompare(b.name));
}

function buildPacingBars(analysis: GraphAnalysis, lanes: PacingLane[], layerCount: number): PacingBar[] {
  const bars: PacingBar[] = [];

  for (const lane of lanes) {
    const laneBars = lane.nodes
      .map((node) => {
        const startLayer = analysis.topology.layerByNode.get(node.id) ?? layerCount - 1;
        const childLayers = outgoingEdges(node.id)
          .map((edge) => analysis.topology.layerByNode.get(edge.to))
          .filter((layer): layer is number => typeof layer === "number");
        const endLayer =
          childLayers.length > 0
            ? Math.max(startLayer, maxOf(childLayers, startLayer))
            : Math.max(startLayer, analysis.topology.layers.length - 1);

        return {
          node,
          laneId: lane.id,
          startLayer,
          endLayer,
          track: 0,
          incoming: incomingEdges(node.id).length,
          outgoing: outgoingEdges(node.id).length,
          role: analysis.topology.layerByNode.has(node.id) ? designRoleForNode(node) : "Unreachable",
        };
      })
      .sort((a, b) => a.startLayer - b.startLayer || a.endLayer - b.endLayer || compareNodesByPosition(a.node, b.node));

    const trackEnds: number[] = [];

    for (const bar of laneBars) {
      const track = trackEnds.findIndex((endLayer) => endLayer < bar.startLayer);
      const assignedTrack = track === -1 ? trackEnds.length : track;
      bar.track = assignedTrack;
      trackEnds[assignedTrack] = bar.endLayer;
      bars.push(bar);
    }
  }

  return bars;
}

function laneStartLayer(lane: PacingLane, analysis: GraphAnalysis) {
  return minOf(lane.nodes.map((node) => analysis.topology.layerByNode.get(node.id) ?? 0), 0);
}

function designRoleForNode(node: PuzzleNode) {
  const incoming = incomingEdges(node.id).length;
  const outgoing = outgoingEdges(node.id).length;
  const isRoot = incoming === 0;
  const isLeaf = outgoing === 0;

  if (isLeaf && node.kind === "reward") {
    return "Reward";
  }

  if (isLeaf) {
    return "Loose leaf";
  }

  if (incoming >= 2 && outgoing >= 2) {
    return "Hinge";
  }

  if (incoming >= 2) {
    return "Closer";
  }

  if (isRoot || outgoing >= 2) {
    return "Opener";
  }

  return incoming === 1 && outgoing === 1 ? "Chain" : labelForKind(node.kind);
}

function criticalPathForAnalysis(analysis: GraphAnalysis) {
  return criticalPath(analysis, dependencyModel());
}

function renderProjectHeading() {
  const button = must<HTMLButtonElement>("#project-title-button");
  const title = currentGraph?.title.trim() || "Untitled Project";
  button.textContent = title;
  button.setAttribute("aria-label", `Edit project: ${title}`);
  button.setAttribute("aria-pressed", String(inspectorMode === "project"));
  const description = must<HTMLElement>("#project-description-summary");
  description.textContent = currentGraph?.description ?? "";
  description.hidden = !description.textContent;
}

function openProjectInspector() {
  if (!currentGraph) return;
  commitGraphEdit();
  clearSelection();
  inspectorMode = "project";
  render();
  const input = must<HTMLInputElement>("#chart-title");
  input.focus();
  input.select();
}

function renderProjectInspector() {
  const tabs = tabsWithActiveGraph();
  inspector.innerHTML = `<div class="project-inspector">
    <div class="field-group"><label for="chart-title">Project name</label>
      <input id="chart-title" value="${escapeAttribute(currentGraph?.title ?? "Untitled Project")}" /></div>
    <div class="field-group"><label for="chart-description">Project description</label>
      <textarea id="chart-description" placeholder="What is this project about?">${escapeHtml(currentGraph?.description ?? "")}</textarea></div>
    <div class="relationship-list"><h3>Project file</h3>
      <p id="project-file">${escapeHtml(currentGraph?.sourceName === "Unsaved graph" ? "Unsaved project" : currentGraph?.sourceName ?? "")}</p>
      <h3>Project contents</h3><p>${tabs.length} graph ${tabs.length === 1 ? "tab" : "tabs"}, ${tabs.reduce((sum, tab) => sum + tab.nodes.length, 0)} nodes</p></div>
  </div>`;
  for (const id of ["chart-title", "chart-description"]) bindGraphEditTransaction(must<HTMLElement>(`#${id}`));
  must<HTMLInputElement>("#chart-title").addEventListener("input", event => {
    updateChartMetadata({ title: (event.target as HTMLInputElement).value });
  });
  must<HTMLTextAreaElement>("#chart-description").addEventListener("input", event => {
    updateChartMetadata({ description: (event.target as HTMLTextAreaElement).value });
  });
}

function renderInspector() {
  updateCopyActions();
  renderProjectHeading();
  const heading = must<HTMLElement>("#inspector-heading");
  if (inspectorMode === "project") {
    heading.textContent = "Project inspector";
    renderProjectInspector();
    return;
  }
  heading.textContent = selectedNodeIds.size ? "Node inspector" : selectedEdgeId ? "Connection inspector" : selectedGroupId ? "Group inspector" : "Tab inspector";
  const selectedNodes = nodes.filter((node) => selectedNodeIds.has(node.id));
  const selectedNode = selectedNodes.length === 1 ? selectedNodes[0] : null;
  const selectedEdge = selectedEdgeId ? edges.find((edge) => edge.id === selectedEdgeId) : null;
  const selectedGroup = selectedGroupId ? groups.find((group) => group.id === selectedGroupId) : null;

  if (selectedGroup) {
    const selectedIds = new Set(selectedGroup.nodeIds);
    const memberCount = selectedGroup.nodeIds.filter((nodeId) => getNode(nodeId)).length;
    const incoming = edges.filter((edge) => !selectedIds.has(edge.from) && selectedIds.has(edge.to)).length;
    const outgoing = edges.filter((edge) => selectedIds.has(edge.from) && !selectedIds.has(edge.to)).length;
    const internal = edges.filter((edge) => selectedIds.has(edge.from) && selectedIds.has(edge.to)).length;
    const visibilityIcon = selectedGroup.hidden ? "eye" : "eye-off";
    const visibilityLabel = selectedGroup.hidden ? "Show Group" : "Hide Group";
    const color = groupColor(selectedGroup);

    inspector.innerHTML = `
      <div class="field-group">
        <label for="group-name">Group Name</label>
        <input id="group-name" value="${escapeAttribute(selectedGroup.name)}" />
      </div>
      <div class="field-group">
        <label for="group-color">Color</label>
        <div class="color-control">
          <input id="group-color" type="color" value="${escapeAttribute(color)}" />
          <span id="group-color-value">${escapeHtml(color.toUpperCase())}</span>
        </div>
      </div>
      <div class="relationship-list">
        <h3>Contents</h3>
        <p>${memberCount} nodes</p>
        <h3>External Prerequisites</h3>
        <p>${incoming}</p>
        <h3>External Unlocks</h3>
        <p>${outgoing}</p>
        <h3>Internal Dependencies</h3>
        <p>${internal}</p>
      </div>
      <div class="edge-layout-actions">
        <button class="secondary-button icon-button" id="toggle-group-hidden" type="button" title="${visibilityLabel}">
          <i data-lucide="${visibilityIcon}"></i>
          <span>${visibilityLabel}</span>
        </button>
        <button class="secondary-button icon-button" id="ungroup-selection" type="button" title="Ungroup selected group">
          <i data-lucide="ungroup"></i>
          <span>Ungroup</span>
        </button>
      </div>
      <button class="danger-button" id="delete-group" type="button" title="Delete group and contained nodes">
        <i data-lucide="trash-2"></i>
        <span>Delete Group Contents</span>
      </button>
    `;

    bindGroupInspector(selectedGroup.id);
    return;
  }

  if (selectedNodes.length > 1) {
    const selectedIds = new Set(selectedNodes.map((node) => node.id));
    const incoming = edges.filter((edge) => !selectedIds.has(edge.from) && selectedIds.has(edge.to)).length;
    const outgoing = edges.filter((edge) => selectedIds.has(edge.from) && !selectedIds.has(edge.to)).length;
    const internal = edges.filter((edge) => selectedIds.has(edge.from) && selectedIds.has(edge.to)).length;

    inspector.innerHTML = `
      <div class="relationship-list">
        <h3>Selection</h3>
        <p>${selectedNodes.length} nodes</p>
        <h3>External Prerequisites</h3>
        <p>${incoming}</p>
        <h3>External Unlocks</h3>
        <p>${outgoing}</p>
        <h3>Internal Dependencies</h3>
        <p>${internal}</p>
      </div>
      <button class="secondary-button icon-button full-width-action" id="create-group" type="button" title="Create a group from selected nodes">
        <i data-lucide="group"></i>
        <span>Create Group</span>
      </button>
      <button class="danger-button" id="delete-selection" type="button" title="Delete selected nodes">
        <i data-lucide="trash-2"></i>
        <span>Delete Nodes</span>
      </button>
    `;

    must<HTMLButtonElement>("#create-group").addEventListener("click", () => {
      createGroupFromSelection();
    });
    must<HTMLButtonElement>("#delete-selection").addEventListener("click", () => {
      deleteSelection();
    });
    return;
  }

  if (selectedNode) {
    const prerequisites = incomingEdges(selectedNode.id)
      .map((edge) => getNode(edge.from)?.title ?? edge.from)
      .join(", ");
    const unlocks = outgoingEdges(selectedNode.id)
      .map((edge) => getNode(edge.to)?.title ?? edge.to)
      .join(", ");
    const safeFacts = getAncestors(selectedNode.id).map((node) => node.title);

    inspector.innerHTML = `
      <div class="field-group">
        <label for="node-title">Title</label>
        <input id="node-title" value="${escapeAttribute(selectedNode.title)}" />
      </div>
      <div class="field-row">
        <div class="field-group">
          <label for="node-kind">Kind</label>
          <select id="node-kind">
            ${renderKindOptions(selectedNode.kind)}
          </select>
        </div>
        <div class="field-group compact">
          <label for="node-difficulty">Difficulty</label>
          <input id="node-difficulty" type="number" min="1" max="5" value="${selectedNode.difficulty ?? ""}" placeholder="None" />
        </div>
      </div>
      <div class="field-group">
        <label for="node-color">Color</label>
        <div class="color-control">
          <input id="node-color" type="color" value="${escapeAttribute(nodeColor(selectedNode))}" />
          <span id="node-color-value">${escapeHtml(nodeColor(selectedNode).toUpperCase())}</span>
        </div>
      </div>
      <div class="field-group">
        <label for="node-note">Memo</label>
        <textarea id="node-note">${escapeHtml(selectedNode.note)}</textarea>
      </div>
      <div class="field-group"><label for="prerequisite-mode">Prerequisite rule</label>
        <select id="prerequisite-mode"><option value="all" ${selectedNode.prerequisiteMode !== "any" ? "selected" : ""}>All prerequisites (AND)</option>
        <option value="any" ${selectedNode.prerequisiteMode === "any" ? "selected" : ""}>Any prerequisite (OR)</option></select>
      </div>
      <div class="focus-actions"><button type="button" id="focus-upstream">Focus prerequisites</button>
        <button type="button" id="focus-downstream">Focus unlocks</button>
        <button type="button" id="what-if">What if skipped?</button></div>
      ${playthrough ? explainLock(selectedNode.id, playthrough, id => getNode(id)?.title ?? id) : ""}
      ${simulationActive ? `<button type="button" id="simulation-node-action" ${!completedNodeIds.has(selectedNode.id) && !availablePuzzles.has(selectedNode.id) ? "disabled" : ""}>${completedNodeIds.has(selectedNode.id) ? "Undo completion" : "Mark solved"}</button>` : ""}
      <div class="relationship-list">
        <h3>Prerequisites</h3>
        <p>${escapeHtml(prerequisites || "Available at chart start.")}</p>
        <h3>Unlocks</h3>
        <p>${escapeHtml(unlocks || "No downstream puzzle yet.")}</p>
        <h3>Safe narrative context</h3>
        <p>${escapeHtml(safeFacts.length > 0 ? safeFacts.join(", ") : "Only always-known facts are guaranteed.")}</p>
      </div>
      ${crossTabInspector(selectedNode.id)}
      <div class="field-group"><label for="narrative-reference">Narrative references</label>
        <p class="field-help">Tag events this puzzle's writing assumes have happened.</p>
        <select id="narrative-reference"><option value="">Choose an event…</option>${nodes.filter(node => node.id !== selectedNode.id && !selectedNode.narrativeReferences?.includes(node.id)).map(node => `<option value="${escapeAttribute(node.id)}">${escapeHtml(node.title)}</option>`).join("")}</select>
        <div class="reference-list">${(selectedNode.narrativeReferences ?? []).map(id => `<button type="button" data-remove-reference="${escapeAttribute(id)}" title="Remove reference">${escapeHtml(getNode(id)?.title ?? id)} · ${dependencyModel().guaranteedAncestors(selectedNode.id).has(id) ? "guaranteed" : "not guaranteed"} ×</button>`).join("")}</div>
      </div>
      <button class="danger-button" id="delete-selection" type="button" title="Delete selected node">
        <i data-lucide="trash-2"></i>
        <span>Delete Node</span>
      </button>
    `;

    bindNodeInspector(selectedNode.id);
    return;
  }

  if (selectedEdge) {
    const routeReset = selectedEdge.manualRoute
      ? `<button class="secondary-button" id="reset-edge-route" type="button" title="Reset dependency route">Reset Route</button>`
      : "";
    const labelReset =
      typeof selectedEdge.manualLabelPosition === "number"
        ? `<button class="secondary-button" id="reset-edge-label" type="button" title="Reset dependency label position">Reset Label</button>`
        : "";
    const layoutActions =
      routeReset || labelReset ? `<div class="edge-layout-actions">${routeReset}${labelReset}</div>` : "";

    inspector.innerHTML = `
      <div class="field-group">
        <label for="edge-label">Dependency Token</label>
        <input id="edge-label" value="${escapeAttribute(selectedEdge.label)}" placeholder="No visible label" />
      </div>
      <div class="field-group">
        <label for="edge-token-type">Token Type</label>
        <select id="edge-token-type">
          ${renderTokenOptions(selectedEdge.tokenType)}
        </select>
      </div>
      <div class="relationship-list">
        <label class="simulation-toggle"><input type="checkbox" id="consume-token" ${selectedEdge.consumesToken ? "checked" : ""} /> Consume on use</label>
        <p class="field-help">Edges from this puzzle with the same token type and label share one copy. Unlabeled edges are independent.</p>
        <h3>From</h3>
        <p>${escapeHtml(getNode(selectedEdge.from)?.title ?? selectedEdge.from)}</p>
        <h3>To</h3>
        <p>${escapeHtml(getNode(selectedEdge.to)?.title ?? selectedEdge.to)}</p>
      </div>
      ${layoutActions}
      <button class="danger-button" id="delete-selection" type="button" title="Delete selected dependency">
        <i data-lucide="trash-2"></i>
        <span>Delete Edge</span>
      </button>
    `;

    bindEdgeInspector(selectedEdge.id);
    return;
  }

  const tab = graphTabs.find(tab => tab.id === activeGraphTabId);
  inspector.innerHTML = `<div class="tab-inspector">
    <div class="field-group"><label for="tab-name">Tab name</label>
      <input id="tab-name" value="${escapeAttribute(tab?.name ?? "")}" /></div>
    <div class="field-group"><label for="tab-description">Tab description</label>
      <textarea id="tab-description" placeholder="Chapter notes, setting, or scope.">${escapeHtml(tab?.description ?? "")}</textarea></div>
    <div class="relationship-list"><h3>Tab contents</h3>
      <p>${nodes.length} nodes, ${edges.length} dependencies, ${groups.length} groups</p></div>
    <div class="inspector-empty compact"><i data-lucide="mouse-pointer-2"></i>
      <p>Select a puzzle node, group, or dependency arrow to edit it.</p></div>
  </div>`;
  const name = must<HTMLInputElement>("#tab-name");
  const description = must<HTMLTextAreaElement>("#tab-description");
  bindGraphEditTransaction(name);
  bindGraphEditTransaction(description);
  name.addEventListener("input", () => {
    graphTabs = graphTabs.map(tab => tab.id === activeGraphTabId ? { ...tab, name: name.value.trim() || "Untitled tab" } : tab);
    renderGraphTabs();
    noteGraphChanged();
  });
  description.addEventListener("input", () => {
    graphTabs = graphTabs.map(tab => tab.id === activeGraphTabId ? { ...tab, description: description.value } : tab);
    noteGraphChanged();
  });
}

function bindNodeInspector(nodeId: string) {
  must<HTMLElement>("#what-if").addEventListener("click", () => visitResult(nodeId, "impact"));
  must<HTMLButtonElement>("#add-cross-reference").addEventListener("click", () => {
    const value = must<HTMLSelectElement>("#cross-tab-target").value;
    if (!value) return;
    const [tabId, targetId] = JSON.parse(value) as [string, string];
    addCrossTabReference(nodeId, tabId, targetId, must<HTMLInputElement>("#cross-tab-label").value);
  });
  must<HTMLSelectElement>("#prerequisite-mode").addEventListener("change", event => withGraphEdit(() => {
    updateNode(nodeId, { prerequisiteMode: (event.target as HTMLSelectElement).value === "any" ? "any" : "all" }); render();
  }));
  for (const direction of ["upstream", "downstream"] as const) {
    must<HTMLButtonElement>(`#focus-${direction}`).addEventListener("click", () => focusOnNodes([nodeId, ...dependencyModel().related(nodeId, direction)], nodeId));
  }
  document.querySelector("#simulation-node-action")?.addEventListener("click", () => toggleCompleted(nodeId));
  must<HTMLSelectElement>("#narrative-reference").addEventListener("change", event => {
    const id = (event.target as HTMLSelectElement).value;
    if (id) withGraphEdit(() => { updateNode(nodeId, { narrativeReferences: [...getNode(nodeId)?.narrativeReferences ?? [], id] }); render(); });
  });
  inspector.querySelectorAll<HTMLButtonElement>("[data-remove-reference]").forEach(button => button.addEventListener("click", () => withGraphEdit(() => {
    updateNode(nodeId, { narrativeReferences: getNode(nodeId)?.narrativeReferences?.filter(id => id !== button.dataset.removeReference) }); render();
  })));

  const titleInput = must<HTMLInputElement>("#node-title");
  const kindSelect = must<HTMLSelectElement>("#node-kind");
  const colorInput = must<HTMLInputElement>("#node-color");
  const difficultyInput = must<HTMLInputElement>("#node-difficulty");
  const noteInput = must<HTMLTextAreaElement>("#node-note");

  bindGraphEditTransaction(titleInput);
  bindGraphEditTransaction(colorInput);
  bindGraphEditTransaction(difficultyInput);
  bindGraphEditTransaction(noteInput);

  titleInput.addEventListener("input", (event) => {
    updateNode(nodeId, { title: (event.target as HTMLInputElement).value });
    refreshNodeDetails(nodeId, "title");
  });

  kindSelect.addEventListener("change", (event) => {
    withGraphEdit(() => {
      updateNode(nodeId, { kind: (event.target as HTMLSelectElement).value as NodeKind });
      render();
    });
  });

  colorInput.addEventListener("input", (event) => {
    const color = sanitizeColor((event.target as HTMLInputElement).value);
    updateNode(nodeId, { color });
    must<HTMLSpanElement>("#node-color-value").textContent = color.toUpperCase();
    refreshNodeDetails(nodeId, "color");
  });

  difficultyInput.addEventListener("input", (event) => {
    const value = (event.target as HTMLInputElement).value.trim();
    const parsed = Number(value);
    const difficulty = value === "" || !Number.isFinite(parsed) ? undefined : clamp(parsed, 1, 5);
    updateNode(nodeId, { difficulty });
    refreshNodeDetails(nodeId, "difficulty");
  });

  noteInput.addEventListener("input", (event) => {
    updateNode(nodeId, { note: (event.target as HTMLTextAreaElement).value });
    refreshNodeDetails(nodeId, "note");
  });

  must<HTMLButtonElement>("#delete-selection").addEventListener("click", () => {
    deleteSelection();
  });
}

function bindEdgeInspector(edgeId: string) {
  const labelInput = must<HTMLInputElement>("#edge-label");
  const tokenSelect = must<HTMLSelectElement>("#edge-token-type");

  bindGraphEditTransaction(labelInput);

  labelInput.addEventListener("input", (event) => {
    updateEdge(edgeId, { label: (event.target as HTMLInputElement).value });
    if (simulationActive) {
      refreshPlaythrough();
      renderNodes();
      renderGroups();
      renderSimulation();
      if (activeCenterTab === "pacing") renderPacingView(analyzeGraph());
    }
    renderEdges();
    renderWarnings(analyzeGraph());
    renderExplorer();
  });

  tokenSelect.addEventListener("change", (event) => {
    withGraphEdit(() => {
      updateEdge(edgeId, {
        tokenType: (event.target as HTMLSelectElement).value as DependencyEdge["tokenType"],
      });
      render();
    });
  });

  must<HTMLInputElement>("#consume-token").addEventListener("change", event => withGraphEdit(() => {
    updateEdge(edgeId, { consumesToken: (event.target as HTMLInputElement).checked || undefined });
    render();
  }));

  inspector.querySelector<HTMLButtonElement>("#reset-edge-route")?.addEventListener("click", async () => {
    const session = documentSession;
    const choice = await graphChoice("Reset this connector?", "Discard this connector's manual waypoints and return to automatic routing? You can undo it afterward.", [["cancel", "Cancel"], ["reset", "Reset route"]]);
    if (choice === "reset" && session === documentSession) withGraphEdit(() => { clearEdgeRouteOverride(edgeId); render(); });
  });

  inspector.querySelector<HTMLButtonElement>("#reset-edge-label")?.addEventListener("click", async () => {
    const session = documentSession;
    const choice = await graphChoice("Reset label position?", "Return this label to its automatic position? You can undo it afterward.", [["cancel", "Cancel"], ["reset", "Reset label"]]);
    if (choice === "reset" && session === documentSession) withGraphEdit(() => { clearEdgeLabelOverride(edgeId); render(); });
  });

  must<HTMLButtonElement>("#delete-selection").addEventListener("click", () => {
    deleteSelection();
  });
}

function bindGroupInspector(groupId: string) {
  const nameInput = must<HTMLInputElement>("#group-name");
  const colorInput = must<HTMLInputElement>("#group-color");

  bindGraphEditTransaction(nameInput);
  bindGraphEditTransaction(colorInput);

  nameInput.addEventListener("input", (event) => {
    updateGroup(groupId, { name: (event.target as HTMLInputElement).value });
    renderGroups();
    if (activeCenterTab === "pacing") renderPacingView(analyzeGraph());
  });

  colorInput.addEventListener("input", (event) => {
    const color = sanitizeColor((event.target as HTMLInputElement).value);
    updateGroup(groupId, { color });
    must<HTMLSpanElement>("#group-color-value").textContent = color.toUpperCase();
    renderGroups();
    if (activeCenterTab === "pacing") renderPacingView(analyzeGraph());
  });

  must<HTMLButtonElement>("#toggle-group-hidden").addEventListener("click", () => {
    toggleGroupHidden(groupId);
  });

  must<HTMLButtonElement>("#ungroup-selection").addEventListener("click", () => {
    ungroup(groupId);
  });

  must<HTMLButtonElement>("#delete-group").addEventListener("click", () => {
    void deleteGroupWithConfirmation(groupId);
  });
}

function bindGraphEditTransaction(element: HTMLElement) {
  element.addEventListener("focus", () => {
    beginGraphEdit();
  });

  element.addEventListener("input", () => {
    beginGraphEdit();
  });

  element.addEventListener("change", () => {
    commitGraphEdit();
  });

  element.addEventListener("blur", () => {
    commitGraphEdit();
  });
}

function beginSelectionBox(event: PointerEvent, point: Point) {
  if (event.button !== 0) {
    return;
  }

  event.preventDefault();
  selectionBoxState = {
    start: point,
    current: point,
    additive: isSelectionModifier(event),
    initialNodeIds: new Set(selectedNodeIds),
    hasMoved: false,
  };

  window.addEventListener("pointermove", handleSelectionBoxMove);
  window.addEventListener("pointerup", finishSelectionBox, { once: true });
}

function handleSelectionBoxMove(event: PointerEvent) {
  if (!selectionBoxState) {
    return;
  }

  selectionBoxState.current = getCanvasPoint(event.clientX, event.clientY);
  selectionBoxState.hasMoved ||= distanceBetween(selectionBoxState.start, selectionBoxState.current) > 4;

  if (!selectionBoxState.hasMoved) {
    return;
  }

  const selectedByBox = nodesInRect(rectFromPoints(selectionBoxState.start, selectionBoxState.current));
  const nextSelection = selectionBoxState.additive
    ? new Set([...selectionBoxState.initialNodeIds, ...selectedByBox])
    : new Set(selectedByBox);

  setSelectedNodes(nextSelection);
  renderNodes();
  renderEdges();
  renderInspector();
  renderSelectionBox();
}

function finishSelectionBox() {
  const state = selectionBoxState;
  selectionBoxState = null;
  window.removeEventListener("pointermove", handleSelectionBoxMove);

  if (state && !state.hasMoved && !state.additive) {
    clearSelection();
  }

  renderSelectionBox();
  render();
}

function nodesInRect(rect: Rect) {
  return visibleNodes()
    .filter((node) =>
      rectsIntersect(rect, {
        left: node.x,
        top: node.y,
        right: node.x + node.width,
        bottom: node.y + node.height,
      }),
    )
    .map((node) => node.id);
}

function handleGroupPointerDown(event: PointerEvent, groupId: string) {
  if (activeTool === "node") {
    const point = getCanvasPoint(event.clientX, event.clientY);
    const ghostPosition = nodeGhostPosition ?? positionNodeForPlacement(point.x - DEFAULT_NODE_WIDTH / 2, point.y - DEFAULT_NODE_HEIGHT / 2);
    addNodeAt(ghostPosition.x, ghostPosition.y);
    return;
  }

  if (activeTool !== "select" || event.button !== 0) {
    selectOnlyGroup(groupId);
    render();
    return;
  }

  const group = getGroup(groupId);
  const bounds = group ? groupBounds(group) : null;

  selectOnlyGroup(groupId);

  if (!group || !bounds) {
    render();
    return;
  }

  const originPositions = group.nodeIds
    .map((nodeId) => getNode(nodeId))
    .filter((node): node is PuzzleNode => node !== undefined)
    .map((node) => ({
      nodeId: node.id,
      x: node.x,
      y: node.y,
      width: node.width,
      height: node.height,
    }));

  if (originPositions.length === 0) {
    render();
    return;
  }

  const point = getCanvasPoint(event.clientX, event.clientY);
  event.preventDefault();
  beginGraphEdit();
  groupDragState = {
    groupId,
    originalEdges: edges,
    startPoint: point,
    originBounds: bounds,
    originPositions,
    offsetX: point.x - bounds.left,
    offsetY: point.y - bounds.top,
  };

  window.addEventListener("pointermove", handleGroupDragMove);
  window.addEventListener("pointerup", finishGroupDrag, { once: true });
  render();
}

function handleGroupDragMove(event: PointerEvent) {
  if (!groupDragState) {
    return;
  }

  const point = getCanvasPoint(event.clientX, event.clientY);
  const targetLeft = snapToGrid ? snapCoordinate(point.x - groupDragState.offsetX) : point.x - groupDragState.offsetX;
  const targetTop = snapToGrid ? snapCoordinate(point.y - groupDragState.offsetY) : point.y - groupDragState.offsetY;
  const desiredDelta = {
    x: targetLeft - groupDragState.originBounds.left,
    y: targetTop - groupDragState.originBounds.top,
  };
  const delta = clampGroupDragDelta(world, desiredDelta, groupDragState.originPositions);
  const positionsByNodeId = new Map(
    groupDragState.originPositions.map((position) => [
      position.nodeId,
      {
        x: position.x + delta.x,
        y: position.y + delta.y,
      },
    ]),
  );

  if (!applyDraggedPositions(positionsByNodeId)) return;
  renderDraggedPositions(positionsByNodeId);

  if (visibleEdges().length > 0) {
    scheduleEdgePreview();
  } else {
    renderEdges();
  }
}

function finishGroupDrag() {
  if (groupDragState) restoreRoutesForUnmovedNodes(groupDragState.originPositions, groupDragState.originalEdges);
  groupDragState = null;
  cancelScheduledEdgePreview();
  window.removeEventListener("pointermove", handleGroupDragMove);
  render();
  commitGraphEdit();
}

function beginEdgeRouteDrag(event: PointerEvent, edgeId: string) {
  const edge = getEdge(edgeId);
  const route = edge ? routeForEdge(edge) : null;

  selectOnlyEdge(edgeId);

  if (!edge || !route) {
    render();
    return;
  }

  const points = routePointsForEdge(edge, pathPointsFromSvgPath(route.path));
  const point = getCanvasPoint(event.clientX, event.clientY);
  const segmentIndex = points ? nearestRouteSegmentIndex(point, points) : null;

  if (!points || segmentIndex === null) {
    render();
    return;
  }

  event.preventDefault();
  beginGraphEdit();
  edgeRouteDragState = {
    edgeId,
    segmentIndex,
    orientation: segmentOrientation(points[segmentIndex], points[segmentIndex + 1]),
    startPoint: point,
    originalPoints: points,
  };

  window.addEventListener("pointermove", handleEdgeRouteDragMove);
  window.addEventListener("pointerup", finishEdgeRouteDrag, { once: true });
  render();
}

function handleEdgeRouteDragMove(event: PointerEvent) {
  if (!edgeRouteDragState) {
    return;
  }

  const point = getCanvasPoint(event.clientX, event.clientY);
  const nextPoints = movedRoutePoints(edgeRouteDragState, point);
  updateEdge(edgeRouteDragState.edgeId, { manualRoute: nextPoints });
  renderEdges();
}

function finishEdgeRouteDrag() {
  edgeRouteDragState = null;
  window.removeEventListener("pointermove", handleEdgeRouteDragMove);
  render();
  commitGraphEdit();
}

function beginEdgeLabelDrag(event: PointerEvent, edgeId: string) {
  const edge = getEdge(edgeId);
  const route = edge ? routeForEdge(edge) : null;

  selectOnlyEdge(edgeId);

  if (!edge || !route) {
    render();
    return;
  }

  const points = pathPointsFromSvgPath(route.path);

  if (points.length < 2) {
    render();
    return;
  }

  const point = getCanvasPoint(event.clientX, event.clientY);
  const routeLabelPoint = { x: route.labelX, y: route.labelY };
  const originalPosition =
    typeof edge.manualLabelPosition === "number"
      ? edge.manualLabelPosition
      : nearestPolylinePosition(routeLabelPoint, points);

  event.preventDefault();
  beginGraphEdit();
  edgeLabelDragState = {
    edgeId,
    originalPosition,
    startPointerPosition: nearestPolylinePosition(point, points),
  };

  window.addEventListener("pointermove", handleEdgeLabelDragMove);
  window.addEventListener("pointerup", finishEdgeLabelDrag, { once: true });
  render();
}

function handleEdgeLabelDragMove(event: PointerEvent) {
  if (!edgeLabelDragState) {
    return;
  }

  const edge = getEdge(edgeLabelDragState.edgeId);
  const route = edge ? routeForEdge(edge) : null;

  if (!edge || !route) {
    return;
  }

  const points = pathPointsFromSvgPath(route.path);

  if (points.length < 2) {
    return;
  }

  const point = getCanvasPoint(event.clientX, event.clientY);
  const pointerPosition = nearestPolylinePosition(point, points);
  const manualLabelPosition = clamp(
    edgeLabelDragState.originalPosition + pointerPosition - edgeLabelDragState.startPointerPosition,
    0,
    1,
  );

  updateEdge(edgeLabelDragState.edgeId, { manualLabelPosition });
  renderEdges();
}

function finishEdgeLabelDrag() {
  edgeLabelDragState = null;
  window.removeEventListener("pointermove", handleEdgeLabelDragMove);
  render();
  commitGraphEdit();
}

function applyNodeResize(nodeId: string, bounds: Pick<PuzzleNode, "x" | "y" | "width" | "height">) {
  const node = getNode(nodeId);
  if (!node || (node.x === bounds.x && node.y === bounds.y && node.width === bounds.width && node.height === bounds.height)) return;
  clearSavedAutomaticRoutes();
  nodes = nodes.map(candidate => candidate.id === nodeId ? { ...candidate, ...bounds } : candidate);
  renderDraggedPositions(new Map([[nodeId, bounds]]));
  resizeWorld(Math.max(world.width, bounds.x + bounds.width + 220), Math.max(world.height, bounds.y + bounds.height + 220));
  scheduleEdgePreview();
}

function beginNodeResize(event: PointerEvent, nodeId: string, corner: NodeResizeCorner) {
  event.stopPropagation();
  if (event.button !== 0 || activeTool !== "select" || nodeResizeState) return;
  const node = getNode(nodeId);
  if (!node) return;
  event.preventDefault();
  commitGraphEdit();
  beginGraphEdit();
  nodeResizeState = { nodeId, corner, pointerId: event.pointerId, originalEdges: edges,
    start: getCanvasPoint(event.clientX, event.clientY),
    origin: { x: node.x, y: node.y, width: node.width, height: node.height } };
  graphSpace.dataset.resizeCorner = corner;
  window.addEventListener("pointermove", handleNodeResizeMove);
  window.addEventListener("pointerup", finishNodeResize);
  window.addEventListener("pointercancel", cancelNodeResize);
}

function handleNodeResizeMove(event: PointerEvent) {
  const state = nodeResizeState;
  if (!state || event.pointerId !== state.pointerId) return;
  event.preventDefault();
  const point = getCanvasPoint(event.clientX, event.clientY);
  applyNodeResize(state.nodeId, resizedNodeBounds(snapToGrid, state.origin, state.corner,
    { x: point.x - state.start.x, y: point.y - state.start.y }));
}

function finishNodeResize(event?: PointerEvent) {
  if (!nodeResizeState || (event && event.pointerId !== nodeResizeState.pointerId)) return;
  restoreRoutesForUnmovedNodes([{ nodeId: nodeResizeState.nodeId, ...nodeResizeState.origin }], nodeResizeState.originalEdges);
  nodeResizeState = null;
  delete graphSpace.dataset.resizeCorner;
  window.removeEventListener("pointermove", handleNodeResizeMove);
  window.removeEventListener("pointerup", finishNodeResize);
  window.removeEventListener("pointercancel", cancelNodeResize);
  cancelScheduledEdgePreview();
  render();
  commitGraphEdit();
}

function cancelNodeResize(event?: PointerEvent) {
  if (!nodeResizeState || (event && event.pointerId !== nodeResizeState.pointerId)) return;
  applyNodeResize(nodeResizeState.nodeId, nodeResizeState.origin);
  finishNodeResize();
}

function handleNodeResizeKey(event: KeyboardEvent, nodeId: string, corner: NodeResizeCorner) {
  const directions: Record<string, Point> = { ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 },
    ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 } };
  const direction = directions[event.key], node = getNode(nodeId);
  if (!direction || !node || event.metaKey || event.ctrlKey || event.altKey) return;
  event.preventDefault();
  event.stopPropagation();
  const step = snapToGrid ? SNAP_GRID_SIZE : event.shiftKey ? 10 : 1;
  commitGraphEdit();
  withGraphEdit(() => {
    applyNodeResize(nodeId, resizedNodeBounds(snapToGrid, node, corner, { x: direction.x * step, y: direction.y * step }));
    render();
  });
  [...nodeLayer.querySelectorAll<HTMLElement>(".node")].find(element => element.dataset.nodeId === nodeId)
    ?.querySelector<HTMLElement>(`.resize-${corner}`)?.focus({ preventScroll: true });
}

function handleNodePointerDown(event: PointerEvent, nodeId: string) {
  if (event.button !== 0) return;
  event.preventDefault();
  if (activeTool === "connect") {
    if (!pendingConnectionFrom) {
      selectOnlyNode(nodeId);
      pendingConnectionFrom = nodeId;
      render();
      return;
    }

    addDependency(pendingConnectionFrom, nodeId);
    return;
  }

  if (isSelectionModifier(event)) {
    toggleNodeSelection(nodeId);
    render();
    return;
  }

  if (selectedNodeIds.has(nodeId)) {
    selectedNodeId = nodeId;
    selectedEdgeId = null;
  } else {
    selectOnlyNode(nodeId);
  }

  pendingConnectionFrom = null;

  const node = getNode(nodeId);

  if (!node) {
    return;
  }

  const point = getCanvasPoint(event.clientX, event.clientY);
  const nodeIds = selectedNodeIds.has(nodeId) ? [...selectedNodeIds] : [nodeId];
  const originPositions = nodeIds
    .map((selectedId) => getNode(selectedId))
    .filter((selectedNode): selectedNode is PuzzleNode => selectedNode !== undefined)
    .map((selectedNode) => ({
      nodeId: selectedNode.id,
      x: selectedNode.x,
      y: selectedNode.y,
      width: selectedNode.width,
      height: selectedNode.height,
    }));

  beginGraphEdit();

  dragState = {
    primaryNodeId: nodeId,
    originalEdges: edges,
    nodeIds: originPositions.map((position) => position.nodeId),
    startPoint: point,
    originPositions,
    offsetX: point.x - node.x,
    offsetY: point.y - node.y,
  };

  window.addEventListener("pointermove", handleDragMove);
  window.addEventListener("pointerup", finishDrag, { once: true });
  render();
}

function handleDragMove(event: PointerEvent) {
  if (!dragState) {
    return;
  }

  const point = getCanvasPoint(event.clientX, event.clientY);
  const primaryOrigin = dragState.originPositions.find((position) => position.nodeId === dragState?.primaryNodeId);

  if (!primaryOrigin) {
    return;
  }

  const primaryPosition = positionNodeForDrag(point.x - dragState.offsetX, point.y - dragState.offsetY);
  const desiredDelta = {
    x: primaryPosition.x - primaryOrigin.x,
    y: primaryPosition.y - primaryOrigin.y,
  };
  const delta = clampGroupDragDelta(world, desiredDelta, dragState.originPositions);
  const positionsByNodeId = new Map(
    dragState.originPositions.map((position) => [
      position.nodeId,
      {
        x: position.x + delta.x,
        y: position.y + delta.y,
      },
    ]),
  );

  if (!applyDraggedPositions(positionsByNodeId)) return;
  renderDraggedPositions(positionsByNodeId);

  if (visibleEdges().length > 0) {
    scheduleEdgePreview();
  } else {
    renderEdges();
  }
}

function finishDrag() {
  if (dragState) restoreRoutesForUnmovedNodes(dragState.originPositions, dragState.originalEdges);
  dragState = null;
  cancelScheduledEdgePreview();
  window.removeEventListener("pointermove", handleDragMove);
  render();
  commitGraphEdit();
}

function updateNode(nodeId: string, patch: Partial<PuzzleNode>) {
  if (["x", "y", "width", "height"].some(key => key in patch)) {
    clearSavedAutomaticRoutes();
    invalidateAutomaticRoutes();
  }
  nodes = nodes.map((node) => (node.id === nodeId ? { ...node, ...patch } : node));
  noteGraphChanged();
}

function updateEdge(edgeId: string, patch: Partial<DependencyEdge>) {
  if (["from", "to", "label", "manualRoute"].some(key => key in patch)) invalidateAutomaticRoutes();
  edges = edges.map(edge => {
    if (edge.id !== edgeId) return edge;
    const updated = { ...edge, ...patch };
    if ("manualRoute" in patch || "from" in patch || "to" in patch) delete updated.automaticRoute;
    return updated;
  });
  noteGraphChanged();
}

function updateGroup(groupId: string, patch: Partial<PuzzleGroup>) {
  groups = groups.map((group) => (group.id === groupId ? { ...group, ...patch } : group));
  noteGraphChanged();
}

function updateChartMetadata(patch: { title?: string; description?: string }) {
  if (!currentGraph) {
    return;
  }

  currentGraph = {
    ...currentGraph,
    ...(typeof patch.title === "string" ? { title: patch.title } : {}),
    ...(typeof patch.description === "string"
      ? { description: patch.description.trim() ? patch.description : undefined }
      : {}),
  };
  renderProjectHeading();
  noteGraphChanged();
}

function clearEdgeRouteOverride(edgeId: string) {
  invalidateAutomaticRoutes();
  edges = edges.map((edge) => {
    if (edge.id !== edgeId) {
      return edge;
    }

    const next = { ...edge };
    delete next.manualRoute;
    return next;
  });
}

function clearEdgeLabelOverride(edgeId: string) {
  edges = edges.map((edge) => {
    if (edge.id !== edgeId) {
      return edge;
    }

    const next = { ...edge };
    delete next.manualLabelPosition;
    return next;
  });
}

function getEdge(edgeId: string) {
  ensureEdgeAdjacency();
  return edgesById.get(edgeId);
}

function getGroup(groupId: string) {
  return groups.find((group) => group.id === groupId);
}

function visibleNodes() {
  return nodes.filter((node) => !isNodeHidden(node.id) && (!focusNodeIds || focusNodeIds.has(node.id)));
}

function visibleEdges() {
  return edges.filter((edge) => !isNodeHidden(edge.from) && !isNodeHidden(edge.to) &&
    (!focusNodeIds || (focusNodeIds.has(edge.from) && focusNodeIds.has(edge.to))));
}

function isNodeHidden(nodeId: string) {
  if (focusNodeIds?.has(nodeId)) return false;
  return groups.some((group) => group.hidden && group.nodeIds.includes(nodeId));
}

function groupBounds(group: PuzzleGroup): Rect | null {
  const groupNodes = group.nodeIds
    .filter((id) => !focusNodeIds || focusNodeIds.has(id))
    .map((nodeId) => getNode(nodeId))
    .filter((node): node is PuzzleNode => node !== undefined);

  if (groupNodes.length === 0) {
    return null;
  }

  const left = Math.max(0, minOf(groupNodes.map((node) => node.x), 0) - GROUP_PADDING_X);
  const top = Math.max(0, minOf(groupNodes.map((node) => node.y), 0) - GROUP_PADDING_TOP);
  const right = Math.min(
    world.width,
    Math.max(left + 180, maxOf(groupNodes.map((node) => node.x + node.width), left) + GROUP_PADDING_X),
  );
  const bottom = Math.min(
    world.height,
    Math.max(top + 132, maxOf(groupNodes.map((node) => node.y + node.height), top) + GROUP_PADDING_BOTTOM),
  );

  return {
    left,
    top,
    right,
    bottom,
  };
}

function invalidateAutomaticRoutes(positionsOnly = false) {
  automaticRoutesDirty = true;
  router.invalidate(positionsOnly);
}

function clearSavedAutomaticRoutes() {
  if (!edges.some(edge => edge.automaticRoute)) return;
  edges = edges.map(edge => {
    if (!edge.automaticRoute) return edge;
    const { automaticRoute: _saved, ...rest } = edge;
    return rest;
  });
}

function restoreRoutesForUnmovedNodes(origins: Array<{ nodeId: string; x: number; y: number; width: number; height: number }>, originalEdges: DependencyEdge[]) {
  if (origins.every(origin => {
    const node = getNode(origin.nodeId);
    return node && node.x === origin.x && node.y === origin.y && node.width === origin.width && node.height === origin.height;
  })) edges = originalEdges;
}

function routingDragActive() {
  // Moving boxes uses the same live router as release. Editing a manual
  // connector must not start an automatic routing job underneath the gesture.
  return !!edgeRouteDragState;
}

function refreshAutomaticRoutesIfNeeded() {
  if (currentGraph && automaticRoutesDirty && !routingDragActive()) void ensureAutomaticRouting();
}

async function ensureAutomaticRouting(): Promise<void> {
  const ready = () => !!currentGraph && automaticRoutesDirty && !routingDragActive();
  if (!ready()) return;
  if (!edges.some(edge => !edge.manualRoute && !edge.automaticRoute) && !crossTabPortals(true).length) {
    automaticRoutesDirty = false;
    return;
  }
  return router.ensure({
    ready,
    dragging: () => !!(dragState || nodeResizeState || groupDragState || referenceDragState?.moved),
    compute(engine) {
      const portals = crossTabPortals(true);
      return engine.layout([...nodes, ...portals.map(portal => portal.node)],
        [...edges, ...portals.map(portal => portal.edge)], "fixed");
    },
    apply(geometry, stale) {
      automaticRoutes = decorateRoutedLayout(geometry, getEdge);
      automaticRoutesDirty = stale;
      routingError = null;
      resizeWorld(Math.max(world.width, automaticRoutes.width), Math.max(world.height, automaticRoutes.height));
      renderEdges();
      renderGroups();
      renderWarnings(analyzeGraph());
    },
    failed(message) {
      routingError = message;
      automaticRoutesDirty = false;
      renderWarnings(analyzeGraph());
    },
  });
}

// Paint port-preserving feedback immediately, then replace it with a D2 result
// during the drag. Release reuses that result if the positions haven't changed.
function scheduleEdgePreview() {
  invalidateAutomaticRoutes(true);
  if (edgePreviewHandle !== null) return;
  edgePreviewHandle = window.requestAnimationFrame(() => {
    edgePreviewHandle = null;
    const movedIds = nodeResizeState ? [nodeResizeState.nodeId] : dragState?.nodeIds ?? groupDragState?.originPositions.map(position => position.nodeId) ?? [];
    const affected = new Set(movedIds.flatMap(id => [...incomingEdges(id), ...outgoingEdges(id)].map(edge => edge.id)));
    renderEdges(affected);
  });
}

function applyDraggedPositions(positions: Map<string, Point>) {
  const moved = moveSelection(nodes, edges, positions);
  if (!moved) return false;
  nodes = moved.nodes;
  edges = moved.edges;
  clearSavedAutomaticRoutes();
  return true;
}

function renderDraggedPositions(positions: Map<string, Point>) {
  nodeLayer.querySelectorAll<HTMLElement>(".node").forEach(element => {
    const point = positions.get(element.dataset.nodeId ?? "");
    if (point) {
      element.style.left = `${point.x}px`; element.style.top = `${point.y}px`;
      const node = getNode(element.dataset.nodeId!);
      if (node) { element.style.width = `${node.width}px`; element.style.height = `${node.height}px`; }
    }
  });
  groupLayer.querySelectorAll<HTMLElement>(".group-box").forEach(element => {
    const group = getGroup(element.dataset.groupId ?? "");
    if (!group?.nodeIds.some(id => positions.has(id))) return;
    const bounds = groupBounds(group);
    if (!bounds) return;
    Object.assign(element.style, { left: `${bounds.left}px`, top: `${bounds.top}px`,
      width: `${bounds.right-bounds.left}px`, height: `${bounds.bottom-bounds.top}px` });
  });
}

function cancelScheduledEdgePreview() {
  if (edgePreviewHandle !== null) {
    window.cancelAnimationFrame(edgePreviewHandle);
    edgePreviewHandle = null;
  }
}

async function computeRoutedLayout(mode: LayoutMode): Promise<RoutedLayout> {
  const portals = crossTabPortals(true);
  const inputNodes = [...nodes, ...portals.map(portal => portal.node)];
  const inputEdges = [...edges, ...portals.map(portal => portal.edge)];
  const layoutEngine = await router.engine();
  const geometry = await layoutEngine.layout(inputNodes, inputEdges, mode);
  const layout = decorateRoutedLayout(geometry, getEdge);
  if (mode === "fixed") return layout;
  const left = minOf([...layout.nodes.values()].map(node => node.x), 0);
  const top = minOf([...layout.nodes.values()].map(node => node.y), 0);
  return translateRoutedLayout(getEdge, layout, { x: 64 - left, y: 64 - top });
}

function savedAutomaticLayout(): RoutedLayout | null {
  const saved = edges.filter(edge => !edge.manualRoute && edge.automaticRoute);
  if (!saved.length) return null;
  const layout = decorateRoutedLayout({
    nodes: new Map(nodes.map(node => [node.id, { ...node }])),
    edges: new Map(saved.map(edge => [edge.id, edge.automaticRoute!.points])),
  }, getEdge);
  for (const edge of saved) {
    const route = layout.edges.get(edge.id)!;
    const label = pointAtPolylinePosition(edge.automaticRoute!.points, edge.automaticRoute!.labelPosition);
    route.labelX = label.x;
    route.labelY = label.y;
  }
  return layout;
}

function edgeLabelAttachmentReport() {

  return edges
    .filter((edge) => edge.label.trim())
    .map((edge) => {
      const route = routeForEdge(edge);

      if (!route) {
        return {
          attached: false,
          distance: Number.POSITIVE_INFINITY,
          edgeId: edge.id,
          label: edge.label,
          labelX: null,
          labelY: null,
        };
      }

      const labelPoint = { x: route.labelX, y: route.labelY };
      const routePoints = pathPointsFromSvgPath(route.path);
      const distance = nearestPointDistance(labelPoint, labelPathCandidates(routePoints));

      return {
        attached: distance <= 2,
        distance: round(distance),
        edgeId: edge.id,
        label: edge.label,
        labelX: round(route.labelX),
        labelY: round(route.labelY),
      };
    });
}

function canvasEditGestureActive() {
  return !!(dragState || nodeResizeState || groupDragState || selectionBoxState ||
    edgeRouteDragState || edgeLabelDragState || referenceDragState);
}

function beginCanvasPan(event: PointerEvent) {
  if (event.button !== 2 && !canvasPanState) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.button !== 2 || canvasPanState || canvasEditGestureActive()) return;
  canvasPanState = { nodeId: (event.target as Element).closest<HTMLElement>(".node")?.dataset.nodeId, pointerId: event.pointerId, start: { x: event.clientX, y: event.clientY },
    scrollLeft: canvasScroll.scrollLeft, scrollTop: canvasScroll.scrollTop };
  canvasScroll.classList.add("is-panning");
  nodeGhostPosition = null;
  renderNodeGhost();
  // Capture keeps panning reliable if the pointer leaves the canvas/window.
  try { canvasScroll.setPointerCapture(event.pointerId); } catch { /* Synthetic events have no active pointer. */ }
  window.addEventListener("pointermove", handleCanvasPanMove, { capture: true });
  window.addEventListener("pointerup", finishCanvasPan, { capture: true });
  window.addEventListener("pointercancel", finishCanvasPan, { capture: true });
  canvasScroll.addEventListener("lostpointercapture", finishCanvasPan);
}

function handleCanvasPanMove(event: PointerEvent) {
  const state = canvasPanState;
  if (!state || event.pointerId !== state.pointerId) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (Math.hypot(event.clientX - state.start.x, event.clientY - state.start.y) > 4) state.nodeId = undefined;
  // Client coordinates are already screen pixels; do not scale this delta by zoom.
  canvasScroll.scrollLeft = Math.max(0, state.scrollLeft + state.start.x - event.clientX);
  canvasScroll.scrollTop = Math.max(0, state.scrollTop + state.start.y - event.clientY);
}

function finishCanvasPan(event?: PointerEvent) {
  const state = canvasPanState;
  if (!state || (event && event.pointerId !== state.pointerId)) return;
  event?.preventDefault();
  event?.stopImmediatePropagation();
  canvasPanState = null;
  canvasScroll.classList.remove("is-panning");
  window.removeEventListener("pointermove", handleCanvasPanMove, true);
  window.removeEventListener("pointerup", finishCanvasPan, true);
  window.removeEventListener("pointercancel", finishCanvasPan, true);
  canvasScroll.removeEventListener("lostpointercapture", finishCanvasPan);
  if (canvasScroll.hasPointerCapture?.(state.pointerId)) canvasScroll.releasePointerCapture(state.pointerId);
  if (event?.type === "pointerup" && state.nodeId && Math.hypot(event.clientX - state.start.x, event.clientY - state.start.y) <= 4) {
    const id = state.nodeId;
    const panel = showPanel(getNode(id)?.title ?? "Puzzle", '<button class="report-row" type="button">What if the player never solves this?</button>');
    panel.querySelector(".report-row")!.addEventListener("click", () => { panel.close(); visitResult(id, "impact"); });
  }
}

function setZoom(nextZoom: number, anchor?: { clientX: number; clientY: number }) {
  const previousZoom = zoom;
  const next = roundZoom(clamp(nextZoom, MIN_ZOOM, MAX_ZOOM));

  if (next === previousZoom) {
    return;
  }

  const scrollRect = canvasScroll.getBoundingClientRect();
  const anchorX = anchor ? anchor.clientX - scrollRect.left : canvasScroll.clientWidth / 2;
  const anchorY = anchor ? anchor.clientY - scrollRect.top : canvasScroll.clientHeight / 2;
  const worldX = (canvasScroll.scrollLeft + anchorX) / previousZoom;
  const worldY = (canvasScroll.scrollTop + anchorY) / previousZoom;

  zoom = next;
  applyZoom();

  canvasScroll.scrollLeft = worldX * zoom - anchorX;
  canvasScroll.scrollTop = worldY * zoom - anchorY;

  if (activeTool === "node") {
    nodeGhostPosition = null;
    renderNodeGhost();
  }
}

function fitGraphToView() {
  const widthFit = (canvasScroll.clientWidth - 48) / world.width;
  const heightFit = (canvasScroll.clientHeight - 48) / world.height;

  zoom = roundZoom(clamp(Math.min(widthFit, heightFit, 1), MIN_ZOOM, MAX_ZOOM));
  applyZoom();
  canvasScroll.scrollLeft = 0;
  canvasScroll.scrollTop = 0;

  if (activeTool === "node") {
    nodeGhostPosition = null;
    renderNodeGhost();
  }
}

function applyZoom() {
  graphViewport.style.width = `${Math.ceil(world.width * zoom)}px`;
  graphViewport.style.height = `${Math.ceil(world.height * zoom)}px`;
  graphSpace.style.transform = `scale(${zoom})`;
  graphSpace.style.setProperty("--graph-emphasis-scale", String(Math.min(6, Math.max(1, 1 / zoom))));
  zoomLevel.textContent = `${Math.round(zoom * 100)}%`;
  zoomOutButton.disabled = zoom <= MIN_ZOOM + 0.001;
  zoomInButton.disabled = zoom >= MAX_ZOOM - 0.001;
}

function resizeWorld(width: number, height: number) {
  world = {
    width,
    height,
  };
  graphSpace.style.width = `${world.width}px`;
  graphSpace.style.height = `${world.height}px`;
  applyZoom();
  edgeLayer.setAttribute("width", `${world.width}`);
  edgeLayer.setAttribute("height", `${world.height}`);
  edgeLayer.setAttribute("viewBox", `0 0 ${world.width} ${world.height}`);
}

function analyzeGraph(): GraphAnalysis {
  return analyzeStructure(nodes, getTopology(), dependencyModel(), routingError);
}

let topologyNodes: PuzzleNode[] | null = null;
let topologyEdges: DependencyEdge[] | null = null;
let cachedTopology: Topology;
function getTopology(): Topology {
  if (topologyNodes !== nodes || topologyEdges !== edges) {
    cachedTopology = computeTopology(nodes, dependencyModel());
    topologyNodes = nodes; topologyEdges = edges;
  }
  return cachedTopology;
}

function dependencyModel() {
  if (modelNodes !== nodes || modelEdges !== edges) {
    // Geometry, labels and styling replace records too. Keep structural caches
    // when IDs, rules, narrative references and dependency endpoints agree.
    if (!modelNodes || !modelEdges || nodes.length !== modelNodes.length || edges.length !== modelEdges.length ||
        nodes.some((node, i) => {
          const old = modelNodes![i];
          return node.id !== old.id || node.prerequisiteMode !== old.prerequisiteMode ||
            node.narrativeReferences !== old.narrativeReferences;
        }) || edges.some((edge, i) => edge.from !== modelEdges![i].from || edge.to !== modelEdges![i].to)) {
      cachedModel = new DependencyModel(nodes, edges);
    }
    modelNodes = nodes;
    modelEdges = edges;
  }
  return cachedModel;
}

function getAncestors(nodeId: string) {
  return [...dependencyModel().guaranteedAncestors(nodeId)]
    .map(id => getNode(id)).filter((node): node is PuzzleNode => !!node).sort(compareNodesByPosition);
}

// Graph lookups are memoized on the identity of the `nodes`/`edges` arrays.
// Every mutation in this module replaces those arrays wholesale (never edits in
// place), so an identity check is enough to know the cache is still valid. This
// turns getNode/incoming/outgoing from O(N)/O(E) scans into O(1) map lookups,
// which matters because they are called inside per-node render and analysis loops.
const EMPTY_EDGES: readonly DependencyEdge[] = Object.freeze([]);

let nodeIndexSource: PuzzleNode[] | null = null;
let nodeIndexValue = new Map<string, PuzzleNode>();
let edgeAdjacencySource: DependencyEdge[] | null = null;
let incomingEdgeMap = new Map<string, DependencyEdge[]>();
let outgoingEdgeMap = new Map<string, DependencyEdge[]>();
let edgesById = new Map<string, DependencyEdge>();

function nodeIndex() {
  if (nodeIndexSource !== nodes) {
    nodeIndexValue = new Map(nodes.map((node) => [node.id, node]));
    nodeIndexSource = nodes;
  }

  return nodeIndexValue;
}

function ensureEdgeAdjacency() {
  if (edgeAdjacencySource === edges) {
    return;
  }

  incomingEdgeMap = new Map();
  outgoingEdgeMap = new Map();
  edgesById = new Map();

  for (const edge of edges) {
    edgesById.set(edge.id, edge);
    const outgoing = outgoingEdgeMap.get(edge.from);
    if (outgoing) {
      outgoing.push(edge);
    } else {
      outgoingEdgeMap.set(edge.from, [edge]);
    }

    const incoming = incomingEdgeMap.get(edge.to);
    if (incoming) {
      incoming.push(edge);
    } else {
      incomingEdgeMap.set(edge.to, [edge]);
    }
  }

  edgeAdjacencySource = edges;
}

function getNode(nodeId: string) {
  return nodeIndex().get(nodeId);
}

// The returned arrays are shared cache entries; callers treat them as read-only
// (verified: no caller mutates the result in place — they map/filter/reduce).
function incomingEdges(nodeId: string): readonly DependencyEdge[] {
  ensureEdgeAdjacency();
  return incomingEdgeMap.get(nodeId) ?? EMPTY_EDGES;
}

function outgoingEdges(nodeId: string): readonly DependencyEdge[] {
  ensureEdgeAdjacency();
  return outgoingEdgeMap.get(nodeId) ?? EMPTY_EDGES;
}

function getCanvasPoint(clientX: number, clientY: number) {
  const rect = graphSpace.getBoundingClientRect();

  return {
    x: (clientX - rect.left) / zoom,
    y: (clientY - rect.top) / zoom,
  };
}

function clampNodePosition(x: number, y: number): Point {
  return {
    x: clamp(x, 40, world.width - 260),
    y: clamp(y, 60, world.height - 180),
  };
}

function positionNodeForPlacement(x: number, y: number): Point {
  if (!snapToGrid) {
    return clampNodePosition(x, y);
  }

  return {
    x: snapCoordinateWithin(x, 40, world.width - 260),
    y: snapCoordinateWithin(y, 60, world.height - 180),
  };
}

function positionNodeForDrag(x: number, y: number): Point {
  if (!snapToGrid) {
    return {
      x: clamp(x, 30, world.width - 250),
      y: clamp(y, 42, world.height - 150),
    };
  }

  return {
    x: snapCoordinateWithin(x, 30, world.width - 250),
    y: snapCoordinateWithin(y, 42, world.height - 150),
  };
}

function rememberGraph(document: GraphDocumentV2, sourceName: string, filePath?: string) {
  const openedAt = new Date().toISOString();
  const id = recentGraphId(document.title, sourceName, filePath);
  recentGraphs = [
    {
      id,
      title: document.title,
      sourceName,
      openedAt,
      document: cloneGraphDocument(document),
      filePath,
    },
    ...recentGraphs.filter((recent) => recent.id !== id),
  ].slice(0, 8);
  saveRecentGraphs(recentGraphs);
}

function forgetRecentGraph(recentId: string) {
  recentGraphs = recentGraphs.filter((recent) => recent.id !== recentId);
  saveRecentGraphs(recentGraphs);
  renderWelcome();
  hydrateIcons();
}

function clearRecentGraphs() {
  recentGraphs = [];
  saveRecentGraphs(recentGraphs);
  renderWelcome();
  hydrateIcons();
}

function loadThemeMode(): ThemeMode {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);

    if (stored === "light" || stored === "dark") {
      return stored;
    }
  } catch {
    // Theme persistence is optional; use the system preference if storage is unavailable.
  }

  return window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ? "dark" : "light";
}

function setTheme(nextTheme: ThemeMode) {
  themeMode = nextTheme;

  try {
    localStorage.setItem(THEME_STORAGE_KEY, themeMode);
  } catch {
    // The toggle still works for this session if local storage is unavailable.
  }

  applyTheme(themeMode);
}

function loadSnapToGrid() {
  try {
    return localStorage.getItem(SNAP_TO_GRID_STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

function setSnapToGrid(nextSnapToGrid: boolean) {
  snapToGrid = nextSnapToGrid;

  try {
    localStorage.setItem(SNAP_TO_GRID_STORAGE_KEY, String(snapToGrid));
  } catch {
    // The editor preference can still work for this session without storage.
  }

  if (activeTool === "node" && nodeGhostPosition) {
    nodeGhostPosition = positionNodeForPlacement(nodeGhostPosition.x, nodeGhostPosition.y);
    renderNodeGhost();
  }

  updateSnapGridControl();
}

function updateSnapGridControl() {
  snapGridButton.classList.toggle("active", snapToGrid);
  snapGridButton.setAttribute("aria-pressed", String(snapToGrid));
  snapGridButton.title = snapToGrid ? "Snap to grid is on" : "Snap to grid is off";
}

function applyTheme(nextTheme: ThemeMode) {
  document.documentElement.dataset.theme = nextTheme;
  themeToggle.setAttribute("aria-pressed", String(nextTheme === "dark"));
  themeToggle.title = nextTheme === "dark" ? "Switch to light theme" : "Switch to dark theme";
  themeToggle.setAttribute("aria-label", themeToggle.title);
  themeLabel.textContent = nextTheme === "dark" ? "Dark" : "Light";
}

function renderKindOptions(selected: NodeKind) {
  return (["puzzle", "gate", "reward"] as NodeKind[])
    .map(
      (kind) =>
        `<option value="${kind}" ${kind === selected ? "selected" : ""}>${labelForKind(kind)}</option>`,
    )
    .join("");
}

function renderTokenOptions(selected: DependencyEdge["tokenType"]) {
  return (["item", "access", "fact", "state", "permission"] as DependencyEdge["tokenType"][])
    .map(
      (token) =>
        `<option value="${token}" ${token === selected ? "selected" : ""}>${labelForToken(token)}</option>`,
    )
    .join("");
}

function hydrateIcons() {
  createIcons({
    icons: {
      Activity,
      Download,
      Eye,
      EyeOff,
      FilePlus2,
      FolderOpen,
      GitBranchPlus,
      Group: GroupIcon,
      History,
      House,
      Layers3,
      Magnet,
      Maximize2,
      Moon,
      MousePointer2,
      PanelRight,
      Redo2,
      Save,
      SquarePlus,
      Sun,
      Trash2,
      TriangleAlert,
      Undo2,
      Ungroup,
      Workflow,
      ZoomIn,
      ZoomOut,
    },
    attrs: {
      "aria-hidden": "true",
      width: 17,
      height: 17,
      "stroke-width": 2,
    },
  });
}

function installDebugApi() {
  if (!["localhost", "127.0.0.1", "::1"].includes(window.location.hostname)) {
    return;
  }

  window.__depdoodleDebug = {
    autoLayout: async () => {
      await autoArrange();
    },
    labelAttachmentReport: edgeLabelAttachmentReport,
    loadGraph: (document) => {
      openGraphDocument(document, "Debug graph", false);
    },
    waitForRouting: async () => {
      await router.engine();
      await ensureAutomaticRouting();
    },
  };
}

edgeLayer.addEventListener("pointerdown", event => {
  const target = (event.target as Element).closest<SVGElement>(".edge-pick");
  const id = target?.dataset.edgeId;
  if (!id) return;
  event.stopPropagation();
  if (target.classList.contains("edge-label-pick")) beginEdgeLabelDrag(event, id);
  else beginEdgeRouteDrag(event, id);
});

must<HTMLButtonElement>("#reroute-graph").addEventListener("click", () => { void rerouteConnections(); });

must<HTMLInputElement>("#node-search").addEventListener("input", renderExplorer);
must<HTMLElement>("#search-results").addEventListener("click", event => {
  const target = (event.target as Element).closest<HTMLButtonElement>("[data-search-tab]");
  if (!target) return;
  switchGraphTab(target.dataset.searchTab!);
  if (target.dataset.searchNode) visitResult(target.dataset.searchNode, "node");
  if (target.dataset.searchEdge) visitResult(target.dataset.searchEdge, "edge");
});
must<HTMLElement>(".study-actions").addEventListener("click", event => {
  const button = (event.target as HTMLElement).closest<HTMLElement>("[data-study]");
  if (button) showInsights(button.dataset.study!, nodes, edges, new PlayRules(dependencyModel(), edges), visitResult);
});
must<HTMLElement>("#end-impact").addEventListener("click", () => { skippedId = null; render(); });
for (const root of [inspector, must<HTMLElement>("#impact-report")]) {
  root.addEventListener("click", event => {
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-inspect]");
    if (target?.dataset.inspect) visitResult(target.dataset.inspect, "node");
  });
}
warningsPanel.addEventListener("click", event => {
  const target = (event.target as HTMLElement).closest<HTMLElement>("[data-example]");
  if (!target?.dataset.example) return;
  const [id, ref] = JSON.parse(target.dataset.example) as [string, string];
  const order = new PlayRules(dependencyModel(), edges).counterexample(id, ref);
  const title = (id: string) => escapeHtml(getNode(id)?.title ?? id);
  showPanel("Narrative check", order
    ? `<p>You can reach <strong>${title(id)}</strong> without <strong>${title(ref)}</strong>.</p>
      <ol>${order.map(step => `<li>${title(step)}</li>`).join("")}</ol>`
    : "<p>No playable example found. Check for unreachable puzzles or conflicting consumables.</p>");
});
must<HTMLButtonElement>("#clear-focus").addEventListener("click", clearFocus);
must<HTMLButtonElement>("[data-clear-focus]").addEventListener("click", clearFocus);
must<HTMLInputElement>("#simulate-toggle").addEventListener("change", event => { simulationActive = (event.target as HTMLInputElement).checked; render(); });
must<HTMLElement>("#simulation-panel").addEventListener("click", event => {
  const target = (event.target as Element).closest<HTMLButtonElement>("button");
  if (target?.dataset.solve) toggleCompleted(target.dataset.solve);
  if (target?.id === "reset-simulation") { completedNodeIds.clear(); render(); }
});
pacingBoard.addEventListener("pointerover", event => {
  const target = (event.target as Element).closest<HTMLButtonElement>(".pacing-bar");
  if (target?.dataset.nodeId && !target.dataset.hasSafeCount) {
    target.title += ` Safe facts: ${getAncestors(target.dataset.nodeId).length}.`;
    target.dataset.hasSafeCount = "true";
  }
});
pacingBoard.addEventListener("focusin", event => {
  const target = (event.target as Element).closest<HTMLButtonElement>(".pacing-bar");
  if (target?.dataset.nodeId && !target.dataset.hasSafeCount) {
    target.title += ` Safe facts: ${getAncestors(target.dataset.nodeId).length}.`;
    target.dataset.hasSafeCount = "true";
  }
});

must<HTMLButtonElement>("#recover-draft").addEventListener("click", openRecoveryDraft);

window.addEventListener("beforeunload", (event) => {
  if (!hasUnsavedChanges() || nativeCloseApproved) return;
  persistRecovery();
  if (!isTauriRuntime()) { event.preventDefault(); event.returnValue = ""; }
});
async function handleNativeCloseRequest(event: { preventDefault: () => void }) {
  // Tauri awaits this handler and destroys the window unless it is cancelled.
  // Requesting close again here re-enters this same event path.
  if (closeDecisionPending) { event.preventDefault(); return; }
  if (!hasUnsavedChanges()) { nativeCloseApproved = true; return; }
  closeDecisionPending = true;
  try {
    if (!(await confirmLeaveGraph())) {
      nativeCloseApproved = false;
      event.preventDefault();
      return;
    }
    nativeCloseApproved = true;
    clearRecovery();
  } catch (error) {
    nativeCloseApproved = false;
    event.preventDefault();
    window.alert(error instanceof Error ? error.message : "Unable to close the graph safely.");
  } finally { closeDecisionPending = false; }
}

if (isTauriRuntime()) {
  void getCurrentWindow().onCloseRequested(handleNativeCloseRequest);
}

render();
installDebugApi();

export {
  reorderGraphTab, createProjectDocument, switchGraphTab, addGraphTab, normalizeProjectDocument,
  renderGraphToSvgBlob, openGraphDocument, analyzeGraph, criticalPathForAnalysis, createGraphDocument,
  saveGraph, addCrossTabReference, renderGraphToCanvas, handleNativeCloseRequest, ensureAutomaticRouting,
};
