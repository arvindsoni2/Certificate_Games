/*
 * Breach — rules engine (SAA-C03, Domain 2: Design Resilient Architectures).
 * Pure and deterministic: the same mission, seed and actions always give the same game.
 * Every outcome is produced by a rule in RULES (see rules.ts for the exam facts and sources).
 */

export type Col = 0 | 1 | 2;
export const AZ = ["AZ-a", "AZ-b", "AZ-c"] as const;

export type UnitKind = "ec2" | "spot" | "rds" | "standby" | "replica";
export interface Unit {
  id: number;
  kind: UnitKind;
  col: Col;
  temp?: boolean; // ASG burst capacity, removed after the resolution
}

export type Intake = "direct" | "sqs" | "sns";

export type Threat =
  | { kind: "surge"; mult: number }
  | { kind: "az"; col: Col; turns: number }
  | { kind: "spot" }
  | { kind: "fail"; col: Col }
  | { kind: "crash" }
  | { kind: "corrupt" };

export interface MissionDef {
  id: string;
  title: string;
  task: string; // exam task statement
  brief: string;
  start: number; // credits at the start
  income: number; // credits added at the start of each later turn
  par: number; // spend at or under par earns the cost star
  slaMax: number;
  baseDemand: number;
  ordersPerRequest: number; // 1 = every request writes an order
  writeCap: number; // orders the database can take per resolution
  turns: Threat[][]; // threats that resolve at the end of each turn (shown at its start)
  setup: {
    web: Col[];
    spot?: Col[];
    rds?: Col;
    standby?: Col;
    alb?: boolean;
    asg?: boolean;
    intake?: Intake;
    dlq?: boolean;
    backups?: boolean;
    locked?: Array<"alb" | "asg" | "intake" | "data" | "backups">;
  };
  allow: ActionKind[];
}

export type ActionKind =
  | "ec2" | "spot" | "alb" | "asg" | "sqs" | "sns" | "direct" | "dlq"
  | "multiaz" | "replica" | "backups" | "promote" | "restore" | "rebuild" | "scaleup" | "move" | "remove";

export type Action =
  | { type: "ec2" | "spot"; col: Col }
  | { type: "alb" | "asg" | "sqs" | "sns" | "direct" | "dlq" | "backups" | "promote" | "restore" | "rebuild" | "scaleup" }
  | { type: "multiaz" | "replica"; col: Col }
  | { type: "move"; unit: number; col: Col }
  | { type: "remove"; unit: number }
  | { type: "rollback" }
  | { type: "end" };

export const COST = { ec2: 2, spot: 1, alb: 2, asg: 2, sqs: 1, sns: 1, direct: 0, dlq: 1, multiaz: 3, replica: 2, backups: 1, promote: 0, restore: 2, rebuild: 3, scaleup: 2 } as const;
export const AP_PER_TURN = 3;
export const WEB_CAP = 3; // requests one instance can serve per resolution
export const ASG_BURST = 3; // extra capacity per healthy AZ during a surge
export const CELL_WEB = 2; // web units per AZ cell

export interface GameEvent {
  t: string; // event type, used by the UI for animation
  rule?: string; // key into RULES
  col?: Col;
  unit?: number;
  n?: number;
  text?: string;
  tone?: "good" | "bad" | "info";
}

export interface State {
  mission: string;
  seed: number;
  turn: number; // 0-based index into mission.turns
  phase: "plan" | "won" | "lost";
  ap: number;
  credits: number;
  spent: number;
  sla: number;
  units: Unit[];
  nextId: number;
  alb: boolean;
  asg: boolean;
  intake: Intake;
  dlq: boolean;
  backups: boolean;
  backupsSince: number; // turn index when backups were switched on (-1 = from the start, -2 = never)
  corruptAt: number; // turn index of the corruption (-1 = none)
  azDown: [number, number, number]; // resolutions left offline per AZ
  dbState: "ok" | "down" | "corrupt" | "awaiting-promote";
  backlog: number;
  writeBonus: number;
  recorded: number;
  ordersLost: number;
  dropped: number;
  threats: Threat[]; // telegraphed for this turn
  rollbackUsed: boolean;
  snapshot: string | null; // JSON of the state at the start of this turn, for rollback
  log: GameEvent[][]; // events per resolution
  score: number;
}

// ---------- seeded randomness ----------
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o));

