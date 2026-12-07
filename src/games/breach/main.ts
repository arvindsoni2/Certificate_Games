import { create, apply, resolve, why, stars, primary, isWeb, AZ, AP_PER_TURN, COST, WEB_CAP, ASG_BURST,
  type State, type MissionDef, type Action, type ActionKind, type Col, type GameEvent, type Threat, type Unit } from "./engine";
import { MISSIONS, STAGE } from "./missions";
import { RULES } from "./rules";
import { SPRITE, ICON } from "./sprites";
import { Fx, shake, flash, sleep, type Pt } from "./fx";
import { sfx, setSound, isOn, resumeIfOn, playTrack, setIntensity, type TrackName } from "../../shared/audio";
import { getRecord, saveRecord } from "../../shared/progress";

// ---------- cards ----------
interface CardDef { type: ActionKind; name: string; desc: string; icon: string; target?: "web" | "data"; isOn?: (s: State) => boolean; tags?: string[]; spec?: string }
const CARDS: CardDef[] = [
  { type: "ec2", name: "EC2 instance", desc: "On-Demand. Serves 3 requests a turn.", icon: ICON.ec2, target: "web", tags: ["Web tier", "Lives in one AZ", "On-Demand"], spec: "An On-Demand EC2 instance in the AZ you pick. It runs until you remove it." },
  { type: "spot", name: "Spot instance", desc: "Same capacity at a deep discount.", icon: ICON.spotCard, target: "web", tags: ["Web tier", "Lives in one AZ", "Spot pricing"], spec: "Spare EC2 capacity at a steep discount. It runs like any other instance." },
  { type: "alb", name: "Load balancer", desc: "Spreads traffic over healthy instances in every AZ.", icon: ICON.alb, isOn: s => s.alb, tags: ["Front door", "Regional", "Health checks"], spec: "An Application Load Balancer in front of the web tier. Without one, DNS points at the first instance you launched." },
  { type: "asg", name: "Auto Scaling", desc: "Adds capacity on surges, replaces lost instances.", icon: ICON.asg, isOn: s => s.asg, tags: ["Web tier", "Spans AZs", "Elastic"], spec: "Puts the web instances in an Auto Scaling group across the AZs. It scales out on surges and keeps the desired count." },
  { type: "direct", name: "Direct writes", desc: "Checkout writes straight to the database.", icon: ICON.direct, isOn: s => s.intake === "direct", tags: ["Order intake", "Synchronous"], spec: "Checkout writes each order to the database in the same request." },
  { type: "sqs", name: "SQS queue", desc: "Orders wait in a queue. Workers pull them.", icon: ICON.sqs, isOn: s => s.intake === "sqs", tags: ["Order intake", "Pull", "Stores messages"], spec: "Checkout drops each order in an SQS queue. Workers pull it, record it, then delete it." },
  { type: "sns", name: "SNS topic", desc: "Pushes each order to the workers.", icon: ICON.sns, isOn: s => s.intake === "sns", tags: ["Order intake", "Push", "Fan-out"], spec: "Checkout publishes each order to an SNS topic, which pushes it to the workers' HTTPS endpoint." },
  { type: "dlq", name: "Dead-letter queue", desc: "Keeps what SNS couldn't deliver.", icon: ICON.dlq, isOn: s => s.dlq, tags: ["SNS add-on", "Catches failures"], spec: "Attaches an SQS dead-letter queue to the SNS subscription." },
  { type: "scaleup", name: "Larger DB class", desc: "Primary takes 4 more writes a turn.", icon: ICON.scaleup, isOn: s => s.writeBonus > 0, tags: ["Database", "Vertical scaling"], spec: "Moves the primary to a larger DB instance class." },
  { type: "multiaz", name: "Multi-AZ", desc: "Adds a standby DB in another AZ.", icon: ICON.multiaz, target: "data", isOn: s => s.units.some(u => u.kind === "standby"), tags: ["Database", "Synchronous", "Second AZ"], spec: "Turns on RDS Multi-AZ: a standby copy of the primary in the AZ you pick." },
  { type: "replica", name: "Read replica", desc: "A copy of the DB in another AZ.", icon: ICON.replica, target: "data", isOn: s => s.units.some(u => u.kind === "replica"), tags: ["Database", "Asynchronous", "Second AZ"], spec: "Creates an RDS read replica of the primary in the AZ you pick." },
  { type: "backups", name: "Automated backups", desc: "Snapshots plus logs for restores.", icon: ICON.backups, isOn: s => s.backups, tags: ["Database", "Snapshots + logs"], spec: "Turns on automated backups: daily snapshots plus transaction logs within the retention period." },
  { type: "promote", name: "Promote replica", desc: "Make the replica the primary.", icon: ICON.promote, tags: ["Database", "Manual step"], spec: "Promotes the read replica to a standalone primary." },
  { type: "restore", name: "Point-in-time restore", desc: "New DB instance from backups.", icon: ICON.restore, tags: ["Database", "New instance"], spec: "Restores the database to a point in time as a new DB instance in a healthy AZ." },
  { type: "rebuild", name: "Rebuild empty DB", desc: "Start again with no data.", icon: ICON.rebuild, tags: ["Database", "Starts empty"], spec: "Replaces the database with a new, empty one." }
];

