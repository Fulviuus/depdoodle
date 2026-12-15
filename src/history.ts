import type { GraphDocumentV2, GraphHistorySnapshot } from "./types";

// All edits replace changed records. Share the untouched arrays across snapshots,
// and compare only replaced records (including gestures that returned to origin).
function sameRecords<T>(a: T[], b: T[]) {
  return (
    a === b ||
    (a.length === b.length &&
      a.every((record, index) => record === b[index] || JSON.stringify(record) === JSON.stringify(b[index])))
  );
}

export function sameProject(a: GraphDocumentV2, b: GraphDocumentV2) {
  return (
    a.title === b.title &&
    a.description === b.description &&
    a.tabs.length === b.tabs.length &&
    a.tabs.every((tab, i) => {
      const other = b.tabs[i];
      return (
        tab === other ||
        (tab.id === other.id &&
          tab.name === other.name &&
          tab.description === other.description &&
          sameRecords(tab.nodes, other.nodes) &&
          sameRecords(tab.edges, other.edges) &&
          sameRecords(tab.groups, other.groups) &&
          sameRecords(tab.references, other.references))
      );
    })
  );
}

export class GraphHistory {
  private past: GraphHistorySnapshot[] = [];
  private future: GraphHistorySnapshot[] = [];
  private pending?: GraphHistorySnapshot;

  constructor(
    private capture: () => GraphHistorySnapshot,
    private capacity = 100,
  ) {}
  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }

  begin() {
    this.pending ??= this.capture();
  }

  commit() {
    const before = this.pending;
    if (!before) return false;
    this.pending = undefined;
    if (sameProject(before.project, this.capture().project)) return false;
    this.past.push(before);
    if (this.past.length > this.capacity) this.past.shift();
    this.future = [];
    return true;
  }

  reset() {
    this.past = [];
    this.future = [];
    this.pending = undefined;
  }

  step(direction: "undo" | "redo") {
    this.commit();
    const [from, to] = direction === "undo" ? [this.past, this.future] : [this.future, this.past];
    const next = from.pop();
    if (next) to.push(this.capture());
    return next;
  }
}