export function create(m: MissionDef, seed = 1): State {
  const s: State = {
    mission: m.id, seed, turn: 0, phase: "plan", ap: AP_PER_TURN, credits: m.start, spent: 0,
    sla: m.slaMax, units: [], nextId: 1, alb: !!m.setup.alb, asg: !!m.setup.asg,
    intake: m.setup.intake ?? "direct", dlq: !!m.setup.dlq, backups: !!m.setup.backups,
    backupsSince: m.setup.backups ? -1 : -2, corruptAt: -1, azDown: [0, 0, 0], dbState: "ok", backlog: 0, writeBonus: 0, recorded: 0,
    ordersLost: 0, dropped: 0, threats: [], rollbackUsed: false, snapshot: null, log: [], score: 0
  };
  for (const c of m.setup.web) s.units.push({ id: s.nextId++, kind: "ec2", col: c });
  for (const c of m.setup.spot ?? []) s.units.push({ id: s.nextId++, kind: "spot", col: c });
  if (m.setup.rds !== undefined) s.units.push({ id: s.nextId++, kind: "rds", col: m.setup.rds });
  if (m.setup.standby !== undefined) s.units.push({ id: s.nextId++, kind: "standby", col: m.setup.standby });
  s.threats = targetThreats(m, s, 0);
  s.snapshot = JSON.stringify({ ...s, snapshot: null });
  return s;
}

// Seed varies the instance that fails, inside the mission's authored threat list.
function targetThreats(m: MissionDef, s: State, turn: number): Threat[] {
  const list = clone(m.turns[turn] ?? []);
  const r = rng(s.seed * 31 + turn);
  for (const t of list) {
    if (t.kind === "fail") {
      const web = s.units.filter(u => isWeb(u) && !u.temp && s.azDown[u.col] === 0);
      if (web.length) t.col = web[Math.floor(r() * web.length)].col;
    }
  }
  return list;
}

export const isWeb = (u: Unit) => u.kind === "ec2" || u.kind === "spot";
export const isData = (u: Unit) => u.kind === "rds" || u.kind === "standby" || u.kind === "replica";
export const primary = (s: State) => s.units.find(u => u.kind === "rds");
const locked = (m: MissionDef, k: "alb" | "asg" | "intake" | "data" | "backups") => (m.setup.locked ?? []).includes(k);

// ---------- legality ----------
export function why(m: MissionDef, s: State, a: Action): string | null {
  if (s.phase !== "plan") return "The mission is over.";
  if (a.type === "end") return null;
  if (a.type === "rollback") return s.rollbackUsed ? "Rollback already used this mission." : null;
  if (a.type !== "remove" && !m.allow.includes(a.type as ActionKind)) return "Not available in this mission.";
  const specific = whySpecific(m, s, a);
  if (specific) return specific;
  const ap = a.type === "remove" ? 0 : 1;
  if (s.ap < ap) return "No actions left this turn.";
  const cost = (COST as Record<string, number>)[a.type] ?? 0;
  if (cost > s.credits) return "Not enough credits.";
  return null;
}