// ---------- dom ----------
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const board = $("board"), wrap = $("board-wrap"), cardsEl = $("cards"), hint = $("hint"), meters = $("meters"),
  tele = $("telegraph"), rulings = $("rulings"), modal = $("modal"), modalBox = $("modal-box"),
  endBtn = $<HTMLButtonElement>("end"), rollBtn = $<HTMLButtonElement>("rollback"), soundBtn = $<HTMLButtonElement>("sound");
const detail = $("detail"), turnLogEl = $("turnlog");
const fx = new Fx($<HTMLCanvasElement>("fx"), wrap);
const esc = (t: string) => t.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

// ---------- state ----------
const params = new URLSearchParams(location.search);
let m: MissionDef = MISSIONS[0];
let s: State = create(m, 1);
let pending: CardDef | null = null; // card waiting for a target cell
let selUnit: number | null = null;
let busy = false;
let spawned = new Set<number>();
let firedRules: string[] = [];
let focus: CardDef | null = null; // card whose details are open
let turnLog: string[] = [];

// ---------- render ----------
function render() {
  $("mission-title").textContent = `${MISSIONS.indexOf(m) + 1}. ${m.title}`;
  renderMeters();
  renderTelegraph();
  renderBoard();
  renderCards();
  renderDetail();
  renderTurnLog();
  endBtn.disabled = busy || s.phase !== "plan";
  endBtn.classList.toggle("ready", !busy && s.phase === "plan" && s.ap === 0);
  rollBtn.disabled = busy || s.rollbackUsed || s.phase !== "plan";
  rollBtn.textContent = s.rollbackUsed ? "↺ USED" : "↺ ROLLBACK";
}

function renderMeters(breakFrom?: number) {
  const pips = Array.from({ length: m.slaMax }, (_, i) => {
    const off = i >= s.sla;
    const breaking = breakFrom !== undefined && i >= s.sla && i < breakFrom;
    return `<i class="pip ${off ? "off" : ""} ${breaking ? "breaking" : ""}"></i>`;
  }).join("");
  const ap = Array.from({ length: AP_PER_TURN }, (_, i) => `<i class="${i < s.ap ? "full" : ""}"></i>`).join("");
  meters.innerHTML = `
    <div class="meter ${s.sla <= 3 ? "bad" : ""}"><span class="k">SLA</span><div class="pips" role="img" aria-label="SLA ${s.sla} of ${m.slaMax}">${pips}</div></div>
    <div class="meter"><span class="k">CREDITS</span><span class="v" style="color:var(--yellow)">${s.credits}</span></div>
    <div class="meter"><span class="k">ACTIONS</span><div class="ap" role="img" aria-label="${s.ap} actions left">${ap}</div></div>
    <div class="meter ${s.ordersLost ? "bad" : ""}"><span class="k">LOST</span><span class="v">${s.ordersLost}</span></div>
    <div class="meter"><span class="k">TURN</span><span class="v">${Math.min(s.turn + 1, m.turns.length)}/${m.turns.length}</span></div>`;
}

function threatText(t: Threat): string {
  switch (t.kind) {
    case "surge": return `Traffic surge ×${t.mult}`;
    case "az": return `${AZ[t.col]} goes offline for ${t.turns} turn${t.turns > 1 ? "s" : ""}`;
    case "spot": return "Spot capacity reclaimed (2-minute warning)";
    case "fail": return `An instance in ${AZ[t.col]} fails`;
    case "crash": return "Bad release crashes the order processor";
    case "corrupt": return "Schema migration corrupts the database";
  }
}

function forecast(st: State = s): { demand: number; cap: number } {
  const mult = Math.max(1, ...st.threats.map(t => t.kind === "surge" ? t.mult : 1));
  const demand = Math.round(m.baseDemand * mult);
  const healthy = st.units.filter(u => isWeb(u) && st.azDown[u.col] === 0);
  let cap = st.alb ? healthy.length * WEB_CAP : (healthy.length ? WEB_CAP : 0);
  if (mult > 1 && st.asg && st.alb) cap += new Set(healthy.map(u => u.col)).size * ASG_BURST;
  return { demand, cap };
}

// Plain-language summary of a state, used to preview what a card changes.
function summary(st: State): Record<string, string> {
  const p = primary(st), sb = st.units.find(u => u.kind === "standby"), rp = st.units.find(u => u.kind === "replica");
  const f = forecast(st);
  const web = st.units.filter(isWeb);
  return {
    "Capacity next turn": `${f.cap} (demand ${f.demand})`,
    "Web instances": web.length ? web.map(u => `${u.kind === "spot" ? "Spot" : "EC2"} ${AZ[u.col]}`).join(", ") : "none",
    "Front door": st.alb ? "load balancer" : "DNS to one instance",
    "Auto Scaling": st.asg ? "on" : "off",
    "Order intake": { direct: "direct writes", sqs: "SQS queue", sns: st.dlq ? "SNS + dead-letter queue" : "SNS topic" }[st.intake],
    "Writes per turn": String(m.writeCap + st.writeBonus),
    "Database": !p ? "none" : `${st.dbState === "ok" ? "" : st.dbState === "corrupt" ? "corrupt, " : "down, "}primary ${AZ[p.col]}${sb ? `, standby ${AZ[sb.col]}` : ""}${rp ? `, replica ${AZ[rp.col]}` : ""}`,
    "Backups": st.backups ? "on" : "off"
  };
}

