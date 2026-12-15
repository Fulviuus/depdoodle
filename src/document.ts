import { save as showSaveDialog } from "@tauri-apps/plugin-dialog";
import { readTextFile, writeTextFile } from "@tauri-apps/plugin-fs";
import type {
  LoadedGraph,
  NodeKind,
  PuzzleNode,
  DependencyEdge,
  PuzzleGroup,
  GraphDocumentV1,
  CrossTabReference,
  GraphTab,
  GraphDocumentV2,
  RecentGraph,
  Point,
} from "./types";
import {
  MIN_NODE_WIDTH,
  MIN_NODE_HEIGHT,
  MAX_NODE_WIDTH,
  MAX_NODE_HEIGHT,
  EMPTY_GRAPH_WORLD,
  defaultNodeColor,
  defaultGroupColor,
  sanitizeColor,
  clamp,
  maxOf,
} from "./common";
const RECENT_GRAPHS_STORAGE_KEY = "depdoodle.recentGraphs";

export const RECOVERY_STORAGE_KEY = "depdoodle.recovery";

export function cloneTab(tab: GraphTab): GraphTab {
  return JSON.parse(JSON.stringify(tab)) as GraphTab;
}

export function documentDataKey(document: GraphDocumentV2) {
  return JSON.stringify({ ...document, tabs: document.tabs.map(({ world: _world, ...tab }) => tab) });
}

export function readRecovery(): {
  document: GraphDocumentV2;
  sourceName: string;
  filePath?: string;
  savedKey: string;
} | null {
  try {
    const raw = JSON.parse(localStorage.getItem(RECOVERY_STORAGE_KEY) ?? "null");
    if (!isRecord(raw)) return null;
    return {
      document: normalizeProjectDocument(raw.document),
      sourceName: stringValue(raw.sourceName, "Recovered draft"),
      filePath: optionalString(raw.filePath),
      savedKey: stringValue(raw.savedKey, ""),
    };
  } catch {
    return null;
  }
}

export function filePathDisplayName(path: string) {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : path;
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function graphFilename(title: string, sourceName: string, extension: string) {
  return `${graphFilenameBase(title, sourceName)}.${extension}`;
}

export function graphFilenameBase(title: string, sourceName: string) {
  const candidate = sourceName && sourceName !== "Unsaved graph" ? sourceName : title;
  const withoutExtension = candidate
    .replace(/\.depdoodle\.json$/i, "")
    .replace(/\.depdoodle$/i, "")
    .replace(/\.json$/i, "");
  const sanitized = withoutExtension
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^\.+|\.+$/g, "")
    .trim();

  return sanitized || "untitled-graph";
}

function normalizeReferencePosition(value: unknown): Point | undefined {
  if (
    !isRecord(value) ||
    typeof value.x !== "number" ||
    typeof value.y !== "number" ||
    !Number.isFinite(value.x) ||
    !Number.isFinite(value.y)
  )
    return undefined;
  return { x: Math.max(0, value.x), y: Math.max(0, value.y) };
}