function whySpecific(m: MissionDef, s: State, a: Action): string | null {
  switch (a.type) {
    case "scaleup": return s.writeBonus > 0 ? "Already on the larger instance class." : !primary(s) ? "No database." : null;
    case "ec2": case "spot": {
      if (s.units.filter(u => isWeb(u) && !u.temp && u.col === a.col).length >= CELL_WEB) return "That AZ's web cell is full.";
      return null;
    }
    case "alb": return s.alb ? "You already have a load balancer." : locked(m, "alb") ? "Locked." : null;
    case "asg": return s.asg ? "Auto Scaling is already on." : locked(m, "asg") ? "Locked." : null;
    case "sqs": case "sns": case "direct": return locked(m, "intake") ? "Locked." : s.intake === a.type ? "Already in use." : null;
    case "dlq": return s.intake !== "sns" ? "A dead-letter queue attaches to the SNS subscription. Switch intake to SNS first." : s.dlq ? "Already attached." : null;
    case "backups": return s.backups ? "Backups are already on." : locked(m, "backups") ? "Locked." : !primary(s) ? "No database." : null;
    case "multiaz": {
      const p = primary(s);
      if (locked(m, "data")) return "Locked.";
      if (!p) return "No database to protect.";
      if (s.units.some(u => u.kind === "standby")) return "Multi-AZ is already on.";
      if (a.col === p.col) return "The standby must be in a different AZ from the primary.";
      if (s.units.some(u => isData(u) && u.col === a.col)) return "That data cell is taken.";
      if (s.dbState !== "ok") return "The primary must be healthy to create a standby.";
      return null;
    }
    case "replica": {
      const p = primary(s);
      if (locked(m, "data")) return "Locked.";
      if (!p) return "No database to replicate.";
      if (s.units.some(u => u.kind === "replica")) return "This mission allows one replica.";
      if (s.units.some(u => isData(u) && u.col === a.col)) return "That data cell is taken.";
      if (s.dbState !== "ok") return "The primary must be healthy to create a replica.";
      return null;
    }
    case "promote": return s.units.some(u => u.kind === "replica") ? null : "No read replica to promote.";
    case "restore": {
      if (s.dbState === "ok") return "The database is healthy.";
      if (!backupUsable(s)) return s.dbState === "corrupt" ? "No automated backups exist from before the damage." : "Point-in-time restore needs automated backups. They're off.";
      return null;
    }
    case "rebuild": return s.dbState === "corrupt" ? null : "Only needed when the data is corrupted.";
    case "move": {
      const u = s.units.find(x => x.id === a.unit);
      if (!u || !isWeb(u) || u.temp) return "Only web instances can be moved.";
      if (u.col === a.col) return "Already there.";
      if (s.units.filter(x => isWeb(x) && !x.temp && x.col === a.col).length >= CELL_WEB) return "That AZ's web cell is full.";
      return null;
    }
    case "remove": {
      const u = s.units.find(x => x.id === a.unit);
      if (!u) return "No such unit.";
      if (isData(u) && locked(m, "data")) return "Locked.";
      if (u.kind === "rds") return "You can't remove the primary database.";
      return null;
    }
  }
  return null;
}

// Backups only help if they existed before the damage.
const backupUsable = (s: State) => s.backups && (s.corruptAt < 0 || s.backupsSince <= s.corruptAt);

export function legal(m: MissionDef, s: State): Action[] {
  const out: Action[] = [];
  const cols: Col[] = [0, 1, 2];
  const cands: Action[] = [{ type: "end" }, { type: "rollback" }];
  for (const c of cols) cands.push({ type: "ec2", col: c }, { type: "spot", col: c }, { type: "multiaz", col: c }, { type: "replica", col: c });
  for (const t of ["alb", "asg", "sqs", "sns", "direct", "dlq", "backups", "promote", "restore", "rebuild", "scaleup"] as const) cands.push({ type: t });
  for (const u of s.units) { cands.push({ type: "remove", unit: u.id }); for (const c of cols) cands.push({ type: "move", unit: u.id, col: c }); }
  for (const a of cands) if (!why(m, s, a)) out.push(a);
  return out;
}

