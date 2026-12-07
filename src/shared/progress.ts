// Progress is kept on this device only (no accounts yet).
export interface MissionRecord { stars: number; best: number }
const KEY = "cg.progress.v1";

type Store = Record<string, MissionRecord>;

function read(): Store {
  try { return JSON.parse(localStorage.getItem(KEY) || "{}") as Store; } catch { return {}; }
}

export function getRecord(id: string): MissionRecord {
  return read()[id] ?? { stars: 0, best: 0 };
}

export function saveRecord(id: string, stars: number, score: number): MissionRecord {
  const all = read();
  const prev = all[id] ?? { stars: 0, best: 0 };
  const next = { stars: Math.max(prev.stars, stars), best: Math.max(prev.best, score) };
  all[id] = next;
  try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* storage may be unavailable */ }
  return next;
}

export function totalStars(ids: string[]): number {
  const all = read();
  return ids.reduce((n, id) => n + (all[id]?.stars ?? 0), 0);
}

export function getFlag(name: string): boolean {
  try { return localStorage.getItem("cg." + name) === "1"; } catch { return false; }
}
export function setFlag(name: string, on: boolean) {
  try { localStorage.setItem("cg." + name, on ? "1" : "0"); } catch { /* ignore */ }
}