export function normalizeProjectDocument(value: unknown): GraphDocumentV2 {
  const record = asRecord(value, "Graph file must be an object.");
  if (record.format === "depdoodle.graph" && record.version === 1) {
    const graph = normalizeGraphDocument(record);
    return {
      format: "depdoodle.graph",
      version: 2,
      title: graph.title,
      description: graph.description,
      tabs: [
        {
          id: "tab-1",
          name: graph.title,
          description: "",
          world: {
            width: graph.world?.width ?? EMPTY_GRAPH_WORLD.width,
            height: graph.world?.height ?? EMPTY_GRAPH_WORLD.height,
          },
          nodes: graph.nodes,
          edges: graph.edges,
          groups: graph.groups ?? [],
          references: [],
        },
      ],
    };
  }
  if (record.format !== "depdoodle.graph" || record.version !== 2) {
    throw new Error("Unsupported graph format. Expected depdoodle.graph version 1 or 2.");
  }
  if (!Array.isArray(record.tabs) || !record.tabs.length)
    throw new Error("A project must contain at least one graph tab.");
  const ids = new Set<string>();
  const tabs = record.tabs.map(value => {
    const raw = asRecord(value, "Graph tab must be an object.");
    const id = stringValue(raw.id, "");
    if (!id || ids.has(id)) throw new Error("Graph tabs must have unique, nonempty IDs.");
    ids.add(id);
    const name = stringValue(raw.name, "Untitled tab").trim() || "Untitled tab";
    const graph = normalizeGraphDocument({ ...raw, format: "depdoodle.graph", version: 1, title: name }, false);
    for (const elements of [graph.nodes, graph.edges, graph.groups ?? []]) {
      if (new Set(elements.map(element => element.id)).size !== elements.length) {
        throw new Error(`Duplicate element IDs in tab “${name}”.`);
      }
    }
    if (raw.references !== undefined && !Array.isArray(raw.references))
      throw new Error("Tab references must be an array.");
    const referenceIds = new Set<string>();
    const references = (Array.isArray(raw.references) ? raw.references : []).map(value => {
      const raw = asRecord(value, "Cross-tab reference must be an object.");
      const reference: CrossTabReference = {
        id: stringValue(raw.id, ""),
        from: stringValue(raw.from, ""),
        toTabId: stringValue(raw.toTabId, ""),
        toNodeId: stringValue(raw.toNodeId, ""),
        label: stringValue(raw.label, ""),
        sourcePosition: normalizeReferencePosition(raw.sourcePosition),
        targetPosition: normalizeReferencePosition(raw.targetPosition),
      };
      if (
        !reference.id ||
        referenceIds.has(reference.id) ||
        !reference.from ||
        !reference.toTabId ||
        !reference.toNodeId
      ) {
        throw new Error("Cross-tab references need unique IDs and both endpoints.");
      }
      referenceIds.add(reference.id);
      return reference;
    });
    return {
      id,
      name,
      description: stringValue(raw.description, ""),
      world: {
        width: graph.world?.width ?? EMPTY_GRAPH_WORLD.width,
        height: graph.world?.height ?? EMPTY_GRAPH_WORLD.height,
      },
      nodes: graph.nodes,
      edges: graph.edges,
      groups: graph.groups ?? [],
      references,
    };
  });
  const byId = new Map(tabs.map(tab => [tab.id, tab]));
  for (const tab of tabs)
    for (const reference of tab.references) {
      if (
        reference.toTabId === tab.id ||
        !tab.nodes.some(node => node.id === reference.from) ||
        !byId.get(reference.toTabId)?.nodes.some(node => node.id === reference.toNodeId)
      ) {
        throw new Error(`Invalid cross-tab reference in “${tab.name}”. Both elements must exist in different tabs.`);
      }
    }
  return {
    format: "depdoodle.graph",
    version: 2,
    title: stringValue(record.title, "Untitled Project"),
    description: optionalString(record.description),
    tabs,
  };
}

function normalizeGraphDocument(value: unknown, legacy = true): GraphDocumentV1 {
  const record = asRecord(value, "Graph file must be an object.");

  if (record.format !== "depdoodle.graph" || record.version !== 1) {
    throw new Error("Unsupported graph format. Expected depdoodle.graph version 1.");
  }

  if (!Array.isArray(record.nodes) || !Array.isArray(record.edges)) {
    throw new Error("Graph file must include nodes and edges arrays.");
  }

  const normalizedNodes = record.nodes.map(node => normalizeGraphNode(node));
  const legacyActByNodeId = legacyActMap(record.nodes, normalizedNodes);
  const nodeIds = new Set(normalizedNodes.map(node => node.id));
  const normalizedEdges = record.edges
    .map(edge => normalizeGraphEdge(edge))
    .filter(edge => nodeIds.has(edge.from) && nodeIds.has(edge.to));
  const explicitGroups = Array.isArray(record.groups)
    ? record.groups.map(group => normalizeGraphGroup(group, nodeIds)).filter(group => group.nodeIds.length > 0)
    : [];
  const normalizedGroups = legacy
    ? groupsWithLegacyActs(explicitGroups, normalizedNodes, legacyActByNodeId, normalizedEdges)
    : explicitGroups;
  const worldRecord = isRecord(record.world) ? record.world : {};

  return {
    format: "depdoodle.graph",
    version: 1,
    title: stringValue(record.title, "Untitled Graph"),
    description: optionalString(record.description),
    world: {
      width: optionalPositiveNumber(worldRecord.width),
      height: optionalPositiveNumber(worldRecord.height),
    },
    nodes: normalizedNodes,
    edges: normalizedEdges,
    groups: normalizedGroups,
  };
}