// ---------- applying a planning action ----------
export function apply(m: MissionDef, state: State, a: Action): State {
  const err = why(m, state, a);
  if (err) throw new Error(err);
  if (a.type === "end") return resolve(m, state).state;
  if (a.type === "rollback") {
    const back = JSON.parse(state.snapshot as string) as State;
    back.rollbackUsed = true; back.snapshot = state.snapshot; back.log = state.log;
    return back;
  }
  const s = clone(state);
  const cost = (COST as Record<string, number>)[a.type] ?? 0;
  if (a.type !== "remove") { s.ap -= 1; s.credits -= cost; s.spent += cost; }
  switch (a.type) {
    case "ec2": case "spot": s.units.push({ id: s.nextId++, kind: a.type, col: a.col }); break;
    case "alb": s.alb = true; break;
    case "asg": s.asg = true; break;
    case "sqs": case "sns": case "direct": s.intake = a.type; if (a.type !== "sns") s.dlq = false; break;
    case "dlq": s.dlq = true; break;
    case "backups": s.backups = true; s.backupsSince = s.turn; break;
    case "multiaz": s.units.push({ id: s.nextId++, kind: "standby", col: a.col }); break;
    case "replica": s.units.push({ id: s.nextId++, kind: "replica", col: a.col }); break;
    case "promote": {
      const r = s.units.find(u => u.kind === "replica")!;
      const p = primary(s);
      if (p) s.units = s.units.filter(u => u.id !== p.id);
      r.kind = "rds";
      const lag = s.dbState === "awaiting-promote" || s.dbState === "down" ? 1 : 0;
      if (lag) { s.dbState = "ok"; s.ordersLost += lag; }
      s.log.push([{ t: "promote", rule: "replicaPromote", col: r.col, tone: "info", n: lag }]);
      break;
    }
    case "restore": {
      const p = primary(s);
      const healthy = ([0, 1, 2] as Col[]).find(c => s.azDown[c] === 0 && !s.units.some(u => isData(u) && u.col === c && u.kind !== "rds")) ?? 1;
      if (p) p.col = s.azDown[p.col] > 0 ? healthy : p.col;
      else s.units.push({ id: s.nextId++, kind: "rds", col: healthy });
      // A restore builds a new instance; standby and replica must be recreated.
      s.units = s.units.filter(u => u.kind !== "standby" && u.kind !== "replica");
      const wasCorrupt = s.dbState === "corrupt";
      s.dbState = "ok";
      if (!wasCorrupt) { s.ordersLost += 2; }
      s.log.push([{ t: "restore", rule: wasCorrupt ? "pitrCorrupt" : "pitr", tone: "info", n: wasCorrupt ? 0 : 2 }]);
      break;
    }
    case "scaleup": s.writeBonus = 4; s.log.push([{ t: "scaleup", rule: "scaleUp", tone: "good" }]); break;
    case "rebuild": {
      s.dbState = "ok";
      s.ordersLost += s.recorded; s.recorded = 0;
      s.units = s.units.filter(u => u.kind !== "standby" && u.kind !== "replica");
      s.log.push([{ t: "rebuild", rule: "rebuild", tone: "bad" }]);
      break;
    }
    case "move": { const u = s.units.find(x => x.id === a.unit)!; u.col = a.col; break; }
    case "remove": {
      const u = s.units.find(x => x.id === a.unit)!;
      s.units = s.units.filter(x => x.id !== a.unit);
      const refund = Math.floor(((COST as Record<string, number>)[u.kind === "standby" ? "multiaz" : u.kind] ?? 0) / 2);
      s.credits += refund; s.spent -= refund;
      break;
    }
  }
  return s;
}