function previewLines(cd: CardDef): { lines: string[]; where?: Col } {
  let a: Action = { type: cd.type } as Action, where: Col | undefined;
  if (cd.target) {
    where = ([0, 1, 2] as Col[]).find(c => !why(m, s, { type: cd.type, col: c } as Action));
    if (where === undefined) return { lines: [] };
    a = { type: cd.type, col: where } as Action;
  }
  let after: State;
  try { after = apply(m, s, a); } catch { return { lines: [] }; }
  const b = summary(s), c = summary(after);
  const lines = Object.keys(b).filter(k => b[k] !== c[k]).map(k => `${k}: <s>${esc(b[k])}</s> → <b>${esc(c[k])}</b>`);
  return { lines, where };
}

function renderDetail() {
  if (!focus || busy || s.phase !== "plan") { detail.hidden = true; return; }
  const cd = focus;
  const reason = cardReason(cd);
  const cost = (COST as Record<string, number>)[cd.type] ?? 0;
  const on = cd.isOn?.(s);
  const pv = reason ? { lines: [] as string[] } : previewLines(cd);
  const action = reason
    ? `<p class="why-not">${esc(reason)}</p>`
    : cd.target
      ? `<p class="go-hint">Tap a glowing <b>${cd.target === "web" ? "WEB" : "DATA"}</b> cell to choose the AZ.</p>`
      : `<button class="btn" id="play">PLAY · ${cost}¢</button>`;
  detail.innerHTML = `
    <div class="d-head"><span class="ci">${cd.icon}</span><span class="d-name">${esc(cd.name)}</span>
      <span class="d-cost pixel">${on ? "ON" : `${cost}¢ + 1 ACTION`}</span>
      <button class="d-close" id="d-close" aria-label="Close details">✕</button></div>
    <div class="d-tags">${(cd.tags ?? []).map(t => `<i>${esc(t)}</i>`).join("")}</div>
    <p class="d-spec">${esc(cd.spec ?? cd.desc)}</p>
    ${pv.lines.length ? `<div class="d-preview"><span class="pixel">IF YOU PLAY IT${pv.where !== undefined ? ` (e.g. ${AZ[pv.where]})` : ""}</span>${pv.lines.map(l => `<div>${l}</div>`).join("")}</div>` : ""}
    <div class="d-actions">${action}</div>`;
  detail.hidden = false;
  $("d-close").onclick = () => { focus = null; pending = null; render(); };
  const play = document.getElementById("play");
  if (play) play.onclick = () => { const c = focus!; focus = null; act({ type: c.type } as Action, c.name, undefined, cost); };
}

function renderTurnLog() {
  turnLogEl.innerHTML = turnLog.length ? `<span class="pixel">THIS TURN</span> ${turnLog.map(esc).join(" · ")}` : "";
}

function renderTelegraph() {
  if (s.phase !== "plan") { tele.innerHTML = `<div class="head"><span>NIGHT OVER</span></div>`; return; }
  const f = forecast();
  const items = s.threats.length
    ? s.threats.map(t => `<span class="threat">${ICON[t.kind]}${esc(threatText(t))}</span>`).join("")
    : `<span class="threat calm">${ICON.calm}Quiet turn. Use it to get ready.</span>`;
  tele.innerHTML = `<div class="head"><span>NEXT · TURN ${s.turn + 1}/${m.turns.length}</span><span style="color:${f.cap < f.demand ? "var(--red)" : "var(--green)"}">DEMAND ${f.demand} · CAPACITY ${f.cap}</span></div><div class="threats">${items}</div>`;
}

function unitHTML(u: Unit): string {
  const p = primary(s);
  let svg = "", lbl = "";
  if (u.kind === "ec2") { svg = SPRITE.ec2(); lbl = "EC2"; }
  else if (u.kind === "spot") { svg = SPRITE.spot(); lbl = "SPOT"; }
  else if (u.kind === "rds") { svg = SPRITE.db(s.dbState === "ok" ? "#ffe14d" : "#ff5a5a"); lbl = "PRIMARY"; }
  else if (u.kind === "standby") { svg = SPRITE.db("#ffe14d", true); lbl = "STANDBY"; }
  else { svg = SPRITE.db("#c9c2e8", true); lbl = "REPLICA"; }
  const threatened = s.phase === "plan" && s.threats.some(t =>
    (t.kind === "az" && t.col === u.col) || (t.kind === "spot" && u.kind === "spot") || (t.kind === "fail" && t.col === u.col && isWeb(u)) || (t.kind === "corrupt" && u.kind !== "ec2" && u.kind !== "spot"));
  const offline = s.azDown[u.col] > 0;
  const badge = u.kind === "rds" && s.dbState !== "ok" ? `<span class="badge">${s.dbState === "corrupt" ? "BAD DATA" : "DOWN"}</span>` : u.kind === "spot" && threatened ? `<span class="badge">2:00</span>` : "";
  const cls = ["unit", selUnit === u.id ? "sel" : "", spawned.has(u.id) ? "spawn" : "", threatened ? "threatened" : "", offline ? "dead" : ""].join(" ");
  return `<button class="${cls}" data-unit="${u.id}" data-kind="${u.kind}" aria-label="${lbl} in ${AZ[u.col]}${u === p ? ", primary" : ""}">${svg}<span class="lbl">${lbl}</span>${badge}</button>`;
}