function normalizeGraphNode(value: unknown): PuzzleNode {
  const record = asRecord(value, "Graph node must be an object.");
  const id = stringValue(record.id, "");

  if (!id) {
    throw new Error("Graph node is missing an id.");
  }

  const kind = isNodeKind(record.kind) ? record.kind : "puzzle";
  const difficulty = optionalDifficulty(record.difficulty);

  return {
    id,
    title: stringValue(record.title, "Untitled puzzle"),
    note: stringValue(record.note, ""),
    kind,
    color: sanitizeColor(stringValue(record.color, defaultNodeColor(kind))),
    difficulty,
    prerequisiteMode: record.prerequisiteMode === "any" ? "any" : "all",
    narrativeReferences: Array.isArray(record.narrativeReferences)
      ? [...new Set(record.narrativeReferences.filter((id): id is string => typeof id === "string" && id.length > 0))]
      : [],
    x: finiteNumber(record.x, 80),
    y: finiteNumber(record.y, 80),
    width: clamp(finiteNumber(record.width, 220), MIN_NODE_WIDTH, MAX_NODE_WIDTH),
    height: clamp(finiteNumber(record.height, 104), MIN_NODE_HEIGHT, MAX_NODE_HEIGHT),
  };
}

function normalizeGraphEdge(value: unknown): DependencyEdge {
  const record = asRecord(value, "Graph edge must be an object.");
  const id = stringValue(record.id, "");
  const from = stringValue(record.from, "");
  const to = stringValue(record.to, "");

  if (!id || !from || !to) {
    throw new Error("Graph edge is missing an id, from, or to value.");
  }

  const edge: DependencyEdge = {
    id,
    from,
    to,
    label: stringValue(record.label, ""),
    ...(record.consumesToken === true ? { consumesToken: true } : {}),
    tokenType: isTokenType(record.tokenType) ? record.tokenType : "item",
  };

  const manualRoute = optionalPointArray(record.manualRoute);
  const manualLabelPosition = optionalUnitNumber(record.manualLabelPosition);

  if (manualRoute) {
    edge.manualRoute = manualRoute;
  }

  if (!manualRoute && isRecord(record.automaticRoute)) {
    const points = optionalPointArray(record.automaticRoute.points);
    if (points)
      edge.automaticRoute = { points, labelPosition: optionalUnitNumber(record.automaticRoute.labelPosition) ?? 0.5 };
  }

  if (typeof manualLabelPosition === "number") {
    edge.manualLabelPosition = manualLabelPosition;
  }

  return edge;
}

function normalizeGraphGroup(value: unknown, knownNodeIds: Set<string>): PuzzleGroup {
  const record = asRecord(value, "Graph group must be an object.");
  const id = stringValue(record.id, "");

  if (!id) {
    throw new Error("Graph group is missing an id.");
  }

  const rawNodeIds = Array.isArray(record.nodeIds) ? record.nodeIds : [];
  const nodeIds = [
    ...new Set(rawNodeIds.map(nodeId => stringValue(nodeId, "")).filter(nodeId => knownNodeIds.has(nodeId))),
  ];

  return {
    id,
    name: stringValue(record.name, "Untitled group"),
    color: sanitizeColor(stringValue(record.color, defaultGroupColor(1))),
    nodeIds,
    hidden: record.hidden === true,
  };
}