// ---------- resolution ----------
export function resolve(m: MissionDef, state: State): { state: State; events: GameEvent[] } {
  const s = clone(state);
  const ev: GameEvent[] = [];
  const threats = s.threats;
  let mult = 1;
  let crash = false;
  const pendingReplace: Col[] = [];

  // 1. Infrastructure threats
  for (const t of threats) {
    if (t.kind === "surge") { mult = Math.max(mult, t.mult); ev.push({ t: "surge", n: t.mult, tone: "info" }); }
    if (t.kind === "crash") { crash = true; ev.push({ t: "crash", tone: "bad" }); }
    if (t.kind === "spot") {
      const spots = s.units.filter(u => u.kind === "spot");
      for (const u of spots) ev.push({ t: "reclaim", unit: u.id, col: u.col, rule: "spot", tone: "bad" });
      s.units = s.units.filter(u => u.kind !== "spot");
      if (spots.length && s.asg) {
        pendingReplace.push(...spots.map(u => u.col));
        ev.push({ t: "asgPending", n: spots.length, rule: "asgReplace", tone: "info" });
      } else if (!spots.length) ev.push({ t: "calm", rule: "spotNone", tone: "info" });
    }
    if (t.kind === "fail") {
      const victim = s.units.find(u => isWeb(u) && u.col === t.col && s.azDown[u.col] === 0);
      if (victim) {
        s.units = s.units.filter(u => u.id !== victim.id);
        ev.push({ t: "fail", unit: victim.id, col: victim.col, rule: s.alb ? "albHealth" : "noAlb", tone: "bad" });
        if (s.asg) { s.units.push({ id: s.nextId++, kind: "ec2", col: victim.col }); ev.push({ t: "asgReplace", n: 1, col: victim.col, rule: "asgReplace", tone: "good" }); }
      }
    }
    if (t.kind === "az") {
      s.azDown[t.col] = Math.max(s.azDown[t.col], t.turns);
      ev.push({ t: "azDown", col: t.col, n: t.turns, tone: "bad" });
      const lost = s.units.filter(u => isWeb(u) && u.col === t.col);
      if (lost.length && s.asg) {
        const healthy = ([0, 1, 2] as Col[]).filter(c => s.azDown[c] === 0);
        let k = 0;
        for (const u of lost) {
          const c = healthy[k++ % healthy.length];
          if (c !== undefined) s.units.push({ id: s.nextId++, kind: u.kind === "spot" ? "spot" : "ec2", col: c });
        }
        s.units = s.units.filter(u => !(isWeb(u) && u.col === t.col));
        ev.push({ t: "asgRelaunch", n: lost.length, rule: "asgAz", tone: "good" });
      } else if (lost.length) ev.push({ t: "webDark", col: t.col, rule: "noAsgAz", tone: "bad" });
      // database
      const p = primary(s);
      if (p && p.col === t.col) {
        const sb = s.units.find(u => u.kind === "standby" && s.azDown[u.col] === 0);
        const rep = s.units.find(u => u.kind === "replica" && s.azDown[u.col] === 0);
        if (s.dbState === "corrupt") ev.push({ t: "info", rule: "corruptStill", tone: "bad" });
        else if (sb) {
          sb.kind = "rds"; p.kind = "standby";
          ev.push({ t: "failover", col: sb.col, rule: "multiAz", tone: "good" });
          if (s.intake === "direct") { s.ordersLost += 1; ev.push({ t: "lost", n: 1, rule: "failoverBlip", tone: "bad" }); }
        } else if (rep) {
          s.dbState = "awaiting-promote";
          ev.push({ t: "dbDown", col: p.col, rule: "replicaNoAuto", tone: "bad" });
        } else {
          s.dbState = "down";
          ev.push({ t: "dbDown", col: p.col, rule: "singleAz", tone: "bad" });
        }
      }
    }
    if (t.kind === "corrupt") {
      if (primary(s)) {
        s.dbState = "corrupt"; s.corruptAt = s.turn;
        ev.push({ t: "corrupt", rule: s.units.some(u => u.kind === "standby") ? "corruptMultiAz" : "corrupt", tone: "bad" });
        if (s.units.some(u => u.kind === "replica")) ev.push({ t: "info", rule: "corruptReplica", tone: "bad" });
      }
    }
  }

  // 2. Traffic
  const demand = Math.round(m.baseDemand * mult);
  const healthyWeb = s.units.filter(u => isWeb(u) && s.azDown[u.col] === 0);
  let cap: number;
  if (s.alb) cap = healthyWeb.length * WEB_CAP;
  else {
    // No load balancer: DNS points at the first instance you launched.
    const entry = s.units.filter(isWeb).sort((a, b) => a.id - b.id)[0];
    cap = entry && s.azDown[entry.col] === 0 ? WEB_CAP : 0;
    if (s.units.filter(isWeb).length > 1) ev.push({ t: "info", rule: "noAlbSpread", tone: "bad" });
  }
  if (mult > 1 && s.asg && s.alb) {
    const cols = new Set(healthyWeb.map(u => u.col));
    const burst = cols.size * ASG_BURST;
    cap += burst;
    for (const c of cols) s.units.push({ id: s.nextId++, kind: "ec2", col: c as Col, temp: true });
    ev.push({ t: "scaleOut", n: cols.size, rule: "asgScale", tone: "good" });
  } else if (mult > 1 && s.asg && !s.alb) ev.push({ t: "info", rule: "asgNoAlb", tone: "bad" });
  const served = Math.min(demand, cap);
  const dropped = demand - served;
  s.dropped += dropped;
  ev.push({ t: "traffic", n: demand, text: `${served}/${demand}`, tone: dropped ? "bad" : "good" });
  let damage = 0;
  if (dropped > 0) { damage += Math.ceil(dropped / 3); ev.push({ t: "drop", n: dropped, rule: s.alb ? "capacity" : "noAlb", tone: "bad" }); }

  // 3. Data path
  const p = primary(s);
  const dbOk = !!p && s.dbState === "ok" && s.azDown[p.col] === 0;
  if (!dbOk) { damage += 2; ev.push({ t: "dbErrors", rule: "dbDownSla", tone: "bad" }); }
  const procOk = dbOk && !crash;
  const orders = Math.round(served * m.ordersPerRequest);
  const cap_w = m.writeCap + s.writeBonus;
  if (s.units.some(u => u.kind === "replica") && orders > cap_w) ev.push({ t: "info", rule: "replicaNoWrites", tone: "bad" });
  let lostNow = 0;
  if (s.intake === "direct") {
    const rec = procOk ? Math.min(orders, cap_w) : 0;
    lostNow = orders - rec;
    s.recorded += rec;
    if (lostNow) ev.push({ t: "lost", n: lostNow, rule: procOk ? "directOverload" : "directDown", tone: "bad" });
  } else if (s.intake === "sqs") {
    s.backlog += orders;
    const drain = procOk ? Math.min(s.backlog, cap_w) : 0;
    s.backlog -= drain; s.recorded += drain;
    ev.push({ t: "queue", n: s.backlog, rule: procOk ? (s.backlog ? "sqsBuffer" : undefined) : "sqsHold", tone: "good" });
  } else {
    const rec = procOk ? Math.min(orders, cap_w) : 0;
    const fail = orders - rec;
    s.recorded += rec;
    if (fail && s.dlq) { s.backlog += fail; ev.push({ t: "queue", n: s.backlog, rule: "dlq", tone: "good" }); }
    else if (fail) { lostNow = fail; ev.push({ t: "lost", n: fail, rule: "snsDrop", tone: "bad" }); }
    if (s.dlq && procOk && s.backlog) {
      // Redrive from the DLQ uses spare write capacity.
      const spare = Math.max(0, cap_w - rec);
      const d = Math.min(spare, s.backlog); s.backlog -= d; s.recorded += d;
    }
  }
  if (lostNow) { s.ordersLost += lostNow; damage += lostNow; }

  // corruption without usable backups: nothing to restore; flag in events
  if (s.dbState === "corrupt" && !backupUsable(s)) ev.push({ t: "info", rule: "noBackups", tone: "bad" });

  s.sla = Math.max(0, s.sla - damage);
  if (damage) ev.push({ t: "sla", n: -damage, tone: "bad" });

  // 4. Clean up and advance
  s.units = s.units.filter(u => !u.temp);
  for (const c of pendingReplace) {
    const col = s.azDown[c] === 0 ? c : (([0, 1, 2] as Col[]).find(x => s.azDown[x] === 0) ?? c);
    s.units.push({ id: s.nextId++, kind: "ec2", col });
    ev.push({ t: "asgReplace", col, rule: "asgReplace", tone: "good" });
  }
  for (const c of [0, 1, 2] as Col[]) if (s.azDown[c] > 0) {
    s.azDown[c] -= 1;
    if (s.azDown[c] === 0) {
      ev.push({ t: "azUp", col: c, tone: "good" });
      const pp = primary(s);
      if (pp && pp.col === c && (s.dbState === "down" || s.dbState === "awaiting-promote")) { s.dbState = "ok"; ev.push({ t: "dbUp", col: c, rule: "azBack", tone: "info" }); }
    }
  }
  s.log.push(ev);
  s.turn += 1;
  if (s.sla <= 0) s.phase = "lost";
  else if (s.turn >= m.turns.length) {
    const pp = primary(s);
    if (!pp || s.dbState !== "ok") { s.phase = "lost"; ev.push({ t: "sunrise", rule: "sunriseDown", tone: "bad" }); }
    else s.phase = "won";
  }
  if (s.phase === "plan") {
    s.ap = AP_PER_TURN;
    s.credits += m.income;
    s.threats = targetThreats(m, s, s.turn);
    s.snapshot = JSON.stringify({ ...s, snapshot: null, log: [] });
  } else s.threats = [];
  s.score = score(m, s);
  return { state: s, events: ev };
}

export interface Stars { survive: boolean; clean: boolean; par: boolean; count: number }
// ★ survive · ★ clean: no dropped requests, no lost orders, SLA within 2 pips, queue empty by sunrise · ★ par
export function stars(m: MissionDef, s: State): Stars {
  const survive = s.phase === "won";
  const clean = survive && s.ordersLost === 0 && s.dropped === 0 && s.sla >= m.slaMax - 2 && s.backlog === 0;
  const par = survive && s.spent <= m.par;
  return { survive, clean, par, count: [survive, clean, par].filter(Boolean).length };
}

export function score(m: MissionDef, s: State): number {
  const st = stars(m, s);
  return s.sla * 100 + s.credits * 40 + s.recorded * 5 - s.ordersLost * 25 + st.count * 250;
}
