import type {
  ThemeMode,
  ExportFormat,
  PuzzleNode,
  DependencyEdge,
  PuzzleGroup,
  ExportBounds,
  RasterExport,
  Point,
  Rect,
  GraphAnalysis,
  RoutedEdgeLayout,
  CrossTabPortal,
} from "./types";
import {
  EMPTY_GRAPH_WORLD,
  nodeColor,
  groupColor,
  labelForKind,
  compareNodesByPosition,
  clamp,
  maxOf,
  minOf,
  round,
  escapeHtml,
  escapeAttribute,
} from "./common";
import { pathPointsFromSvgPath, measureEdgeLabel } from "./routing";
const EXPORT_PADDING = 56;
const EXPORT_RASTER_SCALE = 2;
const MAX_EXPORT_PIXELS = 96_000_000;
const EXPORT_FONT_FAMILY =
  'Roboto, Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

export function extensionForExportFormat(format: ExportFormat) {
  return format;
}

export function acceptedExtensionsForExportFormat(format: ExportFormat) {
  return format === "jpg" ? ["jpg", "jpeg"] : [extensionForExportFormat(format)];
}

export function filterForExportFormat(format: ExportFormat) {
  if (format === "png") {
    return { name: "PNG Image", extensions: ["png"] };
  }

  if (format === "jpg") {
    return { name: "JPEG Image", extensions: ["jpg", "jpeg"] };
  }

  if (format === "svg") {
    return { name: "SVG Vector Image", extensions: ["svg"] };
  }

  return { name: "PDF Document", extensions: ["pdf"] };
}

export function ensureFileExtension(path: string, extension: string, acceptedExtensions = [extension]) {
  const normalized = path.toLowerCase();

  if (acceptedExtensions.some(candidate => normalized.endsWith(`.${candidate.toLowerCase()}`))) {
    return path;
  }

  return `${path}.${extension}`;
}

export function isExportFormat(value: unknown): value is ExportFormat {
  return value === "png" || value === "jpg" || value === "pdf" || value === "svg";
}

interface ExportContext {
  groups: PuzzleGroup[];
  themeMode: ThemeMode;
  visibleNodes(): PuzzleNode[];
  visibleEdges(): DependencyEdge[];
  groupBounds(group: PuzzleGroup): Rect | null;
  crossTabPortals(): CrossTabPortal[];
  referenceRoute(portal: CrossTabPortal): { path: string; arrow: Point[]; points: Point[] };
  analyzeGraph(): GraphAnalysis;
  incomingEdges(id: string): readonly DependencyEdge[];
  outgoingEdges(id: string): readonly DependencyEdge[];
  routeForEdge(edge: DependencyEdge): RoutedEdgeLayout | null;
  refreshAutomaticRoutesIfNeeded(): void;
}

