/**
 * מנוע שמע ורטט מובנה (Web Audio API) — עובד אופליין ללא קבצי שמע חיצוניים
 */

let audioCtx = null;
let masterCompressor = null;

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

function getMasterOut(ctx) {
  if (!masterCompressor || masterCompressor.context !== ctx) {
    if (typeof ctx.createDynamicsCompressor === 'function') {
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.setValueAtTime(-10, ctx.currentTime);
      comp.knee.setValueAtTime(6, ctx.currentTime);
      comp.ratio.setValueAtTime(12, ctx.currentTime);
      comp.attack.setValueAtTime(0.002, ctx.currentTime);
      comp.release.setValueAtTime(0.12, ctx.currentTime);
      comp.connect(ctx.destination);
      masterCompressor = comp;
    } else {
      return ctx.destination;
    }
  }
  return masterCompressor;
}

export function unlockAudio() {
  const ctx = getCtx();
  if (ctx) getMasterOut(ctx);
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
  gain.connect(getMasterOut(ctx));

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
  if (urgent) triggerHaptic(22);
  if (muted) return;
  if (urgent) {
    tone({ freq: 1080, duration: 0.075, type: 'triangle', volume: 0.28 });
  } else {
    tone({ freq: 720, duration: 0.04, type: 'sine', volume: 0.07 });
  }
}

export function playBuzzer(muted) {
  triggerHaptic([300, 80, 300, 80, 260]);
  if (muted) return;

  const ctx = getCtx();
  if (!ctx) return;

  const out = getMasterOut(ctx);
  const start = ctx.currentTime;
  const duration = 1.1;

  // באס + שכבות מיד/גבוהות שחודרות רמקול של טלפון בעוצמה מלאה בלי עיוות
  const bus = ctx.createGain();
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(3600, start);
  filter.Q.setValueAtTime(1.2, start);

  // עלייה מיידית, החזקה חזקה לאורך כ-0.9 שניות ודעיכה נקייה
  bus.gain.setValueAtTime(0.0001, start);
  bus.gain.exponentialRampToValueAtTime(0.95, start + 0.015);
  bus.gain.setValueAtTime(0.95, start + 0.92);
  bus.gain.exponentialRampToValueAtTime(0.0001, start + duration);

  bus.connect(filter);
  filter.connect(out);

  const layers = [
    { freq: 185, freqEnd: 172, type: 'sawtooth', gain: 0.42 }, // גוף באס עבה
    { freq: 247, freqEnd: 230, type: 'square', gain: 0.28 },   // דיסוננס באזר קלאסי
    { freq: 554, freqEnd: 525, type: 'sawtooth', gain: 0.34 }, // עוצמה לרמקולי מובייל
    { freq: 740, freqEnd: 702, type: 'sawtooth', gain: 0.26 }, // נוכחות חדה בחדר רועש
    { freq: 1108, freqEnd: 1048, type: 'triangle', gain: 0.18 }, // הדגשה עליונה
  ];

  for (const layer of layers) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = layer.type;
    osc.frequency.setValueAtTime(layer.freq, start);
    osc.frequency.exponentialRampToValueAtTime(layer.freqEnd, start + duration);
    g.gain.setValueAtTime(layer.gain, start);
    osc.connect(g);
    g.connect(bus);
    osc.start(start);
    osc.stop(start + duration + 0.03);
  }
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
