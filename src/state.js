/**
 * ניהול מצב המשחק ושמירה אוטומטית בדפדפן (localStorage)
 */

import { WORD_CATEGORIES, normalizeWord, pickRandomWords, shuffleInPlace } from './data/words.js';

export const STORAGE_KEY = 'pitkiyot_state_v1';
export const TURN_DURATION_MS = 60_000;
export const MAX_SKIPS_PER_TURN = 1;
export const CARRYOVER_MIN_MS = 2_000;

export const ROUNDS = [
  {
    id: 'free',
    number: 1,
    name: 'חופשי',
    shortDesc: 'תיאור חופשי ללא המילה עצמה',
    rule: 'הסבירו בחופשיות בעל פה, בלי לומר את המילה, שורש שלה או תרגום שלה.',
    accent: 'blue',
  },
  {
    id: 'one_word',
    number: 2,
    name: 'מילה אחת',
    shortDesc: 'מילה אחת בלבד לכל פתקית',
    rule: 'אמרו מילה אחת בלבד! מותר לחזור עליה שוב, אבל אסור להוסיף מילים או תנועות ידיים.',
    accent: 'teal',
  },
  {
    id: 'pantomime',
    number: 3,
    name: 'פנטומימה',
    shortDesc: 'תנועות בלבד — בלי דיבור וקולות',
    rule: 'אסור לדבר, ללחוש או להשמיע קולות. רק תנועות גוף, הצבעות והבעות פנים.',
    accent: 'orange',
  },
];

const DEFAULT_TEAM_NAMES = ['קבוצה א׳', 'קבוצה ב׳', 'קבוצה ג׳', 'קבוצה ד׳', 'קבוצה ה׳', 'קבוצה ו׳'];

function createId(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createInitialTeams() {
  return [
    { id: createId('team'), name: DEFAULT_TEAM_NAMES[0], roundScores: [0, 0, 0] },
    { id: createId('team'), name: DEFAULT_TEAM_NAMES[1], roundScores: [0, 0, 0] },
  ];
}

export function createDefaultState() {
  return {
    version: 1,
    screen: 'home', // home | setup | note_entry | bowl_ready | turn_ready | playing | paused | turn_review | round_end | game_over
    muted: false,
    setup: {
      appMode: 'digital', // digital | timer
      noteMode: 'custom', // custom | quick
      playerCount: 4,
      notesPerPlayer: 4,
      quickWordCount: 20,
      selectedCategoryIds: WORD_CATEGORIES.map((c) => c.id),
    },
    teams: createInitialTeams(),
    notes: [], // [{ id, text, source: 'player' | 'bank', authorIndex?: number }]
    entry: {
      currentPlayerIndex: 0,
      phase: 'gate', // gate | writing
      draftNote: '',
      error: '',
    },
    timerMode: {
      status: 'idle', // idle | running | paused | finished
      remainingMs: TURN_DURATION_MS,
      turnDurationMs: TURN_DURATION_MS,
      turnPoints: 0,
      isCarryover: false,
    },
    game: {
      roundIndex: 0, // 0, 1, 2
      teamIndex: 0,
      bowl: [], // note IDs remaining in current round
      skippedThisTurn: [], // note IDs skipped during this turn (returned when turn ends or cycles)
      currentNoteId: null,
      remainingMs: TURN_DURATION_MS,
      turnDurationMs: TURN_DURATION_MS,
      skipsUsed: 0,
      isCarryover: false,
      turnEvents: [], // [{ noteId, text, status: 'guessed' | 'skipped' | 'timeout', initialStatus }]
      turnEndedReason: null, // 'timeout' | 'bowl_empty' | 'manual'
      carryoverPendingMs: 0,
      lastCompletedRoundIndex: null,
    },
    ui: {
      confirmReset: false,
      resumeScreen: null,
    },
  };
}

export function getTeamTotal(team) {
  return (team.roundScores || [0, 0, 0]).reduce((sum, n) => sum + (Number(n) || 0), 0);
}

export function getNoteById(state, noteId) {
  return state.notes.find((n) => n.id === noteId) || null;
}

export function getCurrentRound(state) {
  return ROUNDS[state.game.roundIndex] || ROUNDS[0];
}

export function getCurrentTeam(state) {
  return state.teams[state.game.teamIndex] || state.teams[0];
}

export function hasSavedGame(state) {
  if (!state) return false;
  if (state.setup?.appMode === 'timer' && state.screen === 'timer_mode') {
    const anyScore = state.teams.some((t) => getTeamTotal(t) > 0);
    return anyScore || state.game.roundIndex > 0 || state.timerMode?.status !== 'idle' || (state.timerMode?.turnPoints || 0) > 0;
  }
  return (
    state.notes.length > 0 &&
    ['note_entry', 'bowl_ready', 'turn_ready', 'playing', 'paused', 'turn_review', 'round_end'].includes(
      state.screen
    )
  );
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultState();
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.version !== 1) return createDefaultState();

    const base = createDefaultState();
    const merged = {
      ...base,
      ...parsed,
      setup: { ...base.setup, ...(parsed.setup || {}) },
      entry: { ...base.entry, ...(parsed.entry || {}) },
      timerMode: { ...base.timerMode, ...(parsed.timerMode || {}) },
      game: { ...base.game, ...(parsed.game || {}) },
      ui: {
        confirmReset: false,
        resumeScreen: parsed.ui?.resumeScreen || null,
      },
    };

    // אם התרענן באמצע תור פעיל — משחזרים למסך הפסקה כדי לא להמשיך שעון מאחורי הגב ולא לחשוף פתקית
    if (merged.screen === 'playing') {
      merged.screen = 'paused';
    }
    if (merged.timerMode.status === 'running') {
      merged.timerMode.status = 'paused';
    }

    if (!Array.isArray(merged.teams) || merged.teams.length < 2) {
      merged.teams = createInitialTeams();
    }

    if (!Array.isArray(merged.setup.selectedCategoryIds) || merged.setup.selectedCategoryIds.length === 0) {
      merged.setup.selectedCategoryIds = WORD_CATEGORIES.map((c) => c.id);
    }

    return merged;
  } catch {
    return createDefaultState();
  }
}