export function createExporter(context: ExportContext) {
  const {
    groups,
    themeMode,
    visibleNodes,
    visibleEdges,
    groupBounds,
    crossTabPortals,
    referenceRoute,
    analyzeGraph,
    incomingEdges,
    outgoingEdges,
    routeForEdge,
    refreshAutomaticRoutesIfNeeded,
  } = context;
  let edgeLabelMeasureContext: CanvasRenderingContext2D | null = null;
  function renderGraphToCanvas(): RasterExport {
    refreshAutomaticRoutesIfNeeded();

    const bounds = measureExportBounds();
    const scale = exportScale(bounds.width, bounds.height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.ceil(bounds.width * scale));
    canvas.height = Math.max(1, Math.ceil(bounds.height * scale));

    const context = canvas.getContext("2d");

    if (!context) {
      throw new Error("Unable to create export canvas.");
    }

    context.scale(scale, scale);
    context.translate(-bounds.left, -bounds.top);
    drawExportBackground(context, bounds);
    drawExportGroups(context);
    drawExportEdges(context);
    drawExportNodes(context);
    drawExportReferences(context);

    return { canvas, bounds };
  }

  function measureExportBounds(): ExportBounds {
    const xs: number[] = [];
    const ys: number[] = [];

    visibleNodes().forEach(node => {
      xs.push(node.x, node.x + node.width);
      ys.push(node.y, node.y + node.height);
    });

    groups.forEach(group => {
      const bounds = groupBounds(group);

      if (!bounds) {
        return;
      }

      xs.push(bounds.left, bounds.right);
      ys.push(bounds.top, bounds.bottom);
    });

    visibleEdges().forEach(edge => {
      const route = exportRouteForEdge(edge);

      if (!route) {
        return;
      }

      pathPointsFromSvgPath(route.path).forEach(point => {
        xs.push(point.x);
        ys.push(point.y);
      });

      route.arrowPoints.forEach(point => {
        xs.push(point.x);
        ys.push(point.y);
      });

      if (edge.label.trim()) {
        const metrics = measureEdgeLabel(edge.label);
        xs.push(route.labelX - metrics.width / 2, route.labelX + metrics.width / 2);
        ys.push(route.labelY - metrics.height / 2, route.labelY + metrics.height / 2);
      }
    });

    crossTabPortals().forEach(portal => {
      xs.push(portal.node.x, portal.node.x + portal.node.width);
      ys.push(portal.node.y, portal.node.y + portal.node.height);
      referenceRoute(portal).points.forEach(point => {
        xs.push(point.x);
        ys.push(point.y);
      });
    });

    if (xs.length === 0 || ys.length === 0) {
      return {
        left: 0,
        top: 0,
        right: EMPTY_GRAPH_WORLD.width,
        bottom: EMPTY_GRAPH_WORLD.height,
        width: EMPTY_GRAPH_WORLD.width,
        height: EMPTY_GRAPH_WORLD.height,
      };
    }

    const left = Math.max(0, Math.floor(minOf(xs, 0) - EXPORT_PADDING));
    const top = Math.max(0, Math.floor(minOf(ys, 0) - EXPORT_PADDING));
    const right = Math.ceil(maxOf(xs, 0) + EXPORT_PADDING);
    const bottom = Math.ceil(maxOf(ys, 0) + EXPORT_PADDING);

    return {
      left,
      top,
      right,
      bottom,
      width: Math.max(1, right - left),
      height: Math.max(1, bottom - top),
    };
  }

  function exportScale(width: number, height: number) {
    const pixels = width * height;
    const maxScale = Math.sqrt(MAX_EXPORT_PIXELS / pixels);

    return Math.min(EXPORT_RASTER_SCALE, maxScale);
  }

  function drawExportBackground(context: CanvasRenderingContext2D, bounds: ExportBounds) {
    const styles = exportStyles();
    context.fillStyle = styles.surface;
    context.fillRect(bounds.left, bounds.top, bounds.width, bounds.height);
    context.strokeStyle = styles.grid;
    context.lineWidth = 1;

    const startX = Math.floor(bounds.left / 24) * 24;
    const startY = Math.floor(bounds.top / 24) * 24;

    for (let x = startX; x <= bounds.right; x += 24) {
      context.beginPath();
      context.moveTo(x, bounds.top);
      context.lineTo(x, bounds.bottom);
      context.stroke();
    }

    for (let y = startY; y <= bounds.bottom; y += 24) {
      context.beginPath();
      context.moveTo(bounds.left, y);
      context.lineTo(bounds.right, y);
      context.stroke();
    }
  }

  function drawExportGroups(context: CanvasRenderingContext2D) {
    const styles = exportStyles();

    groups.forEach(group => {
      const bounds = groupBounds(group);

      if (!bounds) {
        return;
      }

      const groupColorValue = groupColor(group);
      context.save();
      context.fillStyle = mixCssColors(groupColorValue, styles.groupSurfaceTint, styles.surface);
      context.strokeStyle = mixCssColors(groupColorValue, styles.groupStrokeTint, styles.outlineVariant);
      context.lineWidth = 1.5;
      context.setLineDash([8, 6]);
      roundedRect(context, bounds.left, bounds.top, bounds.right - bounds.left, bounds.bottom - bounds.top, 10);
      context.fill();
      context.stroke();
      context.setLineDash([]);
      context.fillStyle = styles.textVariant;
      context.font = exportFont(13, 700);
      context.textBaseline = "middle";
      context.textAlign = "left";
      context.fillText(
        group.name.trim() || "Untitled group",
        bounds.left + 16,
        bounds.top + 22,
        bounds.right - bounds.left - 32,
      );
      context.restore();
    });
  }

  function drawExportEdges(context: CanvasRenderingContext2D) {
    const styles = exportStyles();

    visibleEdges().forEach(edge => {
      const route = exportRouteForEdge(edge);

      if (!route) {
        return;
      }

      context.save();
      context.strokeStyle = styles.edge;
      context.lineWidth = 2.2;
      context.lineCap = "butt";
      context.lineJoin = "miter";
      context.stroke(new Path2D(route.path));
      context.restore();

      if (route.arrowPoints.length > 0) {
        context.save();
        context.fillStyle = styles.edge;
        context.beginPath();
        route.arrowPoints.forEach((point, index) => {
          if (index === 0) {
            context.moveTo(point.x, point.y);
            return;
          }

          context.lineTo(point.x, point.y);
        });
        context.closePath();
        context.fill();
        context.restore();
      }
    });

    visibleEdges().forEach(edge => {
      const route = exportRouteForEdge(edge);

      if (!route) {
        return;
      }

      const label = edge.label.trim();

      if (!label) {
        return;
      }

      const metrics = measureEdgeLabel(label);
      const x = route.labelX - metrics.width / 2;
      const y = route.labelY - metrics.height / 2;
      context.save();
      context.fillStyle = styles.edgeLabelSurface;
      context.strokeStyle = styles.outlineVariant;
      context.lineWidth = 1;
      roundedRect(context, x, y, metrics.width, metrics.height, 6);
      context.fill();
      context.stroke();
      context.fillStyle = styles.textVariant;
      context.font = exportFont(12, 500);
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(label, route.labelX, route.labelY + 1, metrics.width - 16);
      context.restore();
    });
  }

  function drawExportNodes(context: CanvasRenderingContext2D) {
    const styles = exportStyles();
    const analysis = analyzeGraph();
    const roots = new Set(analysis.roots.map(node => node.id));
    const leaves = new Set(analysis.leaves.map(node => node.id));

    visibleNodes()
      .sort(compareNodesByPosition)
      .forEach(node => {
        const nodeColorValue = nodeColor(node);
        const nodeSurface = mixCssColors(nodeColorValue, styles.nodeSurfaceTint, styles.surfaceLowest);
        const borderColor = mixCssColors(nodeColorValue, 0.24, styles.outlineVariant);
        const role = roots.has(node.id) ? "Root" : leaves.has(node.id) ? "Leaf" : "Linked";
        const incoming = incomingEdges(node.id).length;
        const outgoing = outgoingEdges(node.id).length;

        context.save();
        context.shadowColor = styles.shadow;
        context.shadowBlur = 10;
        context.shadowOffsetY = 2;
        context.fillStyle = nodeSurface;
        roundedRect(context, node.x, node.y, node.width, node.height, 8);
        context.fill();
        context.shadowColor = "transparent";
        context.strokeStyle = borderColor;
        context.lineWidth = 1;
        context.stroke();

        context.beginPath();
        roundedRect(context, node.x, node.y, node.width, node.height, 8);
        context.clip();

        drawExportNodeTopline(context, node, role, nodeColorValue, styles);
        drawExportNodeBody(context, node, styles);
        drawExportNodeFooter(context, node, incoming, outgoing, styles);
        context.restore();
      });
  }

  function drawExportNodeTopline(
    context: CanvasRenderingContext2D,
    node: PuzzleNode,
    role: string,
    nodeColorValue: string,
    styles: ReturnType<typeof exportStyles>,
  ) {
    const x = node.x + 12;
    const y = node.y + 13;

    context.save();
    context.fillStyle = nodeColorValue;
    context.strokeStyle = styles.swatchBorder;
    context.lineWidth = 2;
    context.beginPath();
    context.arc(x + 9, y + 9, 8, 0, Math.PI * 2);
    context.fill();
    context.stroke();

    context.fillStyle = styles.textVariant;
    context.font = exportFont(11, 500);
    context.textAlign = "left";
    context.textBaseline = "middle";
    context.fillText(labelForKind(node.kind), x + 27, y + 9, Math.max(0, node.width - 96));
    context.textAlign = "right";
    context.fillText(role, node.x + node.width - 12, y + 9, 56);
    context.restore();
  }

  function drawExportNodeBody(
    context: CanvasRenderingContext2D,
    node: PuzzleNode,
    styles: ReturnType<typeof exportStyles>,
  ) {
    const contentX = node.x + 12;
    const contentWidth = node.width - 24;
    context.save();
    context.fillStyle = styles.text;
    context.font = exportFont(14, 700);
    context.textAlign = "left";
    context.textBaseline = "top";
    const titleLines = drawWrappedText(context, node.title, contentX, node.y + 40, contentWidth, 17, 2);

    context.fillStyle = styles.textVariant;
    context.font = exportFont(11, 400);
    const noteY = node.y + 42 + titleLines * 17;
    const footerTop = node.y + node.height - 35;
    const availableNoteLines = Math.max(0, Math.floor((footerTop - noteY - 4) / 14));

    if (availableNoteLines > 0) {
      drawWrappedText(context, node.note, contentX, noteY, contentWidth, 14, availableNoteLines);
    }
    context.restore();
  }

  function drawExportNodeFooter(
    context: CanvasRenderingContext2D,
    node: PuzzleNode,
    incoming: number,
    outgoing: number,
    styles: ReturnType<typeof exportStyles>,
  ) {
    const y = node.y + node.height - 28;

    context.save();
    context.strokeStyle = styles.outlineVariant;
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(node.x + 12, node.y + node.height - 35);
    context.lineTo(node.x + node.width - 12, node.y + node.height - 35);
    context.stroke();

    context.fillStyle = styles.textVariant;
    context.font = exportFont(11, 500);
    context.textBaseline = "middle";
    context.textAlign = "left";
    context.fillText(`${incoming} in`, node.x + 12, y);
    context.textAlign = "center";
    context.fillText(`${outgoing} out`, node.x + node.width / 2, y);

    if (typeof node.difficulty === "number") {
      context.textAlign = "right";
      context.fillText(`Difficulty ${node.difficulty}`, node.x + node.width - 12, y);
    }

    context.restore();
  }

  function drawWrappedText(
    context: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    maxWidth: number,
    lineHeight: number,
    maxLines: number,
  ) {
    const words = text.trim().split(/\s+/).filter(Boolean);

    if (words.length === 0 || maxLines <= 0) {
      return 0;
    }

    const lines: string[] = [];
    let currentLine = "";

    words.forEach(word => {
      const candidate = currentLine ? `${currentLine} ${word}` : word;

      if (context.measureText(candidate).width <= maxWidth || !currentLine) {
        currentLine = candidate;
        return;
      }

      lines.push(currentLine);
      currentLine = word;
    });

    if (currentLine) {
      lines.push(currentLine);
    }

    lines.slice(0, maxLines).forEach((line, index) => {
      const isLastVisibleLine = index === maxLines - 1 && lines.length > maxLines;
      const output = isLastVisibleLine ? ellipsizeText(context, line, maxWidth) : line;
      context.fillText(output, x, y + index * lineHeight, maxWidth);
    });

    return Math.min(lines.length, maxLines);
  }

  function ellipsizeText(context: CanvasRenderingContext2D, text: string, maxWidth: number) {
    if (context.measureText(text).width <= maxWidth) {
      return text;
    }

    let output = text;

    while (output.length > 0 && context.measureText(`${output}...`).width > maxWidth) {
      output = output.slice(0, -1);
    }

    return `${output.trimEnd()}...`;
  }

  function wrapTextLinesForFont(text: string, maxWidth: number, font: string, maxLines: number) {
    const words = text.trim().split(/\s+/).filter(Boolean);

    if (words.length === 0 || maxLines <= 0) {
      return [];
    }

    const lines: string[] = [];
    let currentLine = "";

    words.forEach(word => {
      const candidate = currentLine ? `${currentLine} ${word}` : word;

      if (measureExportText(candidate, font) <= maxWidth || !currentLine) {
        currentLine = candidate;
        return;
      }

      lines.push(currentLine);
      currentLine = word;
    });

    if (currentLine) {
      lines.push(currentLine);
    }

    return lines.slice(0, maxLines).map((line, index) => {
      const isLastVisibleLine = index === maxLines - 1 && lines.length > maxLines;
      return ellipsizeTextForFont(isLastVisibleLine ? `${line}...` : line, maxWidth, font);
    });
  }

  function ellipsizeTextForFont(text: string, maxWidth: number, font: string) {
    if (measureExportText(text, font) <= maxWidth) {
      return text;
    }

    let output = text.replace(/\.*$/, "");

    while (output.length > 0 && measureExportText(`${output}...`, font) > maxWidth) {
      output = output.slice(0, -1);
    }

    return `${output.trimEnd()}...`;
  }

  function measureExportText(text: string, font: string) {
    if (!edgeLabelMeasureContext) {
      edgeLabelMeasureContext = document.createElement("canvas").getContext("2d");
    }

    if (!edgeLabelMeasureContext) {
      return text.length * 7.2;
    }

    edgeLabelMeasureContext.font = font;
    return edgeLabelMeasureContext.measureText(text).width;
  }

  function exportRouteForEdge(edge: DependencyEdge): RoutedEdgeLayout | null {
    return routeForEdge(edge);
  }

  function renderGraphToSvgBlob() {
    refreshAutomaticRoutesIfNeeded();

    return new Blob([renderGraphToSvg(measureExportBounds())], {
      type: "image/svg+xml;charset=utf-8",
    });
  }

  function renderGraphToSvg(bounds: ExportBounds) {
    const styles = exportStyles();
    const isDark = document.documentElement.dataset.theme === "dark";
    const shadowOpacity = isDark ? 0.36 : 0.18;

    return `<?xml version="1.0" encoding="UTF-8"?>
  <svg xmlns="http://www.w3.org/2000/svg" width="${bounds.width}" height="${bounds.height}" viewBox="${bounds.left} ${bounds.top} ${bounds.width} ${bounds.height}">
    <defs>
      <filter id="node-shadow" x="-20%" y="-20%" width="140%" height="150%">
        <feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="#000000" flood-opacity="${shadowOpacity}" />
      </filter>
    </defs>
    <rect x="${bounds.left}" y="${bounds.top}" width="${bounds.width}" height="${bounds.height}" fill="${escapeAttribute(styles.surface)}" />
    ${svgGrid(bounds, styles)}
    ${svgGroups(styles)}
    ${svgEdges(styles)}
    ${svgNodes(styles)}
    ${svgReferences(styles)}
  </svg>
  `;
  }

  function svgGrid(bounds: ExportBounds, styles: ReturnType<typeof exportStyles>) {
    const lines: string[] = [];
    const startX = Math.floor(bounds.left / 24) * 24;
    const startY = Math.floor(bounds.top / 24) * 24;

    for (let x = startX; x <= bounds.right; x += 24) {
      lines.push(`<line x1="${x}" y1="${bounds.top}" x2="${x}" y2="${bounds.bottom}" />`);
    }

    for (let y = startY; y <= bounds.bottom; y += 24) {
      lines.push(`<line x1="${bounds.left}" y1="${y}" x2="${bounds.right}" y2="${y}" />`);
    }

    return `<g stroke="${escapeAttribute(styles.grid)}" stroke-width="1" shape-rendering="crispEdges">${lines.join("")}</g>`;
  }

  function svgGroups(styles: ReturnType<typeof exportStyles>) {
    return groups
      .map(group => {
        const bounds = groupBounds(group);

        if (!bounds) {
          return "";
        }

        const width = bounds.right - bounds.left;
        const height = bounds.bottom - bounds.top;
        const groupColorValue = groupColor(group);
        const surface = mixCssColors(groupColorValue, styles.groupSurfaceTint, styles.surface);
        const stroke = mixCssColors(groupColorValue, styles.groupStrokeTint, styles.outlineVariant);

        return `<g>
          <rect x="${bounds.left}" y="${bounds.top}" width="${width}" height="${height}" rx="10" fill="${escapeAttribute(surface)}" stroke="${escapeAttribute(stroke)}" stroke-width="1.5" stroke-dasharray="8 6" />
          <text x="${bounds.left + 16}" y="${bounds.top + 22}" fill="${escapeAttribute(styles.textVariant)}" font-family="${escapeAttribute(EXPORT_FONT_FAMILY)}" font-size="13" font-weight="700" dominant-baseline="middle">${escapeHtml(group.name.trim() || "Untitled group")}</text>
        </g>`;
      })
      .join("");
  }

  function svgEdges(styles: ReturnType<typeof exportStyles>) {
    const edgeLines = visibleEdges()
      .map(edge => {
        const route = exportRouteForEdge(edge);

        if (!route) {
          return "";
        }

        const arrow = route.arrowPoints.length
          ? `<polygon points="${route.arrowPoints.map(point => `${round(point.x)},${round(point.y)}`).join(" ")}" fill="${escapeAttribute(styles.edge)}" />`
          : "";

        return `<g>
          <path d="${escapeAttribute(route.path)}" fill="none" stroke="${escapeAttribute(styles.edge)}" stroke-width="2.2" stroke-linecap="butt" stroke-linejoin="miter" />
          ${arrow}
        </g>`;
      })
      .join("");
    const edgeLabels = visibleEdges()
      .map(edge => {
        const route = exportRouteForEdge(edge);
        const label = edge.label.trim();

        if (!route || !label) {
          return "";
        }

        const metrics = measureEdgeLabel(label);
        const text = ellipsizeTextForFont(label, metrics.width - 16, exportFont(12, 500));

        return `<g>
          <rect x="${round(route.labelX - metrics.width / 2)}" y="${round(route.labelY - metrics.height / 2)}" width="${metrics.width}" height="${metrics.height}" rx="6" fill="${escapeAttribute(styles.edgeLabelSurface)}" stroke="${escapeAttribute(styles.outlineVariant)}" />
          <text x="${round(route.labelX)}" y="${round(route.labelY + 1)}" fill="${escapeAttribute(styles.textVariant)}" font-family="${escapeAttribute(EXPORT_FONT_FAMILY)}" font-size="12" font-weight="500" text-anchor="middle" dominant-baseline="middle">${escapeHtml(text)}</text>
        </g>`;
      })
      .join("");

    return `<g>${edgeLines}${edgeLabels}</g>`;
  }

  function referenceColor() {
    return themeMode === "dark" ? "#bba0ed" : "#7455ab";
  }

  function svgReferences(styles: ReturnType<typeof exportStyles>) {
    return crossTabPortals()
      .map(portal => {
        const { x, y, width, height } = portal.node;
        const route = referenceRoute(portal);
        const line = (text: string, offset: number, size: number) =>
          `<text x="${x + 12}" y="${y + offset}" fill="${escapeAttribute(styles.text)}" font-family="${escapeAttribute(EXPORT_FONT_FAMILY)}" font-size="${size}">${escapeHtml(ellipsizeTextForFont(text, width - 24, exportFont(size, 500)))}</text>`;
        return `<g><path d="${route.path}" fill="none" stroke="${referenceColor()}" stroke-width="2" stroke-dasharray="7 5" />
        <polygon points="${route.arrow.map(point => `${point.x},${point.y}`).join(" ")}" fill="${referenceColor()}" />
        <rect x="${x}" y="${y}" width="${width}" height="${height}" rx="8" fill="${escapeAttribute(styles.surface)}" stroke="${referenceColor()}" stroke-dasharray="7 5" />
        ${line(`${portal.incoming ? "From" : "To"} another tab ↗`, 18, 10)}${line(portal.nodeTitle, 39, 13)}
        ${line(portal.tabName, 59, 12)}${portal.reference.label ? line(portal.reference.label, 78, 11) : ""}</g>`;
      })
      .join("");
  }

  function drawExportReferences(context: CanvasRenderingContext2D) {
    const styles = exportStyles();
    crossTabPortals().forEach(portal => {
      const { x, y, width, height } = portal.node;
      const route = referenceRoute(portal);
      context.save();
      context.strokeStyle = referenceColor();
      context.lineWidth = 2;
      context.setLineDash([7, 5]);
      context.stroke(new Path2D(route.path));
      context.fillStyle = styles.surface;
      roundedRect(context, x, y, width, height, 8);
      context.fill();
      context.stroke();
      context.setLineDash([]);
      context.fillStyle = referenceColor();
      context.beginPath();
      route.arrow.forEach((point, index) =>
        index ? context.lineTo(point.x, point.y) : context.moveTo(point.x, point.y),
      );
      context.closePath();
      context.fill();
      context.fillStyle = styles.text;
      context.textAlign = "left";
      context.textBaseline = "alphabetic";
      const line = (text: string, offset: number, size: number) => {
        context.font = exportFont(size, 500);
        context.fillText(ellipsizeTextForFont(text, width - 24, context.font), x + 12, y + offset);
      };
      line(`${portal.incoming ? "From" : "To"} another tab ↗`, 18, 10);
      line(portal.nodeTitle, 39, 13);
      line(portal.tabName, 59, 12);
      if (portal.reference.label) line(portal.reference.label, 78, 11);
      context.restore();
    });
  }

  function svgNodes(styles: ReturnType<typeof exportStyles>) {
    const analysis = analyzeGraph();
    const roots = new Set(analysis.roots.map(node => node.id));
    const leaves = new Set(analysis.leaves.map(node => node.id));

    return visibleNodes()
      .sort(compareNodesByPosition)
      .map((node, index) => {
        const nodeColorValue = nodeColor(node);
        const nodeSurface = mixCssColors(nodeColorValue, styles.nodeSurfaceTint, styles.surfaceLowest);
        const borderColor = mixCssColors(nodeColorValue, 0.24, styles.outlineVariant);
        const role = roots.has(node.id) ? "Root" : leaves.has(node.id) ? "Leaf" : "Linked";
        const incoming = incomingEdges(node.id).length;
        const outgoing = outgoingEdges(node.id).length;
        const clipId = `node-clip-${index}`;

        return `<g>
          <rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="8" fill="${escapeAttribute(nodeSurface)}" stroke="${escapeAttribute(borderColor)}" filter="url(#node-shadow)" />
          <clipPath id="${clipId}"><rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="8" /></clipPath>
          <g clip-path="url(#${clipId})">
            ${svgNodeTopline(node, role, nodeColorValue, styles)}
            ${svgNodeBody(node, styles)}
            ${svgNodeFooter(node, incoming, outgoing, styles)}
          </g>
        </g>`;
      })
      .join("");
  }

  function svgNodeTopline(
    node: PuzzleNode,
    role: string,
    nodeColorValue: string,
    styles: ReturnType<typeof exportStyles>,
  ) {
    const x = node.x + 12;
    const y = node.y + 13;

    return `<g>
      <circle cx="${x + 9}" cy="${y + 9}" r="8" fill="${escapeAttribute(nodeColorValue)}" stroke="${escapeAttribute(styles.swatchBorder)}" stroke-width="2" />
      <text x="${x + 27}" y="${y + 9}" fill="${escapeAttribute(styles.textVariant)}" font-family="${escapeAttribute(EXPORT_FONT_FAMILY)}" font-size="11" font-weight="500" dominant-baseline="middle">${escapeHtml(labelForKind(node.kind))}</text>
      <text x="${node.x + node.width - 12}" y="${y + 9}" fill="${escapeAttribute(styles.textVariant)}" font-family="${escapeAttribute(EXPORT_FONT_FAMILY)}" font-size="11" font-weight="500" text-anchor="end" dominant-baseline="middle">${escapeHtml(role)}</text>
    </g>`;
  }

  function svgNodeBody(node: PuzzleNode, styles: ReturnType<typeof exportStyles>) {
    const contentX = node.x + 12;
    const contentWidth = node.width - 24;
    const titleFont = exportFont(14, 700);
    const noteFont = exportFont(11, 400);
    const titleLines = wrapTextLinesForFont(node.title, contentWidth, titleFont, 2);
    const noteY = node.y + 42 + titleLines.length * 17;
    const footerTop = node.y + node.height - 35;
    const availableNoteLines = Math.max(0, Math.floor((footerTop - noteY - 4) / 14));
    const noteLines =
      availableNoteLines > 0 ? wrapTextLinesForFont(node.note, contentWidth, noteFont, availableNoteLines) : [];

    return `<g>
      ${svgTextBlock(titleLines, contentX, node.y + 53, 17, styles.text, 14, 700, "start")}
      ${svgTextBlock(noteLines, contentX, noteY + 11, 14, styles.textVariant, 11, 400, "start")}
    </g>`;
  }

  function svgNodeFooter(
    node: PuzzleNode,
    incoming: number,
    outgoing: number,
    styles: ReturnType<typeof exportStyles>,
  ) {
    const y = node.y + node.height - 28;
    const difficulty =
      typeof node.difficulty === "number"
        ? `<text x="${node.x + node.width - 12}" y="${y}" text-anchor="end">${escapeHtml(`Difficulty ${node.difficulty}`)}</text>`
        : "";

    return `<g fill="${escapeAttribute(styles.textVariant)}" font-family="${escapeAttribute(EXPORT_FONT_FAMILY)}" font-size="11" font-weight="500" dominant-baseline="middle">
      <line x1="${node.x + 12}" y1="${node.y + node.height - 35}" x2="${node.x + node.width - 12}" y2="${node.y + node.height - 35}" stroke="${escapeAttribute(styles.outlineVariant)}" stroke-width="1" />
      <text x="${node.x + 12}" y="${y}">${incoming} in</text>
      <text x="${node.x + node.width / 2}" y="${y}" text-anchor="middle">${outgoing} out</text>
      ${difficulty}
    </g>`;
  }

  function svgTextBlock(
    lines: string[],
    x: number,
    y: number,
    lineHeight: number,
    fill: string,
    fontSize: number,
    fontWeight: number,
    textAnchor: "start" | "middle" | "end",
  ) {
    if (lines.length === 0) {
      return "";
    }

    const tspans = lines
      .map((line, index) => `<tspan x="${x}" y="${y + index * lineHeight}">${escapeHtml(line)}</tspan>`)
      .join("");

    return `<text fill="${escapeAttribute(fill)}" font-family="${escapeAttribute(EXPORT_FONT_FAMILY)}" font-size="${fontSize}" font-weight="${fontWeight}" text-anchor="${textAnchor}">${tspans}</text>`;
  }

  function exportStyles() {
    return {
      edge: cssVar("--edge-color"),
      edgeLabelSurface: cssVar("--edge-label-surface"),
      groupStrokeTint: 0.52,
      groupSurfaceTint: document.documentElement.dataset.theme === "dark" ? 0.18 : 0.1,
      grid: cssVar("--canvas-space-grid"),
      outlineVariant: cssVar("--md-outline-variant"),
      shadow: document.documentElement.dataset.theme === "dark" ? "rgba(0, 0, 0, 0.45)" : "rgba(25, 28, 29, 0.18)",
      surface: cssVar("--md-surface"),
      surfaceLowest: cssVar("--md-surface-container-lowest"),
      swatchBorder: cssVar("--swatch-border"),
      text: cssVar("--md-on-surface"),
      textVariant: cssVar("--md-on-surface-variant"),
      nodeSurfaceTint: parseCssPercent(cssVar("--node-surface-tint"), 0.12),
    };
  }

  function cssVar(name: string) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  function parseCssPercent(value: string, fallback: number) {
    const parsed = Number.parseFloat(value);

    if (!Number.isFinite(parsed)) {
      return fallback;
    }

    return value.includes("%") ? parsed / 100 : parsed;
  }

  function mixCssColors(foreground: string, foregroundAmount: number, background: string) {
    const fg = parseCssColor(foreground);
    const bg = parseCssColor(background);
    const amount = clamp(foregroundAmount, 0, 1);
    const inverse = 1 - amount;

    return `rgba(${Math.round(fg.r * amount + bg.r * inverse)}, ${Math.round(fg.g * amount + bg.g * inverse)}, ${Math.round(fg.b * amount + bg.b * inverse)}, ${round(fg.a * amount + bg.a * inverse)})`;
  }

  function parseCssColor(value: string) {
    const color = value.trim();
    const hex = color.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);

    if (hex) {
      const raw = hex[1].length === 3 ? hex[1].replace(/./g, part => `${part}${part}`) : hex[1];

      return {
        r: Number.parseInt(raw.slice(0, 2), 16),
        g: Number.parseInt(raw.slice(2, 4), 16),
        b: Number.parseInt(raw.slice(4, 6), 16),
        a: 1,
      };
    }

    const rgb = color.match(/^rgba?\((.+)\)$/i);

    if (rgb) {
      const parts = rgb[1].split(/[\s,\/]+/).filter(Boolean);
      const [red = "0", green = "0", blue = "0", alpha = "1"] = parts;

      return {
        r: parseCssColorChannel(red),
        g: parseCssColorChannel(green),
        b: parseCssColorChannel(blue),
        a: clamp(Number.parseFloat(alpha), 0, 1),
      };
    }

    return { r: 255, g: 255, b: 255, a: 1 };
  }

  function parseCssColorChannel(value: string) {
    if (value.endsWith("%")) {
      return clamp((Number.parseFloat(value) / 100) * 255, 0, 255);
    }

    return clamp(Number.parseFloat(value), 0, 255);
  }

  function exportFont(size: number, weight: number) {
    return `${weight} ${size}px ${EXPORT_FONT_FAMILY}`;
  }

  function roundedRect(
    context: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    height: number,
    radius: number,
  ) {
    const r = Math.min(radius, width / 2, height / 2);
    context.beginPath();
    context.moveTo(x + r, y);
    context.lineTo(x + width - r, y);
    context.quadraticCurveTo(x + width, y, x + width, y + r);
    context.lineTo(x + width, y + height - r);
    context.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
    context.lineTo(x + r, y + height);
    context.quadraticCurveTo(x, y + height, x, y + height - r);
    context.lineTo(x, y + r);
    context.quadraticCurveTo(x, y, x + r, y);
    context.closePath();
  }

  function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number) {
    return new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        blob => {
          if (!blob) {
            reject(new Error("Unable to create export file."));
            return;
          }

          resolve(blob);
        },
        type,
        quality,
      );
    });
  }

  async function canvasToPdfBlob(raster: RasterExport) {
    const jpegBlob = await canvasToBlob(raster.canvas, "image/jpeg", 0.98);
    return singleImagePdfBlob(
      new Uint8Array(await jpegBlob.arrayBuffer()),
      raster.canvas.width,
      raster.canvas.height,
      raster.bounds.width,
      raster.bounds.height,
    );
  }

  function singleImagePdfBlob(
    jpegBytes: Uint8Array,
    imageWidth: number,
    imageHeight: number,
    logicalWidth: number,
    logicalHeight: number,
  ) {
    const pageWidth = round(logicalWidth * 0.75);
    const pageHeight = round(logicalHeight * 0.75);
    const encoder = new TextEncoder();
    const parts: Uint8Array[] = [];
    const offsets: number[] = [0];
    let byteLength = 0;

    const pushBytes = (bytes: Uint8Array) => {
      parts.push(bytes);
      byteLength += bytes.length;
    };
    const pushAscii = (text: string) => pushBytes(encoder.encode(text));
    const startObject = (id: number) => {
      offsets[id] = byteLength;
      pushAscii(`${id} 0 obj\n`);
    };
    const endObject = () => pushAscii("endobj\n");
    const addObject = (id: number, body: string) => {
      startObject(id);
      pushAscii(body);
      endObject();
    };

    pushAscii("%PDF-1.4\n");
    addObject(1, "<< /Type /Catalog /Pages 2 0 R >>\n");
    addObject(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>\n");
    addObject(
      3,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\n`,
    );

    startObject(4);
    pushAscii(
      `<< /Type /XObject /Subtype /Image /Width ${imageWidth} /Height ${imageHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`,
    );
    pushBytes(jpegBytes);
    pushAscii("\nendstream\n");
    endObject();

    const content = `q\n${pageWidth} 0 0 ${pageHeight} 0 0 cm\n/Im0 Do\nQ\n`;
    addObject(5, `<< /Length ${encoder.encode(content).length} >>\nstream\n${content}endstream\n`);

    const xrefOffset = byteLength;
    pushAscii("xref\n0 6\n0000000000 65535 f \n");

    for (let id = 1; id <= 5; id += 1) {
      pushAscii(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
    }

    pushAscii(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

    return new Blob(parts, { type: "application/pdf" });
  }

  function blobForExportFormat(format: ExportFormat) {
    if (format === "svg") {
      return renderGraphToSvgBlob();
    }

    const raster = renderGraphToCanvas();

    if (format === "png") {
      return canvasToBlob(raster.canvas, "image/png");
    }

    if (format === "jpg") {
      return canvasToBlob(raster.canvas, "image/jpeg", 0.96);
    }

    return canvasToPdfBlob(raster);
  }

  return { renderGraphToCanvas, renderGraphToSvgBlob, blobForExportFormat };
}