function legacyActMap(rawNodes: unknown[], normalizedNodes: PuzzleNode[]) {
  const actByNodeId = new Map<string, string>();

  rawNodes.forEach((rawNode, index) => {
    if (!isRecord(rawNode)) {
      return;
    }

    const act = optionalString(rawNode.act)?.trim();
    const node = normalizedNodes[index];

    if (act && node) {
      actByNodeId.set(node.id, act);
    }
  });

  return actByNodeId;
}

function groupsWithLegacyActs(
  explicitGroups: PuzzleGroup[],
  graphNodes: PuzzleNode[],
  legacyActByNodeId: Map<string, string>,
  graphEdges: DependencyEdge[],
) {
  const visibleGroups = splitBeginningEndingGroups(explicitGroups, graphNodes, graphEdges);

  if (legacyActByNodeId.size === 0) {
    return visibleGroups;
  }

  const groupsByName = new Map(visibleGroups.map(group => [group.name.trim().toLowerCase(), group]));
  const assignedNodeIds = new Set(visibleGroups.flatMap(group => group.nodeIds));
  const nextGroups = visibleGroups.map(cloneGroup);
  const nextGroupsByName = new Map(nextGroups.map(group => [group.name.trim().toLowerCase(), group]));
  const usedGroupIds = new Set(nextGroups.map(group => group.id));

  graphNodes.forEach(node => {
    const rawAct = legacyActByNodeId.get(node.id);
    const act = rawAct ? visibleGroupNameForLegacyAct(rawAct, node, graphEdges) : undefined;

    if (!act) {
      return;
    }

    const key = act.toLowerCase();
    const matchingExplicitGroup = groupsByName.get(key);

    if (!matchingExplicitGroup && assignedNodeIds.has(node.id)) {
      return;
    }

    let group = nextGroupsByName.get(key);

    if (!group) {
      group = {
        id: uniqueGroupId(`g-${slugify(act) || "legacy-act"}`, usedGroupIds),
        name: act,
        color: legacyActGroupColor(act, graphNodes, legacyActByNodeId, graphEdges),
        nodeIds: [],
        hidden: false,
      };
      nextGroups.push(group);
      nextGroupsByName.set(key, group);
      usedGroupIds.add(group.id);
    }

    if (!group.nodeIds.includes(node.id)) {
      group.nodeIds.push(node.id);
    }
  });

  return nextGroups.filter(group => group.nodeIds.length > 0);
}

function splitBeginningEndingGroups(
  graphGroups: PuzzleGroup[],
  graphNodes: PuzzleNode[],
  graphEdges: DependencyEdge[],
) {
  const splitGroups: PuzzleGroup[] = [];
  const usedGroupIds = new Set(graphGroups.map(group => group.id));

  graphGroups.forEach(group => {
    if (!isBeginningEndingName(group.name)) {
      splitGroups.push(cloneGroup(group));
      return;
    }

    const beginningNodeIds: string[] = [];
    const endingNodeIds: string[] = [];

    group.nodeIds.forEach(nodeId => {
      const node = graphNodes.find(candidate => candidate.id === nodeId);

      if (!node) {
        return;
      }

      if (beginningEndingGroupNameForNode(node, graphEdges) === "Beginning") {
        beginningNodeIds.push(nodeId);
      } else {
        endingNodeIds.push(nodeId);
      }
    });

    if (beginningNodeIds.length > 0) {
      splitGroups.push({
        ...group,
        id: uniqueGroupId("g-beginning", usedGroupIds),
        name: "Beginning",
        color: "#d72a15",
        nodeIds: beginningNodeIds,
      });
      usedGroupIds.add(splitGroups[splitGroups.length - 1].id);
    }

    if (endingNodeIds.length > 0) {
      splitGroups.push({
        ...group,
        id: uniqueGroupId("g-ending", usedGroupIds),
        name: "Ending",
        color: "#7f6699",
        nodeIds: endingNodeIds,
      });
      usedGroupIds.add(splitGroups[splitGroups.length - 1].id);
    }
  });

  return splitGroups;
}

function visibleGroupNameForLegacyAct(act: string, node: PuzzleNode, graphEdges: DependencyEdge[]) {
  return isBeginningEndingName(act) ? beginningEndingGroupNameForNode(node, graphEdges) : act;
}