export function saveState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // חריגת אחסון — מתעלמים
  }
}

export function clearSavedState() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // מתעלמים
  }
}

export function addTeam(state) {
  if (state.teams.length >= 6) return;
  const used = new Set(state.teams.map((t) => t.name.trim()));
  let name = DEFAULT_TEAM_NAMES[state.teams.length] || `קבוצה ${state.teams.length + 1}`;
  let idx = state.teams.length + 1;
  while (used.has(name)) {
    name = `קבוצה ${idx}`;
    idx += 1;
  }
  state.teams.push({ id: createId('team'), name, roundScores: [0, 0, 0] });
}

export function removeTeam(state, teamId) {
  if (state.teams.length <= 2) return;
  state.teams = state.teams.filter((t) => t.id !== teamId);
  if (state.game.teamIndex >= state.teams.length) {
    state.game.teamIndex = 0;
  }
}

export function addPlayerNote(state, rawText) {
  const cleaned = String(rawText || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) {
    return { ok: false, error: 'כתבו מילה או ביטוי קצר לפני ההוספה.' };
  }
  if (cleaned.length > 48) {
    return { ok: false, error: 'פתקית ארוכה מדי (עד 48 תווים).' };
  }
  const norm = normalizeWord(cleaned);
  const exists = state.notes.some((n) => normalizeWord(n.text) === norm);
  if (exists) {
    return { ok: false, error: 'פתקית כזו כבר הוכנסה לקערה! נסו משהו אחר.' };
  }
  const note = {
    id: createId('note'),
    text: cleaned,
    source: 'player',
    authorIndex: state.entry.currentPlayerIndex,
  };
  state.notes.push(note);
  return { ok: true, note };
}

export function addRandomNotesFromBank(state, count) {
  const exclude = new Set(state.notes.map((n) => normalizeWord(n.text)));
  const picked = pickRandomWords(state.setup.selectedCategoryIds, count, exclude);
  const added = [];
  for (const item of picked) {
    const note = {
      id: createId('note'),
      text: item.text,
      source: 'bank',
      categoryId: item.categoryId,
    };
    state.notes.push(note);
    added.push(note);
  }
  return added;
}