function renderBoard() {
  const tgtCols = targetCols();
  let h = "";
  for (const c of [0, 1, 2] as Col[]) h += `<div class="azlabel" style="grid-column:${c + 1};grid-row:1">${AZ[c]}</div>`;
  const surge = s.threats.find(t => t.kind === "surge") as { mult: number } | undefined;
  const fans = Array.from({ length: surge ? 24 : 14 }, (_, i) => SPRITE.fan(["#29e0ff", "#ff3ea5", "#ffe14d", "#8cff66"][i % 4])).join("");
  h += `<div class="lane users ${surge && s.phase === "plan" ? "surge" : ""}" id="users" style="grid-row:2"><span class="tag">USERS</span>${fans}${surge && s.phase === "plan" ? `<span class="mult">×${surge.mult}</span>` : ""}</div>`;
  h += `<div class="lane front" style="grid-row:3"><span class="tag">FRONT<br>DOOR</span>${s.alb ? `<div class="alb" id="alb">LOAD BALANCER</div>` : `<span class="dns" id="dns">DNS → first instance only</span>`}</div>`;
  for (const c of [0, 1, 2] as Col[]) {
    const units = s.units.filter(u => isWeb(u) && u.col === c);
    const tg = pending?.target === "web" || selUnit !== null ? tgtCols.includes(c) : false;
    h += `<div class="cell web ${tg ? "target" : ""} ${s.azDown[c] ? "down" : ""}" data-row="web" data-col="${c}" style="grid-column:${c + 1};grid-row:4"><span class="rowtag">WEB</span>${units.map(unitHTML).join("")}</div>`;
  }
  const pct = Math.min(100, (s.backlog / 16) * 100);
  const crashing = s.phase === "plan" && s.threats.some(t => t.kind === "crash");
  const iname = { direct: "DIRECT WRITES", sqs: `SQS QUEUE · ${s.backlog}`, sns: s.dlq ? `SNS + DLQ · ${s.backlog}` : "SNS TOPIC" }[s.intake];
  h += `<div class="lane intake ${s.intake} ${crashing ? "crashing" : ""}" style="grid-row:5"><span class="tag">ORDER<br>INTAKE</span><div class="pipe" id="pipe"><div class="fill" style="width:${s.intake === "direct" ? 0 : pct}%"></div><span class="name">${iname}</span></div></div>`;
  for (const c of [0, 1, 2] as Col[]) {
    const units = s.units.filter(u => !isWeb(u) && u.col === c);
    const tg = pending?.target === "data" && tgtCols.includes(c);
    h += `<div class="cell data ${tg ? "target" : ""} ${s.azDown[c] ? "down" : ""}" data-row="data" data-col="${c}" style="grid-column:${c + 1};grid-row:6"><span class="rowtag">DATA</span>${units.map(unitHTML).join("")}</div>`;
  }
  for (const c of [0, 1, 2] as Col[]) {
    const danger = s.phase === "plan" && s.threats.find(t => t.kind === "az" && t.col === c);
    for (const row of [4, 6]) {
      const label = row === 4 ? `<span class="why">${s.azDown[c] > 0 ? `OFFLINE · ${s.azDown[c]}` : "⚡ NEXT TURN"}</span>` : "";
      if (s.azDown[c] > 0) h += `<div class="azcol offline" style="grid-column:${c + 1};grid-row:${row}">${label}</div>`;
      else if (danger) h += `<div class="azcol danger" style="grid-column:${c + 1};grid-row:${row}">${label}</div>`;
    }
  }
  if (s.phase === "plan" && s.threats.some(t => t.kind === "corrupt")) h += `<div class="rowwarn" style="grid-row:6"><span>BAD MIGRATION NEXT TURN</span></div>`;
  board.innerHTML = h;
}

function targetCols(): Col[] {
  const cols: Col[] = [];
  for (const c of [0, 1, 2] as Col[]) {
    if (pending?.target) { if (!why(m, s, { type: pending.type, col: c } as Action)) cols.push(c); }
    else if (selUnit !== null) { if (!why(m, s, { type: "move", unit: selUnit, col: c })) cols.push(c); }
  }
  return cols;
}

function cardReason(cd: CardDef): string | null {
  if (cd.target) {
    const any = ([0, 1, 2] as Col[]).some(c => !why(m, s, { type: cd.type, col: c } as Action));
    return any ? null : why(m, s, { type: cd.type, col: 0 } as Action) ?? why(m, s, { type: cd.type, col: 1 } as Action);
  }
  return why(m, s, { type: cd.type } as Action);
}

