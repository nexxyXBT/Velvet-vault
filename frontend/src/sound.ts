let ctx: AudioContext | null = null;
let bgmAudio: HTMLAudioElement | null = null;
let audioArmed = false;
let shouldPlayBgm = false;
let muted = (() => {
  try {
    return typeof window !== "undefined" && localStorage.getItem("vv_muted") === "1";
  } catch {
    return false;
  }
})();

export function isSoundMuted(): boolean {
  return muted;
}

export function setSoundMuted(next: boolean): void {
  muted = next;
  try {
    localStorage.setItem("vv_muted", next ? "1" : "0");
  } catch {}
  if (next) {
    pauseAllAudio();
  } else {
    unlockAllAudio();
  }
}

function haptic(pattern: number | number[]): void {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(pattern);
    }
  } catch {}
}

function getCtx(): AudioContext | null {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!ctx) ctx = new AudioCtx();
  return ctx;
}

function tryPlayBgm(): void {
  if (muted || typeof window === "undefined" || document.hidden) return;
  if (!bgmAudio) {
    bgmAudio = new Audio("/assets/bgm.mp3");
    bgmAudio.loop = true;
    bgmAudio.volume = 0.38;
    bgmAudio.preload = "auto";
  }
  if (bgmAudio.paused) {
    bgmAudio
      .play()
      .then(() => {
        shouldPlayBgm = true;
      })
      .catch(() => {});
  }
}

function pauseAllAudio(): void {
  if (bgmAudio && !bgmAudio.paused) {
    bgmAudio.pause();
  }
  if (ctx && ctx.state === "running") {
    ctx.suspend().catch(() => {});
  }
}

function unlockAllAudio(): void {
  if (muted || document.hidden) return;
  const c = getCtx();
  if (c && c.state === "suspended") c.resume().catch(() => {});
  tryPlayBgm();
}

function handleVisibilityChange(): void {
  if (document.hidden) {
    pauseAllAudio();
  } else if (shouldPlayBgm && !muted) {
    unlockAllAudio();
  }
}

export function startBackgroundMusic(): void {
  if (typeof window === "undefined" || audioArmed) return;
  audioArmed = true;
  if (!muted) tryPlayBgm();
  window.addEventListener("pointerdown", unlockAllAudio, { passive: true });
  window.addEventListener("touchstart", unlockAllAudio, { passive: true });
  window.addEventListener("click", unlockAllAudio, { passive: true });
  window.addEventListener("keydown", unlockAllAudio, { passive: true });
  document.addEventListener("visibilitychange", handleVisibilityChange);
  window.addEventListener("pagehide", pauseAllAudio);
  window.addEventListener("beforeunload", pauseAllAudio);
}

if (typeof window !== "undefined") startBackgroundMusic();

function scheduleTone(
  c: AudioContext,
  freq: number,
  dur: number,
  type: OscillatorType,
  gainVal: number,
  delay = 0,
  endFreq?: number
) {
  const now = c.currentTime + delay;
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  if (endFreq !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + dur);
  }
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainVal, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
  osc.connect(gain);
  gain.connect(c.destination);
  osc.start(now);
  osc.stop(now + dur + 0.02);
}

function tone(
  freq: number,
  dur: number,
  type: OscillatorType,
  gainVal: number,
  delay = 0,
  endFreq?: number
) {
  if (muted) return;
  const c = getCtx();
  if (!c) return;
  if (c.state === "suspended") {
    c.resume().then(() => scheduleTone(c, freq, dur, type, gainVal, delay, endFreq)).catch(() => {});
  } else {
    scheduleTone(c, freq, dur, type, gainVal, delay, endFreq);
  }
}

export function playClick(): void {
  haptic(10);
  tone(540, 0.06, "triangle", 0.18, 0, 270);
}

export function playSafe(streak: number): void {
  haptic([14, 28, 18]);
  const base = 440 * Math.pow(1.075, Math.min(streak, 12));
  tone(base, 0.18, "sine", 0.24, 0);
  tone(base * 1.5, 0.24, "triangle", 0.18, 0.06);
}

export function playCashout(): void {
  haptic([20, 40, 20, 40, 45]);
  [523.25, 659.25, 783.99, 1046.5].forEach((n, i) => tone(n, 0.28, "triangle", 0.24, i * 0.07));
}

export function playTrap(): void {
  haptic([70, 35, 95]);
  tone(175, 0.36, "sawtooth", 0.26, 0, 52);
  tone(110, 0.44, "square", 0.18, 0.04, 38);
}
