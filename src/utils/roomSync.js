/**
 * סנכרון חדר משותף בזמן אמת (Cloud Firestore)
 * - ללא התחברות: קוד 4 ספרות + שם פרטי בלבד
 * - מניעת כפילויות שקטה בעזרת hash מומלח (salted SHA-256) בטרנזקציה אטומית
 * - תפוגה אוטומטית אחרי שעתיים (TTL policy + בדיקת צד לקוח)
 * - מחיקת הפתקיות וה-hashes מיד עם סגירת החדר ומעבר למשחק מקומי בטלפון הראשי
 */

import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  increment,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js';
import { firebaseConfig } from '../config/firebaseConfig.js';
import { normalizeWord, pickRandomWords } from '../data/words.js';

export const ROOM_TTL_MS = 2 * 60 * 60 * 1000; // שעתיים
export const ROOM_SESSION_KEY = 'pitkiyot_room_session_v1';

let appInstance = null;
let dbInstance = null;

function getDb() {
  if (!appInstance) {
    appInstance = initializeApp(firebaseConfig);
    dbInstance = getFirestore(appInstance, firebaseConfig.firestoreDatabaseId);
  }
  return dbInstance;
}

function logFirestoreError(error, operationType, path) {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: null,
      email: null,
      emailVerified: null,
      isAnonymous: true,
      tenantId: null,
      providerInfo: [],
    },
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  return errInfo;
}