export function fillCurrentPlayerFromBank(state) {
  const pIdx = state.entry.currentPlayerIndex;
  const mine = state.notes.filter((n) => n.authorIndex === pIdx).length;
  const needed = Math.max(0, state.setup.notesPerPlayer - mine);
  if (needed === 0) return [];

  const exclude = new Set(state.notes.map((n) => normalizeWord(n.text)));
  const picked = pickRandomWords(state.setup.selectedCategoryIds, needed, exclude);
  const added = [];
  for (const item of picked) {
    const note = {
      id: createId('note'),
      text: item.text,
      source: 'bank',
      authorIndex: pIdx,
      categoryId: item.categoryId,
    };
    state.notes.push(note);
    added.push(note);
  }
  return added;
}

export function prepareFreshGame(state, reuseNotes = false) {
  state.teams = state.teams.map((t) => ({
    ...t,
    name: t.name.trim() || 'קבוצה',
    roundScores: [0, 0, 0],
  }));

  if (!reuseNotes) {
    state.notes = [];
  }

  const shuffledIds = shuffleInPlace(state.notes.map((n) => n.id));
  state.game = {
    roundIndex: 0,
    teamIndex: 0,
    bowl: shuffledIds,
    skippedThisTurn: [],
    currentNoteId: null,
    remainingMs: TURN_DURATION_MS,
    turnDurationMs: TURN_DURATION_MS,
    skipsUsed: 0,
    isCarryover: false,
    turnEvents: [],
    turnEndedReason: null,
    carryoverPendingMs: 0,
    lastCompletedRoundIndex: null,
  };
}

export function startTurn(state) {
  const g = state.game;
  if (!g.isCarryover) {
    g.remainingMs = TURN_DURATION_MS;
    g.turnDurationMs = TURN_DURATION_MS;
    g.skipsUsed = 0;
  } else {
    g.turnDurationMs = Math.max(g.remainingMs, 1000);
  }

  g.skippedThisTurn = [];
  g.turnEvents = [];
  g.turnEndedReason = null;
  g.carryoverPendingMs = 0;

  if (g.bowl.length === 0) {
    return false;
  }

  shuffleInPlace(g.bowl);
  g.currentNoteId = g.bowl.shift();
  state.screen = 'playing';
  return true;
}

export function drawNextNoteOrEnd(state, remainingMs) {
  const g = state.game;
  g.remainingMs = Math.max(0, remainingMs);

  // אם נגמרו הפתקיות שלא דולגו בתור הזה, בודקים אם יש פתקית שדולגה להחזיר לקערה
  if (g.bowl.length > 0) {
    g.currentNoteId = g.bowl.shift();
    return { status: 'next' };
  }

  if (g.skippedThisTurn.length > 0) {
    // מחזירים את הפתקיות שדולגו רק אם יש עוד משהו, או שהאחרונה היא מה שדולג
    g.bowl = shuffleInPlace([...g.skippedThisTurn]);
    g.skippedThisTurn = [];
    g.currentNoteId = g.bowl.shift();
    return { status: 'next_from_skipped' };
  }

  // הקערה הסתיימה לגמרי!
  g.currentNoteId = null;
  g.turnEndedReason = 'bowl_empty';
  g.carryoverPendingMs = g.remainingMs >= CARRYOVER_MIN_MS ? g.remainingMs : 0;
  state.screen = 'turn_review';
  return { status: 'bowl_empty' };
}

export function markCurrentNoteCorrect(state, remainingMs) {
  const g = state.game;
  if (!g.currentNoteId) return { status: 'noop' };

  const note = getNoteById(state, g.currentNoteId);
  if (note) {
    g.turnEvents.push({
      noteId: note.id,
      text: note.text,
      status: 'guessed',
      initialStatus: 'guessed',
    });
  }

  g.currentNoteId = null;
  return drawNextNoteOrEnd(state, remainingMs);
}