function renderCards() {
  const list = CARDS.filter(c => m.allow.includes(c.type));
  cardsEl.innerHTML = list.map(cd => {
    const reason = cardReason(cd);
    const on = cd.isOn?.(s);
    const cost = (COST as Record<string, number>)[cd.type];
    return `<button class="card ${pending?.type === cd.type ? "on" : ""} ${on ? "active-state" : ""}" data-card="${cd.type}" aria-disabled="${!!reason || busy}" title="${esc(reason ?? cd.desc)}">
      <span class="ci">${cd.icon}</span><span class="cc">${on ? "ON" : cost ? cost + "¢" : "0¢"}</span>
      <span class="cn">${esc(cd.name)}</span><span class="cd">${esc(cd.desc)}</span></button>`;
  }).join("");
  if (!busy && s.phase === "plan" && !pending && selUnit === null) {
    hint.innerHTML = s.turn === 0 && MISSIONS.indexOf(m) === 0 && s.ap === AP_PER_TURN
      ? "Read the threat at the top. Tap a card to see what it does and what it changes, then play it. Press <b>EXECUTE</b> when you're ready."
      : `<b>${s.ap}</b> action${s.ap === 1 ? "" : "s"} left. Tap a card for details, or an instance to move it.`;
  }
}

// ---------- input ----------
cardsEl.addEventListener("click", e => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("[data-card]");
  if (!b || busy) return;
  resumeIfOn();
  const cd = CARDS.find(c => c.type === b.dataset.card)!;
  selUnit = null;
  if (focus?.type === cd.type) { focus = null; pending = null; render(); return; }
  focus = cd;
  const reason = cardReason(cd);
  pending = cd.target && !reason ? cd : null;
  sfx(reason ? "error" : "card");
  render();
  hint.textContent = "";
  if (pending) setTimeout(revealTargets, 90);
});

