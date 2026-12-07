// Canvas effects: packets flowing through the architecture, particle bursts, and screen shake.

export interface Pt { x: number; y: number }
interface Packet { path: Pt[]; t: number; speed: number; fate: "ok" | "drop" | "hold"; color: string; delay: number }
interface Particle { x: number; y: number; vx: number; vy: number; life: number; color: string; size: number }

const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export class Fx {
  private ctx: CanvasRenderingContext2D;
  private packets: Packet[] = [];
  private parts: Particle[] = [];
  private raf = 0;
  private last = 0;

  constructor(private canvas: HTMLCanvasElement, private host: HTMLElement) {
    this.ctx = canvas.getContext("2d")!;
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
  }

  resize() {
    const r = this.host.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
    this.canvas.width = Math.round(r.width * dpr); this.canvas.height = Math.round(r.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /** Point at the centre of an element, relative to the host. */
  at(el: Element | null, jitter = 0): Pt | null {
    if (!el) return null;
    const h = this.host.getBoundingClientRect(), r = el.getBoundingClientRect();
    return { x: r.left - h.left + r.width / 2 + (Math.random() - .5) * jitter, y: r.top - h.top + r.height / 2 + (Math.random() - .5) * jitter * .4 };
  }

  packet(raw: Array<Pt | null | undefined>, fate: Packet["fate"], delay: number, color = "#29e0ff") {
    const path = raw.filter((q): q is Pt => !!q);
    if (reduce() || path.length < 2) return;
    this.packets.push({ path, t: 0, speed: 0.9 + Math.random() * 0.3, fate, color, delay });
    this.kick();
  }

  burst(p: Pt, color: string, n = 18, power = 3) {
    if (reduce()) return;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = (0.4 + Math.random()) * power;
      this.parts.push({ x: p.x, y: p.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 1, life: 1, color, size: 2 + Math.random() * 3 });
    }
    this.kick();
  }

  bolt(from: Pt, to: Pt) {
    if (reduce()) return;
    const c = this.ctx;
    let x = from.x, y = from.y;
    c.save(); c.strokeStyle = "#ffffff"; c.shadowColor = "#ff3ea5"; c.shadowBlur = 18; c.lineWidth = 3; c.beginPath(); c.moveTo(x, y);
    const steps = 7;
    for (let i = 1; i <= steps; i++) { x = from.x + (to.x - from.x) * i / steps + (Math.random() - .5) * 26; y = from.y + (to.y - from.y) * i / steps; c.lineTo(x, y); }
    c.stroke(); c.restore();
    setTimeout(() => this.kick(), 120);
  }

  busy() { return this.packets.length > 0; }

  private kick() { if (!this.raf) { this.last = performance.now(); this.raf = requestAnimationFrame(t => this.frame(t)); } }

  private frame(now: number) {
    const dt = Math.min(50, now - this.last) / 16.67; this.last = now;
    const c = this.ctx, w = this.canvas.width, h = this.canvas.height;
    c.clearRect(0, 0, w, h);
    for (let i = this.packets.length - 1; i >= 0; i--) {
      const k = this.packets[i];
      if (k.delay > 0) { k.delay -= dt * 16.67; continue; }
      k.t += 0.018 * k.speed * dt;
      const segs = k.path.length - 1, f = Math.min(k.t, 1) * segs, si = Math.min(Math.floor(f), segs - 1), u = f - si;
      const a = k.path[si], b = k.path[si + 1];
      if (!a || !b) { this.packets.splice(i, 1); continue; }
      let x = a.x + (b.x - a.x) * u, y = a.y + (b.y - a.y) * u, alpha = 1, color = k.color;
      if (k.t >= 1) {
        const o = k.t - 1;
        if (k.fate === "drop") { color = "#ff5a5a"; y += o * o * 900; x += o * 30; alpha = Math.max(0, 1 - o * 2.2); }
        else if (k.fate === "hold") { color = "#ffb000"; alpha = Math.max(0, 1 - o * 3); }
        else { alpha = Math.max(0, 1 - o * 5); }
        if (o > 0.5) { if (k.fate === "drop") this.burst({ x, y }, "#ff5a5a", 4, 1.5); this.packets.splice(i, 1); continue; }
      }
      c.globalAlpha = alpha * 0.35; c.fillStyle = color; c.shadowColor = color; c.shadowBlur = 0;
      const px = a.x + (b.x - a.x) * Math.max(0, u - 0.12), py = a.y + (b.y - a.y) * Math.max(0, u - 0.12);
      c.fillRect(px - 3, py - 3, 6, 6);
      c.globalAlpha = alpha; c.shadowBlur = 12;
      c.fillRect(x - 4, y - 4, 8, 8);
    }
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const p = this.parts[i];
      p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 0.12 * dt; p.life -= 0.025 * dt;
      if (p.life <= 0) { this.parts.splice(i, 1); continue; }
      c.globalAlpha = p.life; c.fillStyle = p.color; c.shadowColor = p.color; c.shadowBlur = 8;
      c.fillRect(p.x, p.y, p.size, p.size);
    }
    c.globalAlpha = 1; c.shadowBlur = 0;
    if (this.packets.length || this.parts.length) this.raf = requestAnimationFrame(t => this.frame(t));
    else { this.raf = 0; c.clearRect(0, 0, w, h); }
  }
}

export function shake(el: HTMLElement) {
  if (reduce()) return;
  el.classList.remove("shake"); void el.offsetWidth; el.classList.add("shake");
}
export function flash(el: HTMLElement) {
  if (reduce()) return;
  el.classList.remove("go"); void el.offsetWidth; el.classList.add("go");
}
export const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, reduce() ? Math.min(ms, 60) : ms));