function isBeginningEndingName(name: string) {
  return name.trim().toLowerCase() === "beginning / ending";
}

function beginningEndingGroupNameForNode(node: PuzzleNode, graphEdges: DependencyEdge[]) {
  const normalizedTitle = node.title.trim().toLowerCase();
  const incoming = graphEdges.filter(edge => edge.to === node.id).length;

  return incoming === 0 || /\b(begin|start|opening|intro)\b/.test(normalizedTitle) ? "Beginning" : "Ending";
}

function legacyActGroupColor(
  act: string,
  graphNodes: PuzzleNode[],
  legacyActByNodeId: Map<string, string>,
  graphEdges: DependencyEdge[],
) {
  const fallbackColors: Record<string, string> = {
    beginning: "#d72a15",
    "beginning / ending": "#d72a15",
    bernard: "#6395dc",
    ending: "#7f6699",
    hoagie: "#f19c49",
    laverne: "#008d00",
  };
  const semanticColor = fallbackColors[act.toLowerCase()];

  if (semanticColor) {
    return semanticColor;
  }

  const firstNodeColor = graphNodes.find(node => {
    const rawAct = legacyActByNodeId.get(node.id);

    return rawAct ? visibleGroupNameForLegacyAct(rawAct, node, graphEdges) === act : false;
  })?.color;

  if (firstNodeColor) {
    return firstNodeColor;
  }

  return defaultGroupColor(1);
}

function uniqueGroupId(baseId: string, usedGroupIds: Set<string>) {
  let candidate = baseId;
  let suffix = 2;

  while (usedGroupIds.has(candidate)) {
    candidate = `${baseId}-${suffix}`;
    suffix += 1;
  }

  return candidate;
}

function slugify(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export function loadRecentGraphs(): RecentGraph[] {
  try {
    const raw = localStorage.getItem(RECENT_GRAPHS_STORAGE_KEY);

    if (!raw) {
      return [];
    }

    const parsed = JSON.parse(raw);

    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed
      .map(value => {
        if (!isRecord(value)) {
          return null;
        }

        try {
          const document = normalizeProjectDocument(value.document);
          const title = stringValue(value.title, document.title);
          const sourceName = stringValue(value.sourceName, "Recent graph");
          const filePath = optionalString(value.filePath);

          if (sourceName === "Bundled sample") {
            return null;
          }

          const recent: RecentGraph = {
            id: stringValue(value.id, recentGraphId(title, sourceName, filePath)),
            title,
            sourceName,
            openedAt: stringValue(value.openedAt, ""),
            document,
          };

          if (filePath) {
            recent.filePath = filePath;
          }

          return recent;
        } catch {
          return null;
        }
      })
      .filter((recent): recent is RecentGraph => recent !== null);
  } catch {
    return [];
  }
}

export function saveRecentGraphs(recentGraphs: RecentGraph[]) {
  // Each entry embeds a full graph document, so a few large graphs can blow the
  // ~5MB localStorage quota. Rather than dropping the whole list on a quota
  // error, retry with progressively fewer (most-recent-first) entries so the
  // newest graphs still persist.
  for (let limit = recentGraphs.length; limit >= 0; limit -= 1) {
    try {
      localStorage.setItem(RECENT_GRAPHS_STORAGE_KEY, JSON.stringify(recentGraphs.slice(0, limit)));
      return;
    } catch {
      // Try again with one fewer entry; if even an empty list fails, storage is
      // unavailable and recents are simply not persisted this session.
    }
  }
}

export function cloneGraphDocument(document: GraphDocumentV2): GraphDocumentV2 {
  return JSON.parse(JSON.stringify(document)) as GraphDocumentV2;
}

export function cloneEdge(edge: DependencyEdge): DependencyEdge {
  return {
    ...edge,
    manualRoute: edge.manualRoute?.map(point => ({ ...point })),
    automaticRoute: edge.automaticRoute
      ? { ...edge.automaticRoute, points: edge.automaticRoute.points.map(point => ({ ...point })) }
      : undefined,
  };
}

export function cloneGroup(group: PuzzleGroup): PuzzleGroup {
  return {
    ...group,
    nodeIds: [...group.nodeIds],
  };
}

// When a file path is known it is the stable identity for a recent entry, so
// editing the chart title (or re-saving) updates the existing entry instead of
// spawning a duplicate. Only fall back to source-name + title when there is no
// path (e.g. browser downloads).
export function recentGraphId(title: string, sourceName: string, filePath?: string) {
  return (filePath && filePath.trim() ? filePath : `${sourceName}::${title}`).toLowerCase();
}

export function measureGraphBounds(graphNodes: PuzzleNode[], graphEdges: DependencyEdge[] = []) {
  const xs = graphNodes.map(node => node.x + node.width + 220);
  const ys = graphNodes.map(node => node.y + node.height + 220);
  graphEdges.forEach(edge =>
    (edge.manualRoute ?? edge.automaticRoute?.points)?.forEach(point => {
      xs.push(point.x + 220);
      ys.push(point.y + 220);
    }),
  );
  return {
    width: Math.ceil(maxOf(xs, EMPTY_GRAPH_WORLD.width)),
    height: Math.ceil(maxOf(ys, EMPTY_GRAPH_WORLD.height)),
  };
}

export function nextSerial(ids: string[], prefix: string) {
  const max = ids.reduce((highest, id) => {
    if (!id.startsWith(prefix)) {
      return highest;
    }

    const parsed = Number(id.slice(prefix.length));
    return Number.isFinite(parsed) ? Math.max(highest, parsed) : highest;
  }, 0);

  return max + 1;
}

function asRecord(value: unknown, message = "Expected an object."): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error(message);
  }

  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown, fallback: string) {
  return typeof value === "string" ? value : fallback;
}