// Scroll so the glowing target cells sit above the dock (which grows when details are open).
function revealTargets() {
  const cells = [...board.querySelectorAll<HTMLElement>(".cell.target")];
  if (!cells.length) return;
  const dockTop = $("dock").getBoundingClientRect().top;
  const r = cells[0].getBoundingClientRect();
  if (r.bottom > dockTop - 8 || r.top < 0) window.scrollBy({ top: r.bottom - dockTop + 16, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

board.addEventListener("click", e => {
  if (busy || s.phase !== "plan") return;
  const t = e.target as HTMLElement;
  const unitEl = t.closest<HTMLElement>("[data-unit]");
  const cell = t.closest<HTMLElement>(".cell");
  if (pending && cell) {
    const col = Number(cell.dataset.col) as Col;
    if (cell.dataset.row !== pending.target) return;
    const a = { type: pending.type, col } as Action;
    const r = why(m, s, a);
    if (r) { hint.textContent = r; sfx("error"); return; }
    const name = pending.name; const cost = (COST as Record<string, number>)[pending.type] ?? 0; pending = null; focus = null;
    act(a, name, col, cost);
    return;
  }
  if (unitEl) {
    const id = Number(unitEl.dataset.unit);
    const u = s.units.find(x => x.id === id);
    if (!u) return;
    if (!isWeb(u)) { hint.textContent = u.kind === "rds" ? "The primary database. Protect it with the data cards." : u.kind === "standby" ? "A synchronous standby. RDS fails over to it automatically." : "An asynchronous read replica."; return; }
    selUnit = selUnit === id ? null : id; pending = null; focus = null; sfx("blip");
    render();
    if (selUnit !== null) hint.innerHTML = `Tap another AZ's web cell to <b>move</b> it (1 action), or <button class="btn ghost" id="rm" style="min-height:32px;padding:4px 10px;font-size:11px">REMOVE · REFUND HALF</button>`;
    return;
  }
  if (selUnit !== null && cell && cell.dataset.row === "web") {
    const col = Number(cell.dataset.col) as Col;
    const a: Action = { type: "move", unit: selUnit, col };
    const r = why(m, s, a);
    if (r) { hint.textContent = r; sfx("error"); return; }
    selUnit = null; act(a, "Move", col);
  }
});

hint.addEventListener("click", e => {
  if ((e.target as HTMLElement).id === "rm" && selUnit !== null) { const id = selUnit; selUnit = null; act({ type: "remove", unit: id }, "Remove"); }
});

function act(a: Action, label: string, col?: Col, cost = 0) {
  const before = new Set(s.units.map(u => u.id));
  try { s = apply(m, s, a); } catch (err) { hint.textContent = (err as Error).message; sfx("error"); return; }
  spawned = new Set(s.units.filter(u => !before.has(u.id)).map(u => u.id));
  turnLog.push(`${label}${col !== undefined ? ` ${AZ[col]}` : ""}${cost ? ` −${cost}¢` : ""}`);
  sfx(a.type === "remove" ? "drop" : "place");
  render();
  hint.innerHTML = `${esc(label)}${col !== undefined ? ` (${AZ[col]})` : ""} · <b>${s.ap}</b> action${s.ap === 1 ? "" : "s"} left.`;
  const last = s.log[s.log.length - 1];
  if ((a.type === "promote" || a.type === "restore" || a.type === "rebuild" || a.type === "scaleup") && last) showRulings(last, true);
  spawned.clear();
}

rollBtn.addEventListener("click", () => {
  if (busy) return;
  try { s = apply(m, s, { type: "rollback" }); sfx("zap"); pending = null; selUnit = null; focus = null; turnLog = []; render(); hint.textContent = "Rolled back to the start of this turn. You get one rollback per mission."; }
  catch (err) { hint.textContent = (err as Error).message; sfx("error"); }
});

endBtn.addEventListener("click", () => { resumeIfOn(); void execute(); });

function updateSoundBtn() {
  soundBtn.innerHTML = isOn() ? ICON.soundOn : ICON.soundOff;
  soundBtn.setAttribute("aria-pressed", String(isOn()));
  soundBtn.setAttribute("aria-label", isOn() ? "Turn sound off" : "Turn sound on");
}
soundBtn.addEventListener("click", () => { setSound(!isOn()); updateSoundBtn(); });

// ---------- resolution ----------
function callout(text: string, tone: "good" | "bad" | "" = "") {
  const c = $("callout");
  c.textContent = text; c.className = `callout pixel show ${tone}`;
  setTimeout(() => c.classList.remove("show"), 900);
}
const unitEl = (id: number) => board.querySelector(`[data-unit="${id}"]`);
const colEl = (row: "web" | "data", c: number) => board.querySelector(`.cell.${row}[data-col="${c}"]`);

async function execute() {
  if (busy || s.phase !== "plan") return;
  busy = true; pending = null; selUnit = null; focus = null; $("sheet").hidden = true;
  setIntensity(2);
  render();
  const before = s;
  const res = resolve(m, s);
  const ev = res.events;
  const oldIds = new Set(before.units.map(u => u.id));

  // Phase A: threats land on the old board
  for (const e of ev) {
    if (e.t === "surge") { callout(`SURGE ×${e.n}`); sfx("alarm"); await sleep(650); }
    if (e.t === "azDown") {
      const top = fx.at(board.querySelector(`.azlabel:nth-child(${(e.col ?? 0) + 1})`)), bottom = fx.at(colEl("data", e.col ?? 0));
      if (top && bottom) { fx.bolt(top, bottom); fx.bolt({ x: top.x - 10, y: top.y }, bottom); }
      flash($("flash")); shake(board); sfx("zap"); callout(`${AZ[e.col ?? 0]} OFFLINE`, "bad");
      before.units.filter(u => u.col === e.col).forEach(u => { const el = unitEl(u.id); if (el) { el.classList.add("dying"); const p = fx.at(el); if (p) fx.burst(p, "#ff3ea5", 14); } });
      await sleep(800);
    }
    if (e.t === "reclaim" && e.unit) { const el = unitEl(e.unit); if (el) { el.classList.add("dying"); const p = fx.at(el); if (p) fx.burst(p, "#ffb000", 16); } sfx("drop"); callout("SPOT RECLAIMED", "bad"); await sleep(500); }
    if (e.t === "fail" && e.unit) { const el = unitEl(e.unit); if (el) { el.classList.add("dying"); const p = fx.at(el); if (p) fx.burst(p, "#ff5a5a", 22, 4); } sfx("boom"); shake(board); callout("INSTANCE DOWN", "bad"); await sleep(600); }
    if (e.t === "crash") { sfx("error"); callout("PROCESSOR CRASHED", "bad"); shake(board); await sleep(600); }
    if (e.t === "corrupt") { const p = primary(before); const el = p ? unitEl(p.id) : null; const pt = fx.at(el); if (pt) fx.burst(pt, "#ff3ea5", 26, 4); sfx("zap"); callout("DATA CORRUPTED", "bad"); shake(board); await sleep(700); }
    if (e.t === "failover") { callout("AUTO FAILOVER", "good"); sfx("power"); await sleep(500); }
    if (e.t === "dbDown") { sfx("error"); callout("DATABASE DOWN", "bad"); await sleep(500); }
  }

  // Phase B: new board, new units pop in
  const slaBefore = s.sla;
  s = res.state;
  spawned = new Set(s.units.filter(u => !oldIds.has(u.id)).map(u => u.id));
  render();
  if (spawned.size) { sfx("power"); spawned.forEach(id => { const p = fx.at(unitEl(id)); if (p) fx.burst(p, "#8cff66", 12, 2); }); }
  spawned.clear();
  await sleep(350);

  // Phase C: traffic
  const tr = ev.find(e => e.t === "traffic");
  if (tr?.text) {
    const [served, demand] = tr.text.split("/").map(Number);
    const lost = ev.filter(e => e.t === "lost").reduce((n, e) => n + (e.n ?? 0), 0);
    const queued = ev.some(e => e.t === "queue" && (e.n ?? 0) > 0);
    playTraffic(served, demand, lost, queued);
    await sleep(1500);
    if (demand > served) { callout(`${demand - served} DROPPED`, "bad"); sfx("drop"); }
    else if (lost) { callout(`${lost} ORDERS LOST`, "bad"); sfx("drop"); }
    else callout("ALL SERVED", "good");
    await sleep(700);
  }

  renderMeters(slaBefore);
  if (s.sla < slaBefore) { sfx("boom"); shake(board); }
  showRulings(ev, false);
  turnLog = [];
  setIntensity(calmLevel());
  busy = false;
  render();
  if (s.phase !== "plan") { await sleep(700); endMission(); }
  else { sfx("blip"); hint.innerHTML = `Turn ${s.turn + 1}. <b>+${m.income}¢</b> credits. Check the next threat.`; }
}

function playTraffic(served: number, demand: number, lost: number, queued: boolean) {
  const users = $("users");
  const front = board.querySelector("#alb") ?? board.querySelector("#dns");
  const webs = [...board.querySelectorAll<HTMLElement>('.cell.web:not(.down) [data-kind="ec2"], .cell.web:not(.down) [data-kind="spot"]')];
  const entry = s.alb ? null : webs[0];
  const pipe = board.querySelector("#pipe");
  const p = primary(s);
  const db = p && s.azDown[p.col] === 0 && s.dbState === "ok" ? unitEl(p.id) : null;
  const scale = 3;
  for (let i = 0; i < demand * scale; i++) {
    const start = fx.at(users, 300) as Pt;
    const f = fx.at(entry ?? front, 60);
    const delay = i * (1300 / (demand * scale));
    if (i >= served * scale) { if (f) fx.packet([start, f], "drop", delay, "#29e0ff"); continue; }
    const w = fx.at(webs[i % Math.max(1, webs.length)], 8);
    const k = fx.at(pipe, 80);
    const path = [start, f, w, k].filter(Boolean) as Pt[];
    if (i < lost * scale) { fx.packet(path, "drop", delay, "#ff3ea5"); continue; }
    const d = fx.at(db, 6);
    if (d && !(queued && i % 2)) fx.packet([...path, d], "ok", delay, "#29e0ff");
    else fx.packet(path, "hold", delay, "#29e0ff");
  }
}

function showRulings(ev: GameEvent[], append: boolean) {
  const seen = new Set<string>();
  const items = ev.filter(e => e.rule && RULES[e.rule] && !seen.has(e.rule) && seen.add(e.rule));
  if (!items.length) return;
  const html = items.map(e => {
    const r = RULES[e.rule!];
    if (!firedRules.includes(e.rule!)) firedRules.push(e.rule!);
    return `<div class="rule ${e.tone === "bad" ? "bad" : e.tone === "good" ? "good" : ""}"><span class="rt">${esc(r.title)}</span><span class="rx">${esc(r.text)}</span>
      <span class="rm"><span>TASK ${r.task}</span><a href="${r.doc}" target="_blank" rel="noopener">AWS DOCS ↗</a></span></div>`;
  }).join("");
  const head = `<h2 class="pixel">RULINGS · TURN ${s.turn}</h2>`;
  if (append) rulings.insertAdjacentHTML("beforeend", html);
  else rulings.innerHTML = head + html;
  if (matchMedia("(max-width: 899px)").matches) {
    const sheet = $("sheet");
    sheet.innerHTML = `<div class="sheet-box"><div class="sheet-head pixel"><span>${append ? "RULING" : `WHAT HAPPENED · TURN ${s.turn}`}</span><button class="btn cyan" id="sheet-ok">GOT IT</button></div><div class="sheet-list">${html}</div></div>`;
    sheet.hidden = false;
    $("sheet-ok").onclick = () => { sheet.hidden = true; };
  }
}

// ---------- missions and modals ----------
function openModal(html: string) { modalBox.innerHTML = html; modal.hidden = false; (modalBox.querySelector("button, a") as HTMLElement | null)?.focus(); }
function closeModal() { modal.hidden = true; }

function unlocked(i: number) { return i === 0 || getRecord(MISSIONS[i - 1].id).stars > 0 || params.has("all"); }

function calmLevel(): 0 | 1 | 2 { return s.sla <= 3 ? 2 : s.threats.length ? 1 : 0; }

function stageSelect() {
  playTrack("menu"); setIntensity(1);
  const list = MISSIONS.map((mm, i) => {
    const r = getRecord(mm.id), ok = unlocked(i);
    return `<button class="mission-btn" data-m="${i}" ${ok ? "" : "disabled"}><span class="mt">${i + 1}. ${esc(mm.title)}</span><span class="ms">${"★".repeat(r.stars)}${"☆".repeat(3 - r.stars)}</span><span class="mk">${esc(mm.task)}${ok ? (r.best ? ` · best ${r.best}` : "") : " · clear the previous mission"}</span></button>`;
  }).join("");
  openModal(`<span class="kick">${STAGE.exam} · ${esc(STAGE.domain)} · ${STAGE.weight} OF THE EXAM</span>
    <h2 id="modal-title">BREACH</h2>
    <p>Every incident is shown one turn before it hits. Spend your credits and actions to make sure the architecture survives it. Each outcome follows a real AWS rule.</p>
    <div class="mission-list">${list}</div>
    <div class="modal-actions"><a class="btn ghost" href="/">◂ HALL</a></div>`);
  modalBox.querySelectorAll<HTMLButtonElement>("[data-m]").forEach(b => b.onclick = () => { sfx("coin"); briefing(Number(b.dataset.m)); });
}

function briefing(i: number) {
  m = MISSIONS[i];
  playTrack(m.id as TrackName); setIntensity(1);
  openModal(`<span class="kick">MISSION ${i + 1} · ${esc(m.task.toUpperCase())}</span>
    <h2 id="modal-title">${esc(m.title)}</h2>
    <p>${esc(m.brief)}</p>
    <ul class="objectives">
      <li><span class="s">★</span><span>Survive ${m.turns.length} turns with SLA above zero${m.id === "failover" ? " and a working database at sunrise" : ""}.</span></li>
      <li><span class="s">★</span><span>Keep it clean: no dropped requests, no lost orders, SLA down no more than 2${m.id === "write-storm" ? ", queue empty by sunrise" : ""}.</span></li>
      <li><span class="s">★</span><span>Spend ${m.par} credits or fewer (the most cost-effective answer).</span></li>
    </ul>
    <p class="pixel" style="font-size:11px;color:var(--ink-dim)">${m.start}¢ TO START · +${m.income}¢ EACH TURN · ${AP_PER_TURN} ACTIONS A TURN</p>
    <div class="modal-actions"><button class="btn ghost" id="b-back">MISSIONS</button><button class="btn" id="b-go">PRESS START</button></div>`);
  $("b-back").onclick = stageSelect;
  $("b-go").onclick = () => { sfx("coin"); start(); };
}

function start() {
  closeModal();
  s = create(m, Number(params.get("seed")) || Math.floor(Math.random() * 9999) + 1);
  firedRules = []; turnLog = []; focus = null; pending = null;
  setIntensity(calmLevel());
  rulings.innerHTML = `<h2 class="pixel">RULINGS</h2><p class="empty">When something happens, the rule behind it shows up here.</p>`;
  render();
}

function endMission() {
  $("sheet").hidden = true;
  const st = stars(m, s);
  const rec = saveRecord(m.id, st.count, s.score);
  const i = MISSIONS.indexOf(m);
  playTrack("debrief"); setIntensity(0);
  sfx(s.phase === "won" ? "win" : "lose");
  const star = (on: boolean) => on ? "<b>★</b>" : "☆";
  const deb = firedRules.map(k => { const r = RULES[k]; return `<div class="rule"><span class="rt">${esc(r.title)}</span><span class="rx">${esc(r.text)}</span><span class="rm"><span>TASK ${r.task}</span><a href="${r.doc}" target="_blank" rel="noopener">AWS DOCS ↗</a></span></div>`; }).join("");
  const next = i + 1 < MISSIONS.length && unlocked(i + 1);
  openModal(`<span class="kick">${s.phase === "won" ? "MISSION COMPLETE" : "SLA BREACHED"}</span>
    <h2 id="modal-title">${esc(m.title)}</h2>
    <div class="bigstars" role="img" aria-label="${st.count} of 3 stars">${star(st.survive)}${star(st.clean)}${star(st.par)}</div>
    <ul class="objectives">
      <li class="${st.survive ? "" : "miss"}"><span class="s">★</span><span>Survived${s.phase === "won" ? "" : " — not this time"}</span></li>
      <li class="${st.clean ? "" : "miss"}"><span class="s">★</span><span>Clean: ${s.dropped} dropped, ${s.ordersLost} lost, SLA ${s.sla}/${m.slaMax}${s.backlog ? `, ${s.backlog} still queued` : ""}</span></li>
      <li class="${st.par ? "" : "miss"}"><span class="s">★</span><span>Spent ${s.spent}¢ (par ${m.par}¢)</span></li>
    </ul>
    <div class="score-line"><span>SCORE ${s.score}</span><span>BEST ${rec.best}</span></div>
    <details open><summary class="pixel" style="font-size:11px;color:var(--cyan);cursor:pointer">RULES YOU MET</summary><div class="debrief">${deb || "<p>None this time.</p>"}</div></details>
    <div class="modal-actions"><button class="btn ghost" id="b-list">MISSIONS</button><button class="btn ghost" id="b-retry">RETRY</button>${next ? `<button class="btn" id="b-next">NEXT ▸</button>` : ""}</div>`);
  $("b-list").onclick = stageSelect;
  $("b-retry").onclick = () => briefing(i);
  if (next) $("b-next").onclick = () => briefing(i + 1);
}

// Keep the mobile sheet above the dock so EXECUTE stays reachable.
new ResizeObserver(() => document.documentElement.style.setProperty("--dock-h", $("dock").offsetHeight + "px")).observe($("dock"));

// ---------- boot ----------
updateSoundBtn();
render();
const qm = params.get("m");
if (qm !== null && MISSIONS[Number(qm)]) briefing(Number(qm)); else stageSelect();

// For tests and agents: read-only view of the game.
(window as unknown as { breach: object }).breach = { get state() { return s; }, get mission() { return m.id; } };
