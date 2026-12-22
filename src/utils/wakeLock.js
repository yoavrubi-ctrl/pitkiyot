/**
 * שומר שהמסך יישאר דולק בזמן תור פעיל (Wake Lock API)
 * פועל בשקט ובבטחה גם בדפדפנים שלא תומכים.
 */

let sentinel = null;
let shouldHold = false;

export async function acquireWakeLock() {
  shouldHold = true;
  if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
  if (document.visibilityState !== 'visible') return;
  try {
    if (sentinel) return;
    sentinel = await navigator.wakeLock.request('screen');
    sentinel.addEventListener('release', () => {
      sentinel = null;
    });
  } catch {
    sentinel = null;
  }
}

export async function releaseWakeLock() {
  shouldHold = false;
  if (!sentinel) return;
  try {
    await sentinel.release();
  } catch {
    // מתעלמים משגיאת שחרור
  } finally {
    sentinel = null;
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && shouldHold) {
      acquireWakeLock();
    }
  });
}