function optionalString(value: unknown) {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function finiteNumber(value: unknown, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function optionalPositiveNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function optionalUnitNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? clamp(value, 0, 1) : undefined;
}

function optionalPointArray(value: unknown) {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const points = value
    .map(point => {
      if (!isRecord(point)) {
        return null;
      }

      const x = typeof point.x === "number" && Number.isFinite(point.x) ? point.x : null;
      const y = typeof point.y === "number" && Number.isFinite(point.y) ? point.y : null;

      return x === null || y === null ? null : { x, y };
    })
    .filter((point): point is Point => point !== null);

  return points.length >= 2 ? points : undefined;
}

function optionalDifficulty(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? clamp(Math.round(value), 1, 5) : undefined;
}

function isNodeKind(value: unknown): value is NodeKind {
  return value === "puzzle" || value === "gate" || value === "reward";
}

function isTokenType(value: unknown): value is DependencyEdge["tokenType"] {
  return value === "item" || value === "access" || value === "fact" || value === "state" || value === "permission";
}

export async function readProjectFile(path: string) {
  return normalizeProjectDocument(JSON.parse(await readTextFile(path)));
}

export async function writeProjectFile(
  project: GraphDocumentV2,
  source: LoadedGraph,
  saveAs: boolean,
  native: boolean,
): Promise<{ sourceName: string; filePath?: string } | null> {
  const filename = graphFilename(project.title, saveAs ? "" : source.sourceName, "depdoodle");
  const contents = JSON.stringify(project, null, 2) + "\n";
  if (!native) {
    downloadBlob(new Blob([contents], { type: "application/json" }), filename);
    return { sourceName: filename };
  }
  if (!saveAs && source.filePath) {
    try {
      await writeTextFile(source.filePath, contents);
      return { filePath: source.filePath, sourceName: filePathDisplayName(source.filePath) };
    } catch {
      // Re-selecting a destination can restore expired Tauri file permissions.
    }
  }
  const filePath = await showSaveDialog({
    title: saveAs ? "Save Project As" : "Save DepDoodle Project",
    defaultPath: saveAs ? filename : (source.filePath ?? filename),
    filters: [{ name: "DepDoodle", extensions: ["depdoodle"] }],
    canCreateDirectories: true,
  });
  if (!filePath) return null;
  await writeTextFile(filePath, contents);
  return { filePath, sourceName: filePathDisplayName(filePath) };
}
