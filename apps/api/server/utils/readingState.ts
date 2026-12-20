export const READING_STATUSES = [
  "PLANNING",
  "CURRENT",
  "COMPLETED",
  "PAUSED",
  "DROPPED",
  "REPEATING",
] as const;
export interface ReadingState {
  status: (typeof READING_STATUSES)[number];
  progress: number;
  volumes: number;
  score: number;
}
export function readingState(input: any): ReadingState {
  const integer = (value: any) =>
    Number.isSafeInteger(value) && value >= 0 && value <= 100000 ? value : 0;
  return {
    status: READING_STATUSES.includes(input?.status)
      ? input.status
      : "PLANNING",
    progress: integer(input?.progress),
    volumes: integer(input?.volumes ?? input?.progressVolumes),
    score:
      typeof input?.score === "number" && Number.isFinite(input.score)
        ? Math.max(0, Math.min(10, input.score))
        : 0,
  };
}
export function syncDecision(
  local: any,
  remote: any,
  baseline: any,
): "pull" | "push" | "same" | "conflict" {
  if (!remote) return baseline ? "same" : "push"; // Do not recreate an entry the user removed remotely.
  if (!local) return "pull";
  const l = JSON.stringify(readingState(local)),
    r = JSON.stringify(readingState(remote));
  if (l === r) return "same";
  if (!baseline) return "conflict"; // First connection never silently chooses a winner.
  const previous = JSON.stringify(readingState(baseline));
  if (l !== previous && r !== previous) return "conflict";
  return l !== previous ? "push" : "pull";
}
