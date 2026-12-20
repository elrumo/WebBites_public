import { readingState, syncDecision, type ReadingState } from "./readingState";
export interface ReadingRow {
  id?: string;
  get(key: string): any;
}
export async function reconcileReading(input: {
  rows: ReadingRow[];
  entries: any[];
  viewerId: number;
  ignoredRemoteIds?: Set<number>;
  idOf: (row: ReadingRow) => number | null;
  guard: () => Promise<void>;
  create: (entry: any) => Promise<{ row?: ReadingRow; quota?: boolean }>;
  push: (id: number, state: ReadingState) => Promise<void>;
  persist: (row: ReadingRow, state: ReadingState) => Promise<void>;
}) {
  const local = new Map<number, ReadingRow>();
  for (const row of input.rows) {
    const id = input.idOf(row);
    if (id && !local.has(id)) local.set(id, row);
  }
  const remote = new Map<number, any>();
  for (const entry of input.entries) {
    if (Number.isSafeInteger(entry.media?.id) && entry.media.id > 0)
      remote.set(entry.media.id, entry);
  }
  const result = {
    imported: 0,
    pulled: 0,
    pushed: 0,
    quotaSkipped: 0,
    conflicts: [] as {
      id: string;
      title: string;
      local: ReadingState;
      remote: ReadingState;
    }[],
  };
  for (const [id, entry] of remote) {
    await input.guard();
    if (local.has(id) || input.ignoredRemoteIds?.has(id)) continue;
    const created = await input.create(entry);
    if (created.quota) result.quotaSkipped++;
    if (created.row) {
      local.set(id, created.row);
      result.imported++;
    }
  }
  for (const [id, row] of local) {
    await input.guard();
    const entry = remote.get(id),
      remoteState = entry ? readingState(entry) : null,
      localState = row.get("reading"),
      prior = row.get("readingSync")?.anilist;
    const baseline = prior?.viewerId === input.viewerId ? prior.state : null;
    const decision = syncDecision(localState, remoteState, baseline);
    if (decision === "conflict") {
      result.conflicts.push({
        id: row.id!,
        title: String(row.get("siteTitle") || "Manga").slice(0, 200),
        local: readingState(localState),
        remote: remoteState!,
      });
      continue;
    }
    const state = decision === "pull" ? remoteState! : readingState(localState);
    if (decision === "push") {
      await input.push(id, state);
      result.pushed++;
    } else if (decision === "pull") result.pulled++;
    if (
      decision !== "same" ||
      !baseline ||
      (remoteState &&
        JSON.stringify(readingState(baseline)) !== JSON.stringify(state))
    )
      await input.persist(row, state);
  }
  return result;
}
