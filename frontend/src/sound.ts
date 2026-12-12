let ctx: AudioContext | null = null;
let bgmStarted = false;

export function isSoundMuted(): boolean {
  return false;
}

export function setSoundMuted(_muted: boolean): void {
  // Always-on mode
}

function getCtx(): AudioContext | null {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!ctx) ctx = new AudioCtx();
  if (ctx.state === "suspended") ctx.resume().catch(() => {});
  return ctx;
}

function tone(
  freq: number,
  duration: number,
  type: OscillatorType,
  gainVal: number,
  delay = 0,
  endFreq?: number
) {
  const c = getCtx();
  if (!c) return;
  const now = c.currentTime + delay;
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  if (endFreq !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
  }
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainVal, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(c.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

// Dark-velvet ambient chord progression (Dm9 -> Bbmaj7 -> Gm9 -> A7sus4)
const CHORDS = [
  [146.83, 174.61, 220.0, 261.63, 329.63],
  [116.54, 174.61, 220.0, 293.66],
  [98.0, 146.83, 174.61, 233.08, 293.66],
  [110.0, 164.81, 196.0, 293.66],
];

function playPadChord(freqs: number[], durationSec: number) {
  const c = getCtx();
  if (!c || c.state !== "running") return;
  const now = c.currentTime;

  const filter = c.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(520, now);
  filter.Q.setValueAtTime(1.2, now);

  const master = c.createGain();
  master.gain.setValueAtTime(0.0001, now);
  master.gain.linearRampToValueAtTime(0.045, now + 1.1);
  master.gain.setValueAtTime(0.045, now + durationSec - 1.2);
  master.gain.linearRampToValueAtTime(0.0001, now + durationSec);

  filter.connect(master);
  master.connect(c.destination);

  freqs.forEach((f, idx) => {
    const osc = c.createOscillator();
    osc.type = idx === 0 ? "triangle" : "sine";
    osc.frequency.setValueAtTime(f, now);
    osc.detune.setValueAtTime((idx - 2) * 3.5, now);
    osc.connect(filter);
    osc.start(now);
    osc.stop(now + durationSec + 0.05);
  });
}

export function startBackgroundMusic(): void {
  if (bgmStarted) {
    getCtx();
    return;
  }
  bgmStarted = true;
  let step = 0;

  const tick = () => {
    const c = getCtx();
    if (c && c.state === "running") {
      playPadChord(CHORDS[step % CHORDS.length], 4.2);
      step += 1;
    }
  };

  // Try immediately, and guarantee unlock on first user interaction
  const unlock = () => {
    const c = getCtx();
    if (c && c.state === "suspended") {
      c.resume().then(() => {
        if (step === 0) tick();
      }).catch(() => {});
    } else if (step === 0) {
      tick();
    }
  };

  window.addEventListener("pointerdown", unlock, { passive: true });
  window.addEventListener("touchstart", unlock, { passive: true });
  window.addEventListener("keydown", unlock, { passive: true });

  tick();
  window.setInterval(tick, 3800);
}

// Auto-arm as soon as the app loads
if (typeof window !== "undefined") {
  startBackgroundMusic();
}


function haptic(pattern: number | number[]): void {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(pattern);
    }
  } catch {
    // ignore unsupported browsers
  }
}

export function playClick(): void {
  haptic(10);
  tone(520, 0.055, "triangle", 0.07, 0, 260);
}

export function playSafe(streak: number): void {
  haptic([14, 28, 18]);
  const base = 440 * Math.pow(1.075, Math.min(streak, 12));
  tone(base, 0.16, "sine", 0.12, 0);
  tone(base * 1.5, 0.22, "triangle", 0.09, 0.06);
}

export function playCashout(): void {
  haptic([20, 40, 20, 40, 45]);
  const notes = [523.25, 659.25, 783.99, 1046.5];
  notes.forEach((n, i) => tone(n, 0.26, "triangle", 0.12, i * 0.07));
}

export function playTrap(): void {
  haptic([70, 35, 95]);
  tone(175, 0.34, "sawtooth", 0.14, 0, 52);
  tone(110, 0.42, "square", 0.09, 0.04, 38);
}
