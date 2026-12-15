import { escapeAttribute as attr, escapeHtml as html, labelForToken } from "./common";
import type { GraphTab, PuzzleNode, DependencyEdge } from "./types";
import { bottlenecks } from "./analysis";
import { PlayRules, Playthrough, tokenGroups, tokenKey } from "./playthrough";

export function searchProject(tabs: GraphTab[], active: string, query: string) {
  if (!query) return "";
  const matches: string[] = [];
  const order = [...tabs.filter(tab => tab.id === active), ...tabs.filter(tab => tab.id !== active)];
  for (const tab of order) {
    const prefix = tabs.length > 1 ? `<small>${html(tab.name)}</small>` : "";
    const titles = new Map(tab.nodes.map(node => [node.id, node.title]));
    for (const node of tab.nodes) {
      if (!`${node.title} ${node.note} ${node.id}`.toLowerCase().includes(query)) continue;
      matches.push(
        `<button type="button" data-search-tab="${attr(tab.id)}" data-search-node="${attr(node.id)}">${prefix}${html(node.title)}</button>`,
      );
    }
    for (const edge of tab.edges) {
      if (!edge.label.toLowerCase().includes(query)) continue;
      matches.push(`<button type="button" data-search-tab="${attr(tab.id)}" data-search-edge="${attr(edge.id)}">${prefix}
        ${html(edge.label)}<small>${html(titles.get(edge.from)!)} → ${html(titles.get(edge.to)!)}</small></button>`);
    }
  }
  return (
    matches.slice(0, 50).join("") +
    (!matches.length
      ? "<p>No matches in this project.</p>"
      : matches.length > 50
        ? `<p>${matches.length - 50} more results. Refine your search.</p>`
        : "")
  );
}

export function showPanel(title: string, body: string) {
  const panel = document.createElement("dialog");
  panel.className = "insight-panel";
  panel.setAttribute("aria-label", title);
  panel.innerHTML = `<header><h2>${html(title)}</h2><button type="button" aria-label="Close" autofocus>Close</button></header>
    <div class="insight-body">${body}</div>`;
  panel.querySelector("header button")!.addEventListener("click", () => panel.close());
  panel.addEventListener("close", () => panel.remove(), { once: true });
  document.body.append(panel);
  panel.showModal();
  return panel;
}

