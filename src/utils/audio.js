/**
 * מנוע שמע ורטט מובנה (Web Audio API) — עובד אופליין ללא קבצי שמע חיצוניים
 */

let audioCtx = null;

function getCtx() {
  if (typeof window === 'undefined') return null;
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return null;
  if (!audioCtx) {
    audioCtx = new AudioContextClass();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function unlockAudio() {
  getCtx();
}

export function triggerHaptic(pattern) {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // מתעלמים במכשירים שלא תומכים ברטט
  }
}

function tone({ freq, duration = 0.12, type = 'sine', volume = 0.16, delay = 0, freqEnd = null }) {
  const ctx = getCtx();
  if (!ctx) return;

  const start = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  if (freqEnd !== null) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), start + duration);
  }

  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(start);
  osc.stop(start + duration + 0.02);
}

export function playCorrect(muted) {
  triggerHaptic(22);
  if (muted) return;
  tone({ freq: 587.33, duration: 0.09, type: 'triangle', volume: 0.15, delay: 0 }); // D5
  tone({ freq: 880, duration: 0.16, type: 'triangle', volume: 0.17, delay: 0.065 }); // A5
}

export function playSkip(muted) {
  triggerHaptic([12, 20, 12]);
  if (muted) return;
  tone({ freq: 340, freqEnd: 220, duration: 0.12, type: 'sine', volume: 0.12 });
}

export function playPause(muted) {
  triggerHaptic(18);
  if (muted) return;
  tone({ freq: 440, duration: 0.07, type: 'sine', volume: 0.1, delay: 0 });
  tone({ freq: 330, duration: 0.1, type: 'sine', volume: 0.09, delay: 0.05 });
}

export function playTick(muted, urgent = false) {
  if (urgent) triggerHaptic(15);
  if (muted) return;
  if (urgent) {
    tone({ freq: 1040, duration: 0.055, type: 'triangle', volume: 0.13 });
  } else {
    tone({ freq: 720, duration: 0.04, type: 'sine', volume: 0.07 });
  }
}

export function playBuzzer(muted) {
  triggerHaptic([180, 60, 180]);
  if (muted) return;
  tone({ freq: 196, freqEnd: 175, duration: 0.42, type: 'sawtooth', volume: 0.13, delay: 0 });
  tone({ freq: 147, freqEnd: 132, duration: 0.42, type: 'square', volume: 0.06, delay: 0 });
}

export function playRoundComplete(muted) {
  triggerHaptic([45, 40, 80]);
  if (muted) return;
  tone({ freq: 523.25, duration: 0.11, type: 'triangle', volume: 0.14, delay: 0 }); // C5
  tone({ freq: 659.25, duration: 0.11, type: 'triangle', volume: 0.14, delay: 0.09 }); // E5
  tone({ freq: 783.99, duration: 0.12, type: 'triangle', volume: 0.15, delay: 0.18 }); // G5
  tone({ freq: 1046.5, duration: 0.28, type: 'triangle', volume: 0.16, delay: 0.28 }); // C6
}

export function playStart(muted) {
  triggerHaptic(30);
  if (muted) return;
  tone({ freq: 440, duration: 0.08, type: 'triangle', volume: 0.11, delay: 0 });
  tone({ freq: 659.25, duration: 0.13, type: 'triangle', volume: 0.13, delay: 0.07 });
}