function randomHex(byteLength = 16) {
  const bytes = new Uint8Array(byteLength);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLength; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function createClientId(prefix = 'p') {
  return `${prefix}_${Date.now().toString(36)}_${randomHex(4)}`;
}

function generateFourDigitCode() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

export async function computeSaltedNoteHash(salt, text) {
  const normalized = normalizeWord(text);
  const input = `${salt}:${normalized}`;
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
    const data = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  // גיבוי תואם SHA-256-like (64 hex chars) רק לסביבות ישנות ללא WebCrypto
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  const chunk = `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
  return chunk.repeat(4).slice(0, 64);
}

function tsToMs(value) {
  if (!value) return 0;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (typeof value === 'number') return value;
  if (value.seconds) return value.seconds * 1000;
  return 0;
}

export function isRoomExpired(roomData) {
  const exp = tsToMs(roomData?.expiresAt);
  return !exp || exp <= Date.now();
}

export function loadRoomSession() {
  try {
    const raw = localStorage.getItem(ROOM_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.code) return null;
    if (parsed.expiresAtMs && parsed.expiresAtMs <= Date.now()) {
      localStorage.removeItem(ROOM_SESSION_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveRoomSession(session) {
  try {
    if (!session) {
      localStorage.removeItem(ROOM_SESSION_KEY);
    } else {
      localStorage.setItem(ROOM_SESSION_KEY, JSON.stringify(session));
    }
  } catch {
    // חריגת אחסון — מתעלמים
  }
}

export function clearRoomSession() {
  saveRoomSession(null);
}

export function mapRoomError(error) {
  const code = error?.code || error?.message || '';
  if (code === 'ROOM_NOT_FOUND') return 'לא נמצא חדר עם הקוד הזה. בדקו את 4 הספרות.';
  if (code === 'ROOM_CLOSED') return 'החדר כבר נסגר והמשחק התחיל בטלפון הראשי.';
  if (code === 'ROOM_EXPIRED') return 'תוקף החדר פג (מעל שעתיים). פתחו חדר חדש.';
  if (code === 'DUPLICATE') return 'הפתקית הזו כבר בקערה — נסו מילה אחרת!';
  if (code === 'QUOTA_REACHED') return 'הגעתם למכסת הפתקיות שהוגדרה לחדר.';
  if (code === 'CODE_COLLISION') return 'לא הצלחנו ליצור קוד פנוי כרגע. נסו שוב.';
  return 'תקלת חיבור זמנית. בדקו את האינטרנט ונסו שוב.';
}

/**
 * יצירת חדר חדש ע״י המארח (אחרי בחירת מכסת הפתקיות לשחקן והקטגוריות)
 */
export async function createRoom({ notesPerPlayer, selectedCategoryIds, hostName = 'מארח' }) {
  const db = getDb();
  const safeQuota = Math.max(1, Math.min(10, Number(notesPerPlayer) || 4));
  const safeHostName = String(hostName || 'מארח').trim().slice(0, 24) || 'מארח';
  const salt = randomHex(16);
  const nowMs = Date.now();
  const expiresAtMs = nowMs + ROOM_TTL_MS;
  const createdAt = Timestamp.fromMillis(nowMs);
  const expiresAt = Timestamp.fromMillis(expiresAtMs);

  let chosenCode = null;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const candidate = generateFourDigitCode();
    const roomRef = doc(db, 'rooms', candidate);
    try {
      const snap = await getDoc(roomRef);
      if (!snap.exists() || isRoomExpired(snap.data())) {
        chosenCode = candidate;
        break;
      }
    } catch (err) {
      logFirestoreError(err, 'get', `rooms/${candidate}`);
      throw err;
    }
  }

  if (!chosenCode) {
    const e = new Error('CODE_COLLISION');
    e.code = 'CODE_COLLISION';
    throw e;
  }

  const hostPlayerId = createClientId('host');
  const roomRef = doc(db, 'rooms', chosenCode);
  const playerRef = doc(db, 'rooms', chosenCode, 'players', hostPlayerId);

  const roomData = {
    code: chosenCode,
    status: 'open',
    salt,
    notesPerPlayer: safeQuota,
    selectedCategoryIds: Array.isArray(selectedCategoryIds) && selectedCategoryIds.length > 0
      ? selectedCategoryIds.slice(0, 10)
      : ['israel', 'places_media', 'daily_actions', 'sports_animals', 'hard_slang'],
    totalNotes: 0,
    createdAt,
    expiresAt,
  };

  const hostPlayer = {
    id: hostPlayerId,
    name: safeHostName,
    isHost: true,
    noteCount: 0,
    done: false,
    joinedAt: createdAt,
    expiresAt,
  };

  try {
    const batch = writeBatch(db);
    batch.set(roomRef, roomData);
    batch.set(playerRef, hostPlayer);
    await batch.commit();
  } catch (err) {
    logFirestoreError(err, 'write', `rooms/${chosenCode}`);
    throw err;
  }

  return {
    code: chosenCode,
    salt,
    notesPerPlayer: safeQuota,
    selectedCategoryIds: roomData.selectedCategoryIds,
    hostPlayerId,
    expiresAtMs,
  };
}

/**
 * הצטרפות שחקן לחדר לפי קוד 4 ספרות ושם פרטי
 */
export async function joinRoom({ code, playerName, existingPlayerId = null }) {
  const db = getDb();
  const cleanCode = String(code || '').trim();
  const cleanName = String(playerName || '').trim().replace(/\s+/g, ' ').slice(0, 24);

  if (!/^\d{4}$/.test(cleanCode)) {
    const e = new Error('ROOM_NOT_FOUND');
    e.code = 'ROOM_NOT_FOUND';
    throw e;
  }
  if (!cleanName) {
    throw new Error('כתבו את השם שלכם לפני ההצטרפות.');
  }

  const roomRef = doc(db, 'rooms', cleanCode);
  let snap;
  try {
    snap = await getDoc(roomRef);
  } catch (err) {
    logFirestoreError(err, 'get', `rooms/${cleanCode}`);
    throw err;
  }

  if (!snap.exists()) {
    const e = new Error('ROOM_NOT_FOUND');
    e.code = 'ROOM_NOT_FOUND';
    throw e;
  }

  const room = snap.data();
  if (isRoomExpired(room)) {
    const e = new Error('ROOM_EXPIRED');
    e.code = 'ROOM_EXPIRED';
    throw e;
  }
  if (room.status !== 'open') {
    const e = new Error('ROOM_CLOSED');
    e.code = 'ROOM_CLOSED';
    throw e;
  }

  const expiresAtMs = tsToMs(room.expiresAt);
  const playerId = existingPlayerId || createClientId('guest');
  const playerRef = doc(db, 'rooms', cleanCode, 'players', playerId);

  let existingNotes = [];
  let done = false;
  try {
    const pSnap = await getDoc(playerRef);
    if (pSnap.exists()) {
      done = Boolean(pSnap.data().done);
      await updateDoc(playerRef, { name: cleanName });
    } else {
      await setDoc(playerRef, {
        id: playerId,
        name: cleanName,
        isHost: false,
        noteCount: 0,
        done: false,
        joinedAt: Timestamp.now(),
        expiresAt: room.expiresAt,
      });
    }

    const myNotesQuery = query(
      collection(db, 'rooms', cleanCode, 'notes'),
      where('authorId', '==', playerId)
    );
    const nSnap = await getDocs(myNotesQuery);
    existingNotes = nSnap.docs.map((d) => ({
      id: d.id,
      text: d.data().text,
      source: d.data().source,
      hash: d.data().hash,
    }));
  } catch (err) {
    logFirestoreError(err, 'write', `rooms/${cleanCode}/players/${playerId}`);
    throw err;
  }

  return {
    room: {
      code: cleanCode,
      salt: room.salt,
      status: room.status,
      notesPerPlayer: room.notesPerPlayer,
      selectedCategoryIds: room.selectedCategoryIds || [],
      totalNotes: room.totalNotes || 0,
      expiresAtMs,
    },
    playerId,
    playerName: cleanName,
    done,
    myNotes: existingNotes,
  };
}

/**
 * שליפת הפתקיות העצמיות של שחקן/מארח ברענון
 */
export async function fetchMyRoomNotes(code, authorId) {
  const db = getDb();
  const q = query(collection(db, 'rooms', code, 'notes'), where('authorId', '==', authorId));
  try {
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      text: d.data().text,
      source: d.data().source,
      hash: d.data().hash,
    }));
  } catch (err) {
    logFirestoreError(err, 'list', `rooms/${code}/notes`);
    throw err;
  }
}

/**
 * הוספת פתקית לחדר עם מניעת כפילויות שקטה ואטומית (salted SHA-256)
 */
export async function submitNoteToRoom({
  code,
  salt,
  expiresAtMs,
  authorId,
  text,
  source = 'player',
  enforceQuota = true,
}) {
  const cleaned = String(text || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) {
    return { ok: false, error: 'כתבו מילה או ביטוי קצר לפני ההוספה.' };
  }
  if (cleaned.length > 48) {
    return { ok: false, error: 'פתקית ארוכה מדי (עד 48 תווים).' };
  }

  const db = getDb();
  const hash = await computeSaltedNoteHash(salt, cleaned);
  const noteId = createClientId('n');
  const roomRef = doc(db, 'rooms', code);
  const hashRef = doc(db, 'rooms', code, 'hashes', hash);
  const noteRef = doc(db, 'rooms', code, 'notes', noteId);
  const playerRef = doc(db, 'rooms', code, 'players', authorId);
  const expiresAt = Timestamp.fromMillis(expiresAtMs);

  try {
    await runTransaction(db, async (tx) => {
      const rSnap = await tx.get(roomRef);
      if (!rSnap.exists()) {
        const e = new Error('ROOM_NOT_FOUND');
        e.code = 'ROOM_NOT_FOUND';
        throw e;
      }
      const roomData = rSnap.data();
      if (isRoomExpired(roomData)) {
        const e = new Error('ROOM_EXPIRED');
        e.code = 'ROOM_EXPIRED';
        throw e;
      }
      if (roomData.status !== 'open') {
        const e = new Error('ROOM_CLOSED');
        e.code = 'ROOM_CLOSED';
        throw e;
      }

      const hSnap = await tx.get(hashRef);
      if (hSnap.exists()) {
        const e = new Error('DUPLICATE');
        e.code = 'DUPLICATE';
        throw e;
      }

      const pSnap = await tx.get(playerRef);
      if (enforceQuota && pSnap.exists()) {
        const currentCount = Number(pSnap.data().noteCount) || 0;
        const quota = Number(roomData.notesPerPlayer) || 4;
        if (currentCount >= quota) {
          const e = new Error('QUOTA_REACHED');
          e.code = 'QUOTA_REACHED';
          throw e;
        }
      }

      tx.set(hashRef, { authorId, expiresAt });
      tx.set(noteRef, {
        id: noteId,
        text: cleaned,
        authorId,
        source: source === 'bank' ? 'bank' : 'player',
        hash,
        createdAt: Timestamp.now(),
        expiresAt,
      });

      if (pSnap.exists()) {
        tx.update(playerRef, { noteCount: increment(1) });
      }
      tx.update(roomRef, { totalNotes: increment(1) });
    });

    return { ok: true, note: { id: noteId, text: cleaned, source, hash } };
  } catch (err) {
    if (err?.code === 'DUPLICATE' || err?.code === 'QUOTA_REACHED' || err?.code === 'ROOM_CLOSED' || err?.code === 'ROOM_EXPIRED') {
      return { ok: false, duplicate: err.code === 'DUPLICATE', error: mapRoomError(err) };
    }
    logFirestoreError(err, 'write', `rooms/${code}/notes/${noteId}`);
    return { ok: false, error: mapRoomError(err) };
  }
}

/**
 * מחיקת פתקית עצמית ושחרור ה-hash שלה כך שניתן יהיה להשתמש במילה שוב
 */
export async function deleteNoteFromRoom({ code, authorId, noteId, hash }) {
  const db = getDb();
  const roomRef = doc(db, 'rooms', code);
  const noteRef = doc(db, 'rooms', code, 'notes', noteId);
  const hashRef = doc(db, 'rooms', code, 'hashes', hash);
  const playerRef = doc(db, 'rooms', code, 'players', authorId);

  try {
    await runTransaction(db, async (tx) => {
      const rSnap = await tx.get(roomRef);
      if (!rSnap.exists() || rSnap.data().status !== 'open') return;
      const nSnap = await tx.get(noteRef);
      if (!nSnap.exists()) return;
      const pSnap = await tx.get(playerRef);

      tx.delete(noteRef);
      tx.delete(hashRef);
      if (pSnap.exists()) {
        const nextCount = Math.max(0, (Number(pSnap.data().noteCount) || 0) - 1);
        tx.update(playerRef, { noteCount: nextCount });
      }
      const nextTotal = Math.max(0, (Number(rSnap.data().totalNotes) || 0) - 1);
      tx.update(roomRef, { totalNotes: nextTotal });
    });
    return { ok: true };
  } catch (err) {
    logFirestoreError(err, 'delete', `rooms/${code}/notes/${noteId}`);
    return { ok: false, error: mapRoomError(err) };
  }
}

/**
 * השלמה אוטומטית מהמאגר המובנה לתוך החדר (מדלג בשקט על כפילויות)
 */
export async function addBankNotesToRoom({
  code,
  salt,
  expiresAtMs,
  authorId,
  categoryIds,
  count,
  enforceQuota = true,
  existingTexts = [],
}) {
  const exclude = new Set(existingTexts.map((t) => normalizeWord(t)));
  const candidates = pickRandomWords(categoryIds, Math.max(count * 3, 24), exclude);
  const added = [];

  for (const item of candidates) {
    if (added.length >= count) break;
    const res = await submitNoteToRoom({
      code,
      salt,
      expiresAtMs,
      authorId,
      text: item.text,
      source: 'bank',
      enforceQuota,
    });
    if (res.ok) {
      added.push(res.note);
    } else if (!res.duplicate) {
      break;
    }
  }

  return added;
}

export async function setPlayerDone({ code, playerId, done }) {
  const db = getDb();
  const playerRef = doc(db, 'rooms', code, 'players', playerId);
  try {
    await updateDoc(playerRef, { done: Boolean(done) });
  } catch (err) {
    logFirestoreError(err, 'update', `rooms/${code}/players/${playerId}`);
    throw err;
  }
}

export async function removePlayerFromRoom({ code, playerId }) {
  const db = getDb();
  const playerRef = doc(db, 'rooms', code, 'players', playerId);
  try {
    await deleteDoc(playerRef);
  } catch (err) {
    logFirestoreError(err, 'delete', `rooms/${code}/players/${playerId}`);
    throw err;
  }
}

export function subscribeRoom(code, onData, onError) {
  const db = getDb();
  const roomRef = doc(db, 'rooms', code);
  return onSnapshot(
    roomRef,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const d = snap.data();
      onData({
        code: d.code,
        status: d.status,
        salt: d.salt,
        notesPerPlayer: d.notesPerPlayer,
        selectedCategoryIds: d.selectedCategoryIds || [],
        totalNotes: d.totalNotes || 0,
        expiresAtMs: tsToMs(d.expiresAt),
        expired: isRoomExpired(d),
      });
    },
    (err) => {
      logFirestoreError(err, 'get', `rooms/${code}`);
      onError?.(err);
    }
  );
}

export function subscribePlayers(code, onData, onError) {
  const db = getDb();
  const colRef = collection(db, 'rooms', code, 'players');
  return onSnapshot(
    colRef,
    (snap) => {
      const players = snap.docs
        .map((d) => ({
          id: d.id,
          name: d.data().name,
          isHost: Boolean(d.data().isHost),
          noteCount: Number(d.data().noteCount) || 0,
          done: Boolean(d.data().done),
          joinedAtMs: tsToMs(d.data().joinedAt),
        }))
        .sort((a, b) => {
          if (a.isHost !== b.isHost) return a.isHost ? -1 : 1;
          return a.joinedAtMs - b.joinedAtMs;
        });
      onData(players);
    },
    (err) => {
      logFirestoreError(err, 'list', `rooms/${code}/players`);
      onError?.(err);
    }
  );
}

/**
 * סגירת חדר ע״י המארח:
 * 1. מסמן status = 'closed' (כך שכל האורחים עוברים מיד למסך "המשחק התחיל!")
 * 2. מושך את כל הפתקיות והשחקנים לזיכרון המקומי של הטלפון הראשי
 * 3. מוחק מיד את מסמכי notes ו-hashes מ-Firestore לפרטיות מרבית (ולפני פקיעת ה-TTL של שעתיים)
 */
export async function closeRoomAndPullNotes(code) {
  const db = getDb();
  const roomRef = doc(db, 'rooms', code);

  try {
    const rSnap = await getDoc(roomRef);
    if (rSnap.exists() && rSnap.data().status === 'open') {
      await updateDoc(roomRef, { status: 'closed' });
    }

    const [notesSnap, playersSnap] = await Promise.all([
      getDocs(collection(db, 'rooms', code, 'notes')),
      getDocs(collection(db, 'rooms', code, 'players')),
    ]);

    const notes = notesSnap.docs.map((d) => ({
      id: d.id,
      text: d.data().text,
      source: d.data().source === 'bank' ? 'bank' : 'player',
    }));

    const hashRefs = notesSnap.docs
      .map((d) => d.data().hash)
      .filter((h) => typeof h === 'string' && /^[a-f0-9]{64}$/.test(h))
      .map((h) => doc(db, 'rooms', code, 'hashes', h));

    const players = playersSnap.docs
      .map((d) => ({
        id: d.id,
        name: d.data().name,
        isHost: Boolean(d.data().isHost),
        noteCount: Number(d.data().noteCount) || 0,
        joinedAtMs: tsToMs(d.data().joinedAt),
      }))
      .sort((a, b) => {
        if (a.isHost !== b.isHost) return a.isHost ? -1 : 1;
        return a.joinedAtMs - b.joinedAtMs;
      });

    // מחיקה מיידית של פתקיות, hashes (נגזרים מהפתקיות בלי list על hashes) ושחקנים מ-Firestore
    const docsToDelete = [
      ...notesSnap.docs.map((d) => d.ref),
      ...hashRefs,
      ...playersSnap.docs.map((d) => d.ref),
    ];
    for (let i = 0; i < docsToDelete.length; i += 400) {
      const batch = writeBatch(db);
      for (const ref of docsToDelete.slice(i, i + 400)) {
        batch.delete(ref);
      }
      await batch.commit();
    }

    return { notes, players };
  } catch (err) {
    logFirestoreError(err, 'write', `rooms/${code}`);
    throw err;
  }
}