export function skipCurrentNote(state, remainingMs) {
  const g = state.game;
  if (!g.currentNoteId) return { status: 'noop' };
  if (g.skipsUsed >= MAX_SKIPS_PER_TURN) {
    return { status: 'limit_reached' };
  }

  const skippedId = g.currentNoteId;
  const note = getNoteById(state, skippedId);
  g.skipsUsed += 1;
  g.skippedThisTurn.push(skippedId);

  if (note) {
    g.turnEvents.push({
      noteId: note.id,
      text: note.text,
      status: 'return',
      initialStatus: 'skipped',
    });
  }

  g.currentNoteId = null;
  return drawNextNoteOrEnd(state, remainingMs);
}

export function endTurnByTimeout(state) {
  const g = state.game;
  g.remainingMs = 0;
  g.carryoverPendingMs = 0;
  g.turnEndedReason = 'timeout';

  if (g.currentNoteId) {
    const note = getNoteById(state, g.currentNoteId);
    if (note) {
      g.turnEvents.push({
        noteId: note.id,
        text: note.text,
        status: 'return',
        initialStatus: 'timeout',
      });
    }
    g.bowl.push(g.currentNoteId);
    g.currentNoteId = null;
  }

  state.screen = 'turn_review';
}

export function endTurnManually(state, remainingMs) {
  const g = state.game;
  g.remainingMs = Math.max(0, remainingMs);
  g.carryoverPendingMs = 0;
  g.turnEndedReason = 'manual';

  if (g.currentNoteId) {
    const note = getNoteById(state, g.currentNoteId);
    if (note) {
      g.turnEvents.push({
        noteId: note.id,
        text: note.text,
        status: 'return',
        initialStatus: 'manual',
      });
    }
    g.bowl.push(g.currentNoteId);
    g.currentNoteId = null;
  }

  state.screen = 'turn_review';
}

export function toggleTurnEventStatus(state, index) {
  const evt = state.game.turnEvents[index];
  if (!evt) return;
  evt.status = evt.status === 'guessed' ? 'return' : 'guessed';
}

/**
 * מאשר את תוצאות התור (לאחר תיקונים ידניים אפשריים במסך הסיכום)
 * ומעביר למסך המתאים: תור הבא / סיום סיבוב (עם או בלי שארית זמן) / סיום משחק.
 */
export function commitTurnReview(state) {
  const g = state.game;
  const team = getCurrentTeam(state);
  const roundIdx = g.roundIndex;

  // בונים מחדש את הקערה מהמצב שנותר + כל הפתקיות שלא נוחשו בתור הזה (ללא כפילויות)
  const guessedIds = new Set();
  const returnIds = new Set();

  for (const evt of g.turnEvents) {
    if (evt.status === 'guessed') {
      guessedIds.add(evt.noteId);
    } else {
      returnIds.add(evt.noteId);
    }
  }

  // במקרה שפתקית הופיעה פעמיים (למשל דולגה ואז חזרה ונוחשה באותו תור), 'guessed' מנצח
  for (const gid of guessedIds) {
    returnIds.delete(gid);
  }

  team.roundScores[roundIdx] = (team.roundScores[roundIdx] || 0) + guessedIds.size;

  const remainingSet = new Set(g.bowl.filter((id) => !guessedIds.has(id)));
  for (const id of g.skippedThisTurn) {
    if (!guessedIds.has(id)) remainingSet.add(id);
  }
  for (const id of returnIds) {
    if (!guessedIds.has(id)) remainingSet.add(id);
  }

  g.bowl = shuffleInPlace([...remainingSet]);
  g.skippedThisTurn = [];
  g.currentNoteId = null;
  g.turnEvents = [];

  if (g.bowl.length === 0) {
    // הסיבוב הסתיים!
    g.lastCompletedRoundIndex = roundIdx;

    if (roundIdx >= ROUNDS.length - 1) {
      g.isCarryover = false;
      g.carryoverPendingMs = 0;
      g.remainingMs = TURN_DURATION_MS;
      state.screen = 'game_over';
      return 'game_over';
    }

    // מעבר לסיבוב הבא ומילוי מחדש של הקערה בכל הפתקיות
    const nextRoundIndex = roundIdx + 1;
    g.roundIndex = nextRoundIndex;
    g.bowl = shuffleInPlace(state.notes.map((n) => n.id));

    if (g.carryoverPendingMs >= CARRYOVER_MIN_MS && g.turnEndedReason === 'bowl_empty') {
      // שומרים את אותו תור ואת שארית הזמן לאותה קבוצה!
      g.isCarryover = true;
      g.remainingMs = g.carryoverPendingMs;
    } else {
      g.isCarryover = false;
      g.remainingMs = TURN_DURATION_MS;
      g.teamIndex = (g.teamIndex + 1) % state.teams.length;
    }

    g.carryoverPendingMs = 0;
    state.screen = 'round_end';
    return 'round_end';
  }

  // עדיין יש פתקיות בקערה — עוברים לקבוצה הבאה עם דקה מלאה
  g.isCarryover = false;
  g.carryoverPendingMs = 0;
  g.remainingMs = TURN_DURATION_MS;
  g.turnDurationMs = TURN_DURATION_MS;
  g.skipsUsed = 0;
  g.teamIndex = (g.teamIndex + 1) % state.teams.length;
  state.screen = 'turn_ready';
  return 'turn_ready';
}