type Visit = (id: string, action: "node" | "impact" | "edge") => void;
export function showInsights(
  view: string,
  nodes: PuzzleNode[],
  edges: DependencyEdge[],
  rules: PlayRules,
  visit: Visit,
) {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const name = (id: string) => html(byId.get(id)?.title ?? id);
  const scope = "<p>Results cover the current tab. Cross-tab references are excluded.</p>";
  let title: string, body: string;
  if (view === "tokens") {
    title = "Dependency tokens";
    const groups = tokenGroups(edges).sort((a, b) => a[0].label.localeCompare(b[0].label));
    body =
      scope +
      `<input type="search" placeholder="Filter by token, type or puzzle" aria-label="Filter tokens" />
      <p class="filter-empty" hidden>No matching tokens.</p>` +
      groups
        .map(group => {
          const first = group[0];
          return `<section class="token-row"><h3>${html(first.label || "Unlabeled")} <small>${labelForToken(first.tokenType)}</small></h3>
        <p>Produced by <button data-visit="node" data-id="${attr(first.from)}">${name(first.from)}</button></p>
        ${group
          .map(
            edge => `<button class="report-row" data-visit="edge" data-id="${attr(edge.id)}">
          <span>→ ${name(edge.to)}</span><small>${edge.consumesToken ? "Consumes" : "Requires"}</small></button>`,
          )
          .join("")}</section>`;
        })
        .join("");
  } else if (view === "bottlenecks") {
    title = "Bottlenecks";
    const ranked = bottlenecks(rules.model);
    body =
      scope +
      "<p>How many other reachable puzzles would become unreachable if you skipped one puzzle? Select a row to see the impact. This check considers AND and OR rules before resource use.</p>" +
      (ranked
        .map(
          ({ id, count }) => `<button class="report-row" data-visit="impact" data-id="${attr(id)}">
        <span>${name(id)}</span><strong>${count} blocked</strong></button>`,
        )
        .join("") || "<p>No single puzzle blocks another.</p>");
  } else {
    title = "Sample playthroughs";
    const result = rules.sample(nodes);
    const stats = [
      ["All puzzles solved", result.complete + " / " + result.runs],
      ["Incomplete runs", result.runs - result.complete],
      ["Steps per run", result.shortest + "–" + result.longest],
      ["Choices per step", result.averageChoices.toFixed(1)],
      ["Peak choices", result.peak],
      ["Only one choice", result.forcedPercent + "%"],
    ];
    body =
      scope +
      "<p>Each run picks a random available puzzle until no moves remain. Runs include consumables and start from scratch. Use these results to spot stretches with limited choices.</p>" +
      '<div class="report-stats">' +
      stats.map(([label, value]) => `<div><strong>${value}</strong><small>${label}</small></div>`).join("") +
      "</div>" +
      (result.rewards.length
        ? "<h3>Rewards</h3>" +
          result.rewards
            .map(
              ({ node, reached, first, last }) =>
                `<button class="report-row" data-visit="node" data-id="${attr(node.id)}"><span>${name(node.id)}</span>
        <small>${reached} runs${reached ? " · steps " + first + "–" + last : ""}</small></button>`,
            )
            .join("")
        : "") +
      (result.stalled
        ? `<h3>Example of an incomplete run</h3><p>${result.stalled.map(name).join(" → ") || "No starting puzzle."}</p>
        <h3>Unsolved at the end</h3>${[...result.blocked]
          .sort((a, b) => b[1] - a[1])
          .map(
            ([id, count]) =>
              `<button class="report-row" data-visit="node" data-id="${attr(id)}"><span>${name(id)}</span><small>${count} runs</small></button>`,
          )
          .join("")}`
        : "");
  }
  const panel = showPanel(title, body);
  panel.addEventListener("click", event => {
    const button = (event.target as Element).closest<HTMLElement>("[data-visit]");
    if (!button) return;
    panel.close();
    visit(button.dataset.id!, button.dataset.visit as Parameters<Visit>[1]);
  });
  const filter = panel.querySelector("input");
  if (filter) {
    filter.focus();
    filter.addEventListener("input", () => {
      const query = filter.value.trim().toLowerCase();
      const rows = [...panel.querySelectorAll<HTMLElement>(".token-row")];
      rows.forEach(row => (row.hidden = !row.textContent?.toLowerCase().includes(query)));
      panel.querySelector<HTMLElement>(".filter-empty")!.hidden = rows.some(row => !row.hidden);
    });
  }
}

export function explainLock(id: string, state: Playthrough, title: (id: string) => string) {
  if (state.solved.has(id) || state.canSolve(id)) return "";
  const seen = new Set([id]);
  const items = (target: string, depth: number): string => {
    const inputs = state.rules.inputs.get(target) ?? [];
    const any = state.rules.model.byId.get(target)?.prerequisiteMode === "any";
    return (
      `<p>${any ? "Needs any one" : "Needs all"}</p><ul>` +
      inputs
        .map(edge => {
          const spent = state.spent.get(tokenKey(edge));
          const met = state.satisfied(edge);
          const expand = !met && !spent && !seen.has(edge.from) && depth < 3 && !state.canSolve(edge.from);
          seen.add(edge.from);
          return `<li>${met ? "✓" : "×"} <button type="button" data-inspect="${attr(edge.from)}">${html(title(edge.from))}</button>
        ${edge.label ? " · " + html(edge.label) : ""}${spent ? " · spent on " + html(title(spent)) : ""}
        ${expand ? items(edge.from, depth + 1) : ""}</li>`;
        })
        .join("") +
      "</ul>"
    );
  };
  return `<div class="lock-tree"><h3>Why it’s locked</h3>${items(id, 0)}</div>`;
}
