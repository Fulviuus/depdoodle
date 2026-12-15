# DepDoodle

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/depdoodle-logo-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="public/depdoodle-logo.svg" />
    <img src="public/depdoodle-logo.svg" alt="DepDoodle" width="560" />
  </picture>
</p>

DepDoodle is a Tauri desktop editor for puzzle dependency charts. It is built
for adventure-game puzzle design: showing what must be solved before what,
where branches open, where they collapse, what the player can work on at once,
and which narrative assumptions are safe.

The app aims for an OmniGraffle-like charting surface, but with puzzle-chart
semantics built in: dependency tokens, puzzle/gate/reward nodes, structural
checks, visible groups, D2/TALA routing, and a pacing view generated
from the dependency graph.

[Download the latest release](https://github.com/Fulviuus/depdoodle/releases/latest)
for Windows, macOS, or Linux.

## New in 0.4.0

- Search across tabs and copy or duplicate selections with their dependencies.
- Use Save As or open a named local snapshot as an unsaved copy.
- Explore tokens, model single-use items and see why a puzzle is locked.
- Check for unreachable puzzles, inspect bottlenecks and try alternative
  playthroughs to spot narrative problems.
- Edit larger charts with less repeated analysis and connector routing.

Use 0.4.0 or later when editing projects with consumable tokens. Older releases
can drop that setting when they save the project.

## New in 0.3.0

- Keep chapters in separate graph tabs within one project. Drag tabs to reorder
  them and edit each tab's name and description in its inspector.
- Link elements across tabs with movable reference cards and dashed connectors.
  Each end remembers its own position; click a card to visit the other tab.
- Click the centered project title to edit project details separately from the
  active tab. New projects start as **Untitled Project**.
- Resize nodes with four corner handles, with live connector updates, grid
  snapping, keyboard adjustments, undo/redo, and Escape to cancel.
- New nodes and their placement previews use grid-aligned 216 × 120 dimensions.
- Confirmed Auto Layout arranges nodes and reference cards together to avoid
  overlaps. Checks and playthrough simulation remain local to each tab.
- Version 1 files still open with their existing geometry. Saving writes format
  version 2, which requires DepDoodle 0.3.0 or later.

## Search, editing and versions

**Search project** finds puzzle titles, memos, IDs and dependency token labels
across tabs. Select a result to open the corresponding puzzle or connector.
The active tab's matches appear first.

Select puzzles or a group and use **Copy**, **Paste** or **Duplicate** in the
inspector. The shortcuts are **Ctrl+C**, **Ctrl+V** and **Ctrl+D** (use **Cmd**
on macOS). The internal clipboard lasts for the open project. Paste creates new
IDs, preserves complete groups, translates manual bends and copies dependencies
within the selection. Narrative references inside the selection are remapped.
References to other puzzles in the same tab are retained only when pasting in
that tab. Cross-tab navigation links stay with the originals.

Open the arrow beside **Save** for two options.

- **Save As…** (**Ctrl+Shift+S** or **Cmd+Shift+S**) chooses a new destination
  for subsequent desktop saves. Browser builds download a project file.
- **Snapshots…** stores named versions of the entire project on this device.
  Browse them here or from Welcome. Opening a copy starts an unsaved project.
  Snapshots use local IndexedDB storage and can be lost when app data is
  cleared. Keep important versions as separate project files.

## Screenshots

### Welcome

![DepDoodle welcome screen](docs/screenshots/welcome.png)

### Chart Editor

![DepDoodle chart editor](docs/screenshots/chart.png)

### Pacing View

![DepDoodle pacing view](docs/screenshots/pacing.png)

The screenshots use a small sample chart created only for documentation. The
sample graph is not bundled as an app project.

## What It Edits

A puzzle dependency chart is a directed graph:

- A node is a puzzle, gate, reward, action, or meaningful task.
- An edge is a dependency: if `A -> B`, then `B` requires `A`.
- An edge label is the dependency token: an item, access, fact, state change, or
  permission.
- Roots are immediately available puzzle work.
- Leaves are endpoints, rewards, optional loose ends, or suspicious dangling
  puzzle work.
- Bottlenecks or closers are places where multiple branches collapse.
- A healthy adventure chart often expands into parallel work and contracts into
  milestones.

The longer design memo lives in
[PUZZLE_DEPENDENCY_CHART.md](PUZZLE_DEPENDENCY_CHART.md).

## Core Features

- **Graph tabs**: keep chapters or other sections in separate graphs within one
  project file. Create, reorder, rename, and delete tabs; undo also restores deleted tabs.
- **Cross-tab references**: link a puzzle to an element in another tab. Dashed
  connectors and labeled “other tab” cards show where the reference leads;
  click a card to jump there. References are visible from either end.
- **Welcome screen**: create a new project, open a `.depdoodle` file, or reopen a
  recent graph.
- **Project and tab details**: click the centered project title to edit the
  project name and description. Select a tab to edit that tab's name and description.
- **Puzzle nodes**: create and edit puzzle, gate, and reward nodes. Select a node
  and drag any corner handle to resize it; connectors follow automatically.
  Resizing respects grid snapping, supports undo/redo, and can be canceled with Escape.
- **Node details**: title, memo, optional difficulty, kind, color, incoming
  count, outgoing count, role, prerequisites, unlocks, and safe narrative
  context.
- **Dependency arrows**: connect nodes with directed arrows and label each edge
  with a dependency token.
- **Token types**: item, access, fact, state, and permission.
- **Groups**: create visible groups from selected nodes, name them, color them,
  drag them, hide/show them, ungroup them, or delete their contents with
  confirmation.
- **Pacing tab**: a Gantt-like availability view generated from dependency
  layers, with groups as lanes.
- **Structural checks**: cycles, missing roots, non-reward leaves, over-wide
  layers, missing closers, and routing errors. Toggle multiple checks to glow
  their matching elements and fade the rest to 20% opacity; deselect them to
  restore the normal chart.
- **Branch width chart**: quick view of how many nodes sit in each dependency
  layer.
- **Auto Layout**: D2/TALA arranges nodes and cross-tab reference cards together
  to prevent overlaps, with explicit confirmation before moving them and
  replacing connector routes and labels.
- **Routing**: automatic D2/TALA connection routing on load and after
  graph edits, including live previews while dragging boxes. The preview and
  release use the same router; manual connector and label overrides are preserved.
  Routing keeps every node at its saved position. Inspecting checks or switching views does not
  rearrange boxes or recalculate connection routes.
- **Canvas navigation**: scroll to zoom around the pointer; hold the right mouse
  button and drag to pan with a grab cursor. Toolbar controls also zoom, reset,
  and fit the chart to view.
- **Snap to grid**: optional grid snapping for node placement, resizing, group
  movement, and reference cards. New nodes are sized to match the grid.
- **Multiple selection**: box-select or modifier-select nodes, then drag or
  group them.
- **Undo/redo**: multi-step history for graph edits.
- **Search and checks**: jump to and highlight matching puzzles without hiding
  the rest of the chart or changing its zoom and layout.
- **Explicit focus**: use Focus prerequisites or Focus unlocks to isolate a
  subgraph. A visible banner identifies the focused view and restores the entire
  graph with one click.
- **Playthrough simulation**: solve puzzles directly on the chart. Completed
  puzzles get an X, moving dashes lead to accessible next steps, and locked
  puzzles and connections fade to 20% opacity. Undo completion or reset the
  playthrough without editing the chart.
- **Prerequisite rules**: require all incoming dependencies (AND, the default),
  or any incoming dependency (OR) for alternative solutions.
- **Narrative references**: tag events assumed by a puzzle's writing. Checks flag
  missing references and events that are not guaranteed by its prerequisites.
- **Recovery drafts**: edits are saved locally for recovery, with explicit
  Save/Discard/Cancel prompts before leaving an edited graph.
- **Themes**: light and dark mode.
- **Save**: writes a `.depdoodle` project file.
- **Export**: PNG, JPG, PDF, and SVG.

## Main Views

### Graph Tabs

The tab bar above the workspace separates graphs within a project. Use **+** to
add a graph. Drag tabs to reorder them, or use **Alt + Left/Right** with a tab
focused. Selecting a tab opens its inspector, with separate
**Tab name** and **Tab description** fields. **Delete tab…**
asks for confirmation and can be undone. Save writes every tab to the same
`.depdoodle` file. Switching tabs keeps their zoom, selection, search, and
playthrough state for the current session.

The project name is centered above the graph and starts as **Untitled Project**.
Click it to open the dedicated project inspector, where you can edit the project
name and description. Project details are separate from tab details.

To connect chapters, select a puzzle and use **Other tabs** in the inspector.
Choose an element, optionally add a label, and click **Add reference**. Each end
shows a dashed connector to a card naming the other tab and puzzle. Click that
card, or its inspector link, to visit the target. Drag a reference card to
reposition it; its connector follows automatically. Each end keeps its own
position, saved with the project. Reference labels can be edited and links
removed from either end.

Checks, dependency layers, and playthrough simulation operate
only on the active tab's own nodes and dependency arrows. Cross-tab references
are navigation links; they do not add prerequisites or create cycles between
chapters. Deleting a tab or node also removes its incident references, and undo
restores them.

Auto Layout includes the active tab's reference cards as visual endpoints, so
nodes and cards do not overlap. It saves each card's new position on that tab;
the other end in another tab stays where it was. Undo restores the entire layout.

### Welcome

The welcome screen is the project entry point. It shows the product logo,
creates new projects, opens existing `.depdoodle` files, and lists recent files.
Recent items can be removed individually or cleared as a group.

Recent entries are stored locally. In the desktop app, reopening a recent file
reads its current contents from disk. If access has expired or the file moved,
locate the file again. Browser-only recents retain a snapshot because browsers do
not provide persistent filesystem access.

Save important work as a `.depdoodle` file. Unsaved edits also create a local
recovery draft; after an interrupted session, choose **Recover unsaved draft** on
the welcome screen. A successful save or explicit discard clears that draft.
Recovery depends on local storage being available and is not a backup of the
project file.

### Chart

The Chart tab is the editable dependency canvas. It contains:

- left analysis sidebar
- central graph canvas
- right inspector
- toolbar for save, export, undo, redo, tools, layout, snap, zoom, fit, and
  theme

Connection routing runs automatically, including for older files that do not
store bend points. While dragging, connections follow the boxes and D2 refines
their routes in the background; releasing keeps the latest route for the final
position. **Auto Layout** is the only operation that
rearranges boxes, and it always requires explicit confirmation. Saved manual
connection and label overrides take precedence over automatic routing.

Generated routes remain automatic after Auto Layout or Reroute connections.
Moving or resizing a node recalculates them for the new positions; moving a
section carries its internal hand-edited bends with it. Older files stored
generated and hand-edited routes in the same field. If an older chart shows long
detours after moving nodes, use **Reroute connections…** once and confirm to
replace those legacy routes without moving the nodes. Rerouting affects
only visible connectors. Auto Layout still acts on the entire tab.

Use **Node** to place puzzle nodes. Use **Connect** to click one node and then
another, creating a dependency. Use **Select** to move nodes, select groups, drag
routes, or edit labels.

Scroll up over the canvas to zoom in and down to zoom out, centered on the
pointer. Hold the right mouse button and drag to pan, including over nodes and
reference cards. Panning only changes the view; it does not move graph elements.

Selected nodes have four corner handles. Drag a handle to resize the node while
keeping the opposite corner fixed; connected arrows update as you drag. With a
handle focused, use the arrow keys to resize by a grid step, or by one pixel
when snapping is off (**Shift** uses ten pixels). Press **Escape** during a drag
to cancel it. Resizing is saved with the project and supports undo/redo.

New nodes and their placement previews are 216 × 120, a whole number of grid
cells. Existing nodes retain their saved sizes.

### Pacing

The Pacing tab turns the dependency graph into an availability timeline:

- columns are topological dependency layers
- lanes are visible groups
- bars show when puzzle work becomes available and how far it influences later
  work
- closers, critical path length, loose leaves, and broad layers are summarized

Puzzles with an OR prerequisite use their earliest alternative dependency layer.
Their safe narrative context contains only ancestors shared by every alternative.
Cycles remain visible as structural warnings; the critical path is suppressed
until the cycle is resolved. Unreachable puzzles have their own column
and are excluded from layer widths. An alternative path can make a puzzle
reachable even if it belongs to a cycle.

This is deliberately not a calendar Gantt chart. It does not guess real time or
task duration. It is a puzzle-availability chart: useful for spotting linear
stretches, over-broad layers, act gates, and pacing pressure.

### Checks and Playthrough

Click a check in the analysis sidebar to highlight its nodes and connections.
Click additional checks to combine their highlights, or click a selected check
again to remove it. Checks do not move boxes or edit the project.

Enable **Simulate playthrough** in the sidebar, then use **Solve** on an available
puzzle. Completed puzzles show an X, and moving dashes point to newly available
work. Inaccessible elements are 80% transparent. Use **Undo** to reverse a
completion or **Reset playthrough** to start again. Undoing a prerequisite also
clears completions that are no longer reachable.

Simulation follows each puzzle's AND/OR prerequisite rule and is also visible
in the Pacing tab. It does not change the saved project. Disabling simulation
restores the normal chart; enabling it again resumes the current playthrough.

### Explore this tab

- **Tokens** groups dependencies by producer, type and label. Filter the list
  or select a producer or connector to inspect it on the canvas.
- **Bottlenecks** ranks puzzles by the number of other reachable puzzles that
  depend on them across all solutions. Select a row, right-click a puzzle, or
  use **What if skipped?** in the inspector. Red outlines mark newly blocked
  puzzles and dashed teal outlines mark downstream alternatives. The preview
  preserves your graph and current playthrough.
- **Sample playthroughs** runs 100 fresh simulations. Each step picks a random
  available puzzle. Check the range of run lengths, how often only one choice
  remains, when rewards become available, and an example incomplete run.
  A run counts as complete when every puzzle is solved, including optional ones.

Layer widths, structural reachability and bottlenecks consider AND and OR rules
before spending resources. Simulation and sampling also track resource use.
Select a blocked puzzle during simulation to see which prerequisites are missing
and where a needed token was spent. Follow a prerequisite to inspect it.

Enable **Consume on use** on a dependency to spend its token when the target
puzzle is solved. Outgoing edges with the same producer, type and trimmed
case-sensitive label share one copy. Unlabeled edges are independent. For an
OR gate, the simulator prefers a reusable solution, then the first satisfied
consuming edge in document order. Undoing a completion replays the remaining
steps and restores any released resources. Checks flag shared tokens that
could cause a dead end.

For an unguaranteed narrative reference, choose **Show example playthrough**.
The app tries to reach the puzzle without the assumed event and verifies the
sequence against the simulation rules. With consumables, the attempted order
can fail even if another order would succeed.

## Inspector Behavior

The inspector edits whatever is selected:

- **Project title selected**: project name, project description, file name, and project contents.
- **Nothing selected / tab selected**: tab name, tab description, and tab contents.
- **One node selected**: node semantics and relationships.
- **Multiple nodes selected**: selection summary, create group, or delete nodes.
- **Group selected**: group name, color, visibility, ungroup, or delete group
  contents.
- **Edge selected**: dependency token label, token type, route reset, label
  reset, or delete edge.

This is intentional: semantic data should be visible and editable. The app
should not rely on hidden chart meaning.

## File Format

DepDoodle projects use the `.depdoodle` extension. The contents are versioned
JSON so they are easy to inspect, diff, recover, and transform.

Current format (version 2):

```json
{
  "format": "depdoodle.graph",
  "version": 2,
  "title": "An adventure",
  "description": "Project notes.",
  "tabs": [
    {
      "id": "chapter-1",
      "name": "Chapter 1",
      "description": "The arrival chapter.",
      "world": { "width": 1680, "height": 1040 },
      "nodes": [],
      "edges": [],
      "groups": [],
      "references": []
    }
  ]
}
```

Each tab owns its nodes, edges, groups, and canvas dimensions. Node IDs need to
be unique only within their tab. A cross-tab reference is stored on its source
tab with `id`, `from`, `toTabId`, `toNodeId`, and `label` fields. `from` is a local
node ID; the destination identifies a node in another tab. Optional
`sourcePosition` and `targetPosition` coordinates preserve each reference card’s
placement in its respective tab.

Version 1 projects open as a single tab without moving their boxes or changing
manual connection routes. Saving uses version 2, which requires DepDoodle 0.3.0
or later; version 0.2.x cannot open the new project format.

### Node Fields

Each node stores:

- `id`
- `title`
- `note`
- `kind`: `puzzle`, `gate`, or `reward`
- `color`
- optional `difficulty`
- `prerequisiteMode`: `all` (default) or `any`
- `narrativeReferences`: IDs of events assumed by the node's writing
- `x`, `y`, `width`, `height`

### Edge Fields

Each dependency edge stores:

- `id`
- `from`
- `to`
- `label`
- `tokenType`: `item`, `access`, `fact`, `state`, or `permission`
- optional `consumesToken` (defaults to false). Older versions ignore this field
  and can drop it when saving.
- optional `manualRoute`: hand-edited connector waypoints (older files also used
  this field for generated routes)
- optional `automaticRoute`: generated `points` and `labelPosition`, kept for
  consistent reopening and export and recalculated when node geometry changes
- optional `manualLabelPosition`: saved label position along the connector

### Group Fields

Each visible group stores:

- `id`
- `name`
- `color`
- `nodeIds`
- `hidden`

Groups are the only semantic lane/thread system used by the Pacing tab. If a
node is not in a group, it appears in an **Ungrouped** lane.

### Legacy Data

Version 1 project files may contain a hidden node field called `act`. The current
app does not use hidden `act` data. On load, legacy `act` values are converted
into visible groups. A legacy `Beginning / Ending` act is split into separate
`Beginning` and `Ending` groups.

When saved again, the project uses visible groups and no hidden `act` fields.
Version 2 group names and memberships are preserved during loading.

## Export

DepDoodle exports the active tab, including its cross-tab reference cards, as:

- PNG
- JPG
- PDF
- SVG

Raster exports use a higher internal scale for better quality. SVG export is the
best choice when the chart needs to stay editable or scale cleanly in other
tools.

## Architecture

DepDoodle is intentionally small:

- **Tauri 2** for the desktop shell.
- **Vite** for frontend development.
- **TypeScript** for app logic.
- **Vanilla DOM/CSS** for the UI.
- **D2/TALA** for graph layout and routing: a bundled native helper on desktop,
  and `@d2lang/d2` in a background worker for the browser frontend.
- **Lucide** for toolbar and UI icons.

Important paths:

- [src/layout-engine.ts](src/layout-engine.ts): D2/TALA adapter with fixed-position routing.
- [src-d2](src-d2): bundled native D2 helper.
- [scripts/build-d2.mjs](scripts/build-d2.mjs): platform-specific helper build.
- [src/main.ts](src/main.ts) connects editor state, rendering and input events.
- [src/document.ts](src/document.ts), [src/history.ts](src/history.ts) and
  [src/snapshots.ts](src/snapshots.ts) manage files, history and local versions.
- [src/analysis.ts](src/analysis.ts), [src/playthrough.ts](src/playthrough.ts) and
  [src/insights.ts](src/insights.ts) implement pacing, resource rules and reports.
- [src/interactions.ts](src/interactions.ts) handles selection geometry, movement
  and copying. [src/routing.ts](src/routing.ts) handles connector geometry and
  background routing. [src/export.ts](src/export.ts) renders export formats.
- [src/styles.css](src/styles.css): Material-style UI, canvas, nodes, groups,
  edges, welcome screen, and pacing view.
- [src/semantics.ts](src/semantics.ts): prerequisite rules, simulation, cycles,
  and guaranteed narrative context.
- [src/spatial-index.ts](src/spatial-index.ts): route-label collision queries.
- [src-tauri](src-tauri): Tauri desktop configuration and Rust shell.
- [public/depdoodle-logo.svg](public/depdoodle-logo.svg): vector product logo,
  with a [dark version](public/depdoodle-logo-dark.svg),
  [standalone mark](public/depdoodle-mark.svg), and
  [app icon source](public/depdoodle-icon.svg).
- [docs/screenshots](docs/screenshots): README screenshots.
- [PUZZLE_DEPENDENCY_CHART.md](PUZZLE_DEPENDENCY_CHART.md): puzzle dependency
  chart design memo.

## Releases

Release builds are published on
[GitHub Releases](https://github.com/Fulviuus/depdoodle/releases) for Windows,
macOS (Apple Silicon and Intel), and Linux.

Download the installer or package for your platform from the release assets.
Packaged builds include the D2 engine; no additional layout software is needed.

On macOS, choose `aarch64` for Apple Silicon and `x64` for Intel. The Apple
Silicon package runs both DepDoodle and its D2 helper natively.
Starting with 0.4.0, the macOS downloads are signed with an Apple Developer ID.
See the release notes for notarization status. Local development builds use
ad-hoc signing by default.

## Development

Desktop builds require Node.js, the Tauri/Rust toolchain, and Go 1.27+ for the
bundled D2 helper. Users of packaged builds do not need Go or D2 installed.
The helper is built automatically by `tauri dev` and `tauri build`.

Install dependencies:

```bash
npm ci
```

Run the desktop app:

```bash
npm run tauri dev
```

Run the browser-only frontend:

```bash
npm run dev
```

Build the frontend:

```bash
npm run build
```

Run the frontend regression suite (Node.js 20, 22, or 24+):

```bash
npm test
```

Test the native D2 helper:

```bash
cd src-d2
go test ./...
```

D2 0.9.0 is bundled under [MPL-2.0](https://github.com/d2lang/d2/blob/v0.9.0/LICENSE.txt).
Its license and third-party notices are included in desktop builds; source is
available at [d2lang/d2](https://github.com/d2lang/d2/tree/v0.9.0).
The native helper avoids a WebKit WebAssembly worker stack limit. The browser
frontend uses the WASM package and requires a compatible browser.

The tests cover real D2 routing, fixed box positions, drag previews, resizing,
check highlighting, graph tabs, cross-tab references, layout collisions, cycles,
unsaved changes, recovery, native save/open behavior, exports, simulation,
prerequisite rules, narrative references, and focus views.

Create a production Tauri build:

```bash
npm run tauri build
```

Verify a macOS bundle before publishing. Pass the matching Rust target and
app path, for example on Apple Silicon.

```bash
node scripts/verify-macos-bundle.mjs aarch64-apple-darwin src-tauri/target/release/bundle/macos/DepDoodle.app
```

For Intel builds use `x86_64-apple-darwin`. The check verifies both binaries
and only runs the D2 routing test on matching hardware. Running the Intel
helper through Rosetta can trigger a macOS compatibility warning.

## Design Principles

- Prefer visible semantics over hidden metadata.
- Keep graph data recoverable and human-readable.
- Use groups for lanes, acts, characters, locations, chapters, or puzzle
  threads.
- Use D2/TALA for confirmed box layout and automatic connection routing; lock
  every box during connection-only routing.
- Keep manual layout overrides explicit and saved.
- Treat the dependency chart as design structure, not a walkthrough.
- Use analysis to reveal risks, not to dictate one correct design.

## Current Limitations

- Recovery drafts are local; use Save to update the `.depdoodle` project file.
- The app does not currently import GraphML directly from the UI.
- Pacing bars are generated from dependency layers, not real time estimates.
- Narrative checking validates explicit event references; it does not infer
  references from the prose of a memo.
- The file format is versioned but still early.

## License

DepDoodle is licensed under the GNU General Public License v3.0. See
[LICENSE](LICENSE).

## Reference Material

The project is based on the puzzle dependency chart workflow described by Ron
Gilbert and expanded through graph-analysis language by Joshua Weinberg. See the
local memo for project-specific notes:

[PUZZLE_DEPENDENCY_CHART.md](PUZZLE_DEPENDENCY_CHART.md)
