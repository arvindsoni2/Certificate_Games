// Chiptune effects and music, synthesised with WebAudio (no audio files).
// Each screen and mission has its own track, and the music gets more intense
// when incidents land or the SLA runs low. Sound is muted until the player turns it on.
import { getFlag, setFlag } from "./progress";

type Sfx = "blip" | "place" | "error" | "alarm" | "boom" | "power" | "win" | "lose" | "coin" | "zap" | "drop" | "card";

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let musicBus: GainNode | null = null;
let on = getFlag("sound");

function ensure() {
  if (!ctx) {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = 0.2; master.connect(ctx.destination);
    musicBus = ctx.createGain(); musicBus.gain.value = 0.55; musicBus.connect(master);
  }
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

function tone(freq: number, dur: number, type: OscillatorType = "square", at = 0, vol = 1, slideTo?: number, bus?: GainNode | null) {
  const c = ensure(); if (!c || !master) return;
  const t = c.currentTime + Math.max(0, at);
  const o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(bus ?? master); o.start(t); o.stop(t + dur + 0.02);
}

let noiseBuf: AudioBuffer | null = null;
function noise(dur: number, vol = 0.8, at = 0, highpass = 0, bus?: GainNode | null) {
  const c = ensure(); if (!c || !master) return;
  if (!noiseBuf) {
    noiseBuf = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const t = c.currentTime + Math.max(0, at);
  const src = c.createBufferSource(), g = c.createGain();
  src.buffer = noiseBuf;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  let node: AudioNode = src;
  if (highpass) { const f = c.createBiquadFilter(); f.type = "highpass"; f.frequency.value = highpass; src.connect(f); node = f; }
  node.connect(g); g.connect(bus ?? master); src.start(t); src.stop(t + dur + 0.02);
}

export function sfx(name: Sfx) {
  if (!on) return;
  switch (name) {
    case "blip": tone(880, 0.06); break;
    case "card": tone(660, 0.04, "square", 0, 0.6); tone(990, 0.06, "square", 0.04, 0.6); break;
    case "coin": tone(988, 0.08); tone(1319, 0.18, "square", 0.08); break;
    case "place": tone(523, 0.07); tone(784, 0.1, "square", 0.06); break;
    case "error": tone(196, 0.18, "sawtooth", 0, 0.7, 98); break;
    case "alarm": tone(880, 0.12, "square", 0, 0.6); tone(660, 0.12, "square", 0.14, 0.6); tone(880, 0.12, "square", 0.28, 0.6); break;
    case "boom": noise(0.45, 0.9); tone(120, 0.4, "triangle", 0, 0.9, 40); break;
    case "zap": tone(1400, 0.15, "sawtooth", 0, 0.5, 200); noise(0.12, 0.4, 0, 2000); break;
    case "power": [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.09, "square", i * 0.06)); break;
    case "drop": tone(440, 0.12, "triangle", 0, 0.5, 110); break;
    case "win": [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => tone(f, 0.16, "square", i * 0.11)); break;
    case "lose": [392, 330, 262, 196].forEach((f, i) => tone(f, 0.26, "triangle", i * 0.2)); break;
  }
}

// ---------- music ----------
// A track is 4 bars of 16 steps over a chord progression. Patterns use chord-tone indexes
// (0 = root, 1 = third, 2 = fifth, 3 = octave); "." is a rest.
interface Track {
  bpm: number;
  chords: number[][]; // MIDI notes, one chord per bar
  bass: string; // per step: r = root, f = fifth, o = octave, . = rest
  lead: string; // per step: 0-3 chord tone, . rest
  leadWave: OscillatorType;
  leadOct: number; // semitones added to the lead
  kick: string; snare: string; hat: string;
}

export type TrackName = "menu" | "opening-night" | "write-storm" | "failover" | "debrief";

const TRACKS: Record<TrackName, Track> = {
  // Bright, bouncy C major: I–V–vi–IV
  menu: { bpm: 112, chords: [[60, 64, 67], [55, 59, 62], [57, 60, 64], [53, 57, 60]],
    bass: "r...o...r...f...", lead: "0.1.2.3.2.1.0...", leadWave: "square", leadOct: 12,
    kick: "x.......x.......", snare: "....x.......x...", hat: "..x...x...x...x." },
  // Opening Night: up-tempo E major pop, rising arpeggios
  "opening-night": { bpm: 136, chords: [[64, 68, 71], [59, 63, 66], [61, 64, 68], [57, 61, 64]],
    bass: "r.r.o.r.r.r.f.r.", lead: "0123..32.10.2.3.", leadWave: "square", leadOct: 12,
    kick: "x...x...x...x...", snare: "....x.......x...", hat: "x.x.x.x.x.x.x.x." },
  // Write Storm: driving A minor, pumping eighth-note bass, syncopated lead
  "write-storm": { bpm: 148, chords: [[57, 60, 64], [53, 57, 60], [60, 64, 67], [55, 59, 62]],
    bass: "rrrrrrrrffffoooo", lead: "2..1..0.2..3..1.", leadWave: "sawtooth", leadOct: 12,
    kick: "x..x..x.x..x..x.", snare: "....x.......x..x", hat: "xxxxxxxxxxxxxxxx" },
  // Failover: slower, tense D minor with a harmonic-minor turn (Dm–Bb–Gm–A)
  failover: { bpm: 100, chords: [[62, 65, 69], [58, 62, 65], [55, 58, 62], [57, 61, 64]],
    bass: "r..r..r.r..r..f.", lead: "3.......2...1...", leadWave: "triangle", leadOct: 12,
    kick: "x.....x.x.......", snare: "........x.......", hat: "..x...x...x...x." },
  // Debrief: calm, warm F major, no drums
  debrief: { bpm: 92, chords: [[53, 57, 60], [57, 60, 64], [58, 62, 65], [60, 64, 67]],
    bass: "r.......f.......", lead: "0...1...2...1...", leadWave: "triangle", leadOct: 12,
    kick: "................", snare: "................", hat: "................" }
};

let current: TrackName | null = null;
let wanted: TrackName = "menu";
let intensity = 1; // 0 calm · 1 normal · 2 danger
let timer: number | null = null;
let nextTime = 0, step = 0;

function scheduleStep(tr: Track, when: number) {
  const t = when - (ctx ? ctx.currentTime : 0); // offset from now
  const bar = Math.floor(step / 16) % tr.chords.length, s = step % 16, ch = tr.chords[bar];
  const b = tr.bass[s];
  const bv = 0.45;
  if (b === "r") tone(hz(ch[0] - 24), 0.16, "triangle", t, bv, undefined, musicBus);
  else if (b === "f") tone(hz(ch[2] - 24), 0.16, "triangle", t, bv, undefined, musicBus);
  else if (b === "o") tone(hz(ch[0] - 12), 0.16, "triangle", t, bv, undefined, musicBus);
  const l = tr.lead[s];
  if (l !== ".") {
    const i = Number(l), note = i === 3 ? ch[0] + 12 : ch[i];
    tone(hz(note + tr.leadOct + (intensity === 2 ? 12 : 0)), 0.11, tr.leadWave, t, [0.09, 0.16, 0.2][intensity], undefined, musicBus);
  }
  if (intensity >= 1) {
    if (tr.kick[s] === "x") tone(150, 0.12, "sine", t, 0.8, 45, musicBus);
    if (tr.hat[s] === "x") noise(0.03, 0.18, t, 7000, musicBus);
  }
  if (intensity >= 2) {
    if (tr.snare[s] === "x") noise(0.12, 0.35, t, 1500, musicBus);
    if (s % 4 === 2) tone(hz(ch[1] + 24), 0.05, "square", t, 0.08, undefined, musicBus); // alarm-ish shimmer
  }
}

function startLoop() {
  const c = ensure(); if (!c || timer !== null) return;
  nextTime = c.currentTime + 0.05; step = 0; current = wanted;
  timer = window.setInterval(() => {
    if (!ctx) return;
    const tr = TRACKS[current ?? wanted];
    const spb = 60 / (tr.bpm * (intensity === 2 ? 1.08 : 1)) / 4;
    while (nextTime < ctx.currentTime + 0.12) {
      scheduleStep(tr, nextTime);
      nextTime += spb; step++;
      // switch tracks on a bar line
      if (step % 16 === 0 && current !== wanted) { current = wanted; step = 0; }
    }
  }, 25);
}
function stopLoop() { if (timer !== null) { clearInterval(timer); timer = null; } }

export function playTrack(name: TrackName) {
  wanted = name;
  if (on) startLoop();
}
export function setIntensity(level: 0 | 1 | 2) { intensity = level; }

export function isOn() { return on; }
export function setSound(v: boolean) {
  on = v; setFlag("sound", v);
  if (v) { ensure(); startLoop(); sfx("coin"); } else stopLoop();
}
export function resumeIfOn() { if (on) { ensure(); startLoop(); } }