export function formatClock(ms) {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/* ==========================================================================
   מצב טיימר וניקוד בלבד (לפתקיות אמיתיות)
   ========================================================================== */

export function initTimerMode(state) {
  state.setup.appMode = 'timer';
  state.teams = state.teams.map((t) => ({
    ...t,
    name: t.name.trim() || 'קבוצה',
    roundScores: [0, 0, 0],
  }));
  state.game.roundIndex = 0;
  state.game.teamIndex = 0;
  state.game.lastCompletedRoundIndex = null;
  state.timerMode = {
    status: 'idle',
    remainingMs: TURN_DURATION_MS,
    turnDurationMs: TURN_DURATION_MS,
    turnPoints: 0,
    isCarryover: false,
  };
  state.ui.resumeScreen = null;
  state.screen = 'timer_mode';
}

export function resetTimerClock(state) {
  state.timerMode.status = 'idle';
  state.timerMode.remainingMs = TURN_DURATION_MS;
  state.timerMode.turnDurationMs = TURN_DURATION_MS;
  state.timerMode.isCarryover = false;
}

export function commitTimerTurn(state, advanceTeam = true) {
  const team = getCurrentTeam(state);
  const roundIdx = state.game.roundIndex;
  const pts = Math.max(0, Number(state.timerMode.turnPoints) || 0);
  team.roundScores[roundIdx] = (team.roundScores[roundIdx] || 0) + pts;

  state.timerMode.turnPoints = 0;
  resetTimerClock(state);

  if (advanceTeam) {
    state.game.teamIndex = (state.game.teamIndex + 1) % state.teams.length;
  }
}

export function setTimerRound(state, targetRoundIndex) {
  const clamped = Math.max(0, Math.min(ROUNDS.length - 1, targetRoundIndex));
  if (clamped === state.game.roundIndex) return;
  state.game.roundIndex = clamped;
  resetTimerClock(state);
}

export function advanceTimerRound(state, preserveCarryover = true) {
  const team = getCurrentTeam(state);
  const roundIdx = state.game.roundIndex;
  const pts = Math.max(0, Number(state.timerMode.turnPoints) || 0);
  const rem = Math.max(0, Number(state.timerMode.remainingMs) || 0);

  team.roundScores[roundIdx] = (team.roundScores[roundIdx] || 0) + pts;
  state.timerMode.turnPoints = 0;
  state.game.lastCompletedRoundIndex = roundIdx;

  if (roundIdx >= ROUNDS.length - 1) {
    state.timerMode.status = 'idle';
    state.timerMode.isCarryover = false;
    state.timerMode.remainingMs = TURN_DURATION_MS;
    state.screen = 'game_over';
    return 'game_over';
  }

  state.game.roundIndex = roundIdx + 1;
  state.timerMode.status = 'idle';

  if (preserveCarryover && rem >= CARRYOVER_MIN_MS) {
    state.timerMode.remainingMs = rem;
    state.timerMode.turnDurationMs = rem;
    state.timerMode.isCarryover = true;
  } else {
    state.timerMode.remainingMs = TURN_DURATION_MS;
    state.timerMode.turnDurationMs = TURN_DURATION_MS;
    state.timerMode.isCarryover = false;
    state.game.teamIndex = (state.game.teamIndex + 1) % state.teams.length;
  }

  return 'next_round';
}

