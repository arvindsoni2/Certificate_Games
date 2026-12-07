// Chiptune effects and a short music loop, synthesised with WebAudio (no audio files).
// Muted by default; the player turns sound on.
import { getFlag, setFlag } from "./progress";

type Sfx = "blip" | "place" | "error" | "alarm" | "boom" | "power" | "win" | "lose" | "coin" | "zap" | "drop";

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let musicTimer: number | null = null;
let on = getFlag("sound");

function ensure() {
  if (!ctx) {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.18;
    master.connect(ctx.destination);
  }
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

function tone(freq: number, dur: number, type: OscillatorType = "square", when = 0, vol = 1, slideTo?: number) {
  const c = ensure(); if (!c || !master) return;
  const t = c.currentTime + when;
  const o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.02);
}

function noise(dur: number, vol = 0.8, when = 0) {
  const c = ensure(); if (!c || !master) return;
  const len = Math.floor(c.sampleRate * dur);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = c.createBufferSource(), g = c.createGain();
  src.buffer = buf; g.gain.value = vol;
  src.connect(g); g.connect(master); src.start(c.currentTime + when);
}

export function sfx(name: Sfx) {
  if (!on) return;
  switch (name) {
    case "blip": tone(880, 0.06); break;
    case "coin": tone(988, 0.08); tone(1319, 0.18, "square", 0.08); break;
    case "place": tone(523, 0.07); tone(784, 0.1, "square", 0.06); break;
    case "error": tone(196, 0.18, "sawtooth", 0, 0.7, 98); break;
    case "alarm": tone(880, 0.12, "square", 0, 0.6); tone(660, 0.12, "square", 0.14, 0.6); tone(880, 0.12, "square", 0.28, 0.6); break;
    case "boom": noise(0.45, 0.9); tone(120, 0.4, "triangle", 0, 0.9, 40); break;
    case "zap": tone(1400, 0.15, "sawtooth", 0, 0.5, 200); noise(0.12, 0.4); break;
    case "power": [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.09, "square", i * 0.06)); break;
    case "drop": tone(440, 0.12, "triangle", 0, 0.5, 110); break;
    case "win": [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, 0.14, "square", i * 0.11)); break;
    case "lose": [392, 330, 262, 196].forEach((f, i) => tone(f, 0.22, "triangle", i * 0.18)); break;
  }
}

// 8-bar loop: bass + arpeggio.
const BASS = [110, 110, 131, 98];
const ARP = [[440, 523, 659], [440, 523, 659], [523, 659, 784], [392, 494, 587]];
function startMusic() {
  if (musicTimer !== null || !on) return;
  let step = 0;
  const tick = () => {
    const bar = Math.floor(step / 8) % 4, beat = step % 8;
    if (beat % 4 === 0) tone(BASS[bar], 0.22, "triangle", 0, 0.5);
    tone(ARP[bar][beat % 3], 0.08, "square", 0, 0.18);
    step++;
  };
  musicTimer = window.setInterval(tick, 160);
}
function stopMusic() { if (musicTimer !== null) { clearInterval(musicTimer); musicTimer = null; } }

export function isOn() { return on; }
export function setSound(v: boolean) {
  on = v; setFlag("sound", v);
  if (v) { ensure(); startMusic(); sfx("coin"); } else stopMusic();
}
export function resumeIfOn() { if (on) { ensure(); startMusic(); } }
