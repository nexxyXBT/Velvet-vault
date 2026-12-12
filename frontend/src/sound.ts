let ctx: AudioContext | null = null;
const MUTE_KEY = "vv_sound_muted";

export function isSoundMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setSoundMuted(muted: boolean): void {
  try {
    localStorage.setItem(MUTE_KEY, muted ? "1" : "0");
  } catch {
    // ignore storage errors
  }
}

function getCtx(): AudioContext | null {
  if (isSoundMuted()) return null;
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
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

export function playClick(): void {
  tone(520, 0.055, "triangle", 0.07, 0, 260);
}

export function playSafe(streak: number): void {
  const base = 440 * Math.pow(1.075, Math.min(streak, 12));
  tone(base, 0.16, "sine", 0.12, 0);
  tone(base * 1.5, 0.22, "triangle", 0.09, 0.06);
}

export function playCashout(): void {
  const notes = [523.25, 659.25, 783.99, 1046.5];
  notes.forEach((n, i) => tone(n, 0.26, "triangle", 0.12, i * 0.07));
}

export function playTrap(): void {
  tone(175, 0.34, "sawtooth", 0.14, 0, 52);
  tone(110, 0.42, "square", 0.09, 0.04, 38);
}
