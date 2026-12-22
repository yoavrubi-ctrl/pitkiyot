/**
 * פתקיות — ממשק המשתמש והטיימר המדויק
 */

import { WORD_CATEGORIES } from './data/words.js';
import {
  MAX_SKIPS_PER_TURN,
  ROUNDS,
  TURN_DURATION_MS,
  addManualPlayerToTeam,
  addPlayerNote,
  addRandomNotesFromBank,
  addTeam,
  advanceTimerRound,
  allAssignedTeamsValid,
  clearSavedState,
  commitTimerTurn,
  commitTurnReview,
  createDefaultState,
  endTurnByTimeout,
  endTurnManually,
  fillCurrentPlayerFromBank,
  formatClock,
  getAllAssignedPlayers,
  getCurrentRound,
  getCurrentSpeaker,
  getCurrentTeam,
  getNoteById,
  getTeamTotal,
  hasSavedGame,
  initTimerMode,
  loadState,
  markCurrentNoteCorrect,
  movePlayerToTeam,
  prepareFreshGame,
  removeAssignedPlayer,
  removeTeam,
  resetTimerClock,
  saveState,
  setTeamCountForAssign,
  setTimerRound,
  shufflePlayersIntoTeams,
  skipCurrentNote,
  startTurn,
  toggleTurnEventStatus,
} from './state.js';
import {
  addBankNotesToRoom,
  clearRoomSession,
  closeRoomAndPullNotes,
  createRoom,
  deleteNoteFromRoom,
  fetchMyRoomNotes,
  joinRoom,
  loadRoomSession,
  mapRoomError,
  removePlayerFromRoom,
  saveRoomSession,
  setPlayerDone,
  submitNoteToRoom,
  subscribePlayers,
  subscribeRoom,
} from './utils/roomSync.js';
import {
  renderRoomGuestEntry,
  renderRoomHostLobby,
  renderRoomJoin,
  renderRoomSetup,
  renderTeamAssign,
} from './views/roomViews.js';
import {
  playBuzzer,
  playCorrect,
  playPause,
  playRoundComplete,
  playSkip,
  playStart,
  playTick,
  unlockAudio,
} from './utils/audio.js';
import { acquireWakeLock, releaseWakeLock } from './utils/wakeLock.js';

const appEl = document.getElementById('app');
const toastRoot = document.getElementById('toast-root');

let state = loadState();
let rafId = null;
let turnDeadlinePerf = 0;
let lastRenderedSecond = null;
let lastTickSecond = null;
let actionLockUntil = 0;
let toastTimer = null;

// מצב חדר משותף בזמן אמת (לא נשמר ב-state הראשי של המשחק המקומי)
let roomUnsub = null;
let playersUnsub = null;
let roomLoading = false;
let roomError = '';
let joinDraft = { code: '', name: '' };
let assignDraftName = '';
let assignError = '';
let roomCtx = {
  role: null, // 'host' | 'guest'
  code: '',
  salt: '',
  status: 'open',
  expired: false,
  expiresAtMs: 0,
  notesPerPlayer: 4,
  selectedCategoryIds: [],
  totalNotes: 0,
  hostPlayerId: '',
  playerId: '',
  playerName: '',
  done: false,
  players: [],
  myNotes: [],
  draftNote: '',
};

function stopRoomListeners() {
  if (roomUnsub) {
    roomUnsub();
    roomUnsub = null;
  }
  if (playersUnsub) {
    playersUnsub();
    playersUnsub = null;
  }
}

function attachHostListeners(code) {
  stopRoomListeners();
  roomUnsub = subscribeRoom(
    code,
    (room) => {
      if (!room) return;
      roomCtx.status = room.status;
      roomCtx.expired = room.expired;
      roomCtx.totalNotes = room.totalNotes;
      roomCtx.notesPerPlayer = room.notesPerPlayer;
      roomCtx.selectedCategoryIds = room.selectedCategoryIds;
      roomCtx.expiresAtMs = room.expiresAtMs;
      if (state.screen === 'room_host_lobby') render();
    },
    () => {
      roomError = 'אבד החיבור לחדר — נסו לרענן.';
      if (state.screen === 'room_host_lobby') render();
    }
  );
  playersUnsub = subscribePlayers(
    code,
    (players) => {
      roomCtx.players = players;
      if (state.screen === 'room_host_lobby') render();
    },
    () => {}
  );
}

function attachGuestListeners(code) {
  stopRoomListeners();
  roomUnsub = subscribeRoom(
    code,
    (room) => {
      if (!room) {
        roomCtx.expired = true;
        if (state.screen === 'room_guest_entry') render();
        return;
      }
      roomCtx.status = room.status;
      roomCtx.expired = room.expired;
      roomCtx.notesPerPlayer = room.notesPerPlayer;
      roomCtx.selectedCategoryIds = room.selectedCategoryIds;
      roomCtx.expiresAtMs = room.expiresAtMs;
      if (room.status === 'closed') {
        clearRoomSession();
      }
      if (state.screen === 'room_guest_entry') render();
    },
    () => {
      roomError = 'תקלת חיבור זמנית.';
      if (state.screen === 'room_guest_entry') render();
    }
  );
}

function persistRoomSessionNow() {
  if (!roomCtx.code || !roomCtx.role) return;
  saveRoomSession({
    role: roomCtx.role,
    code: roomCtx.code,
    salt: roomCtx.salt,
    notesPerPlayer: roomCtx.notesPerPlayer,
    selectedCategoryIds: roomCtx.selectedCategoryIds,
    expiresAtMs: roomCtx.expiresAtMs,
    hostPlayerId: roomCtx.hostPlayerId,
    playerId: roomCtx.playerId,
    playerName: roomCtx.playerName,
    done: roomCtx.done,
  });
}

// רישום Service Worker לאופליין (מתעלם בשקט בסביבות ללא תמיכה)
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

/* ==========================================================================
   אייקונים נקיים (Inline SVG)
   ========================================================================== */

const ICONS = {
  back: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18l6-6-6-6"/></svg>`,
  pause: `<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4.5" height="14" rx="1.5"/><rect x="13.5" y="5" width="4.5" height="14" rx="1.5"/></svg>`,
  play: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5z"/></svg>`,
  volumeOn: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`,
  volumeOff: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H2v6h4l5 4V5z"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`,
  check: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`,
  skip: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5"/><path d="M11 6l-6 6 6 6"/></svg>`,
  plus: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`,
  trash: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>`,
  eyeOff: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`,
  shuffle: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/></svg>`,
};

/* ==========================================================================
   עזרים
   ========================================================================== */

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(message) {
  clearTimeout(toastTimer);
  toastRoot.innerHTML = `<div class="toast">${esc(message)}</div>`;
  toastTimer = setTimeout(() => {
    toastRoot.innerHTML = '';
  }, 2200);
}

function persist() {
  saveState(state);
}

function getLiveRemainingMs() {
  if (state.screen !== 'playing' || !turnDeadlinePerf) {
    return state.game.remainingMs;
  }
  return Math.max(0, turnDeadlinePerf - performance.now());
}

function stopTimerLoop() {
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
}

function startTimerLoop() {
  stopTimerLoop();
  turnDeadlinePerf = performance.now() + state.game.remainingMs;
  lastRenderedSecond = Math.ceil(state.game.remainingMs / 1000);
  lastTickSecond = lastRenderedSecond;
  acquireWakeLock();

  const tick = () => {
    if (state.screen !== 'playing') {
      stopTimerLoop();
      return;
    }

    const rem = Math.max(0, turnDeadlinePerf - performance.now());
    state.game.remainingMs = rem;

    const secs = Math.ceil(rem / 1000);
    const ratio = Math.max(0, Math.min(1, rem / Math.max(1000, state.game.turnDurationMs)));

    const timerEl = document.getElementById('live-timer');
    const barEl = document.getElementById('live-timer-bar');

    if (barEl) {
      barEl.style.transform = `scaleX(${ratio})`;
      barEl.classList.toggle('is-urgent', secs <= 10 && secs > 0);
    }

    if (timerEl && secs !== lastRenderedSecond) {
      lastRenderedSecond = secs;
      timerEl.textContent = formatClock(rem);
      timerEl.classList.toggle('is-urgent', secs <= 10 && secs > 0);
    }

    if (secs !== lastTickSecond && secs > 0 && secs <= 10) {
      lastTickSecond = secs;
      playTick(state.muted, secs <= 3);
    }

    if (rem <= 0) {
      stopTimerLoop();
      releaseWakeLock();
      playBuzzer(state.muted);
      endTurnByTimeout(state);
      persist();
      render();
      return;
    }

    rafId = requestAnimationFrame(tick);
  };

  rafId = requestAnimationFrame(tick);
}

function startTimerModeLoop() {
  stopTimerLoop();
  turnDeadlinePerf = performance.now() + state.timerMode.remainingMs;
  lastRenderedSecond = Math.ceil(state.timerMode.remainingMs / 1000);
  lastTickSecond = lastRenderedSecond;
  acquireWakeLock();

  const tick = () => {
    if (state.screen !== 'timer_mode' || state.timerMode.status !== 'running') {
      stopTimerLoop();
      return;
    }

    const rem = Math.max(0, turnDeadlinePerf - performance.now());
    state.timerMode.remainingMs = rem;

    const secs = Math.ceil(rem / 1000);
    const ratio = Math.max(0, Math.min(1, rem / Math.max(1000, state.timerMode.turnDurationMs)));

    const timerEl = document.getElementById('live-timer');
    const barEl = document.getElementById('live-timer-bar');

    if (barEl) {
      barEl.style.transform = `scaleX(${ratio})`;
      barEl.classList.toggle('is-urgent', secs <= 10 && secs > 0);
    }

    if (timerEl && secs !== lastRenderedSecond) {
      lastRenderedSecond = secs;
      timerEl.textContent = formatClock(rem);
      timerEl.classList.toggle('is-urgent', secs <= 10 && secs > 0);
    }

    if (secs !== lastTickSecond && secs > 0 && secs <= 10) {
      lastTickSecond = secs;
      playTick(state.muted, secs <= 3);
    }

    if (rem <= 0) {
      stopTimerLoop();
      releaseWakeLock();
      state.timerMode.remainingMs = 0;
      state.timerMode.status = 'finished';
      playBuzzer(state.muted);
      persist();
      render();
      return;
    }

    rafId = requestAnimationFrame(tick);
  };

  rafId = requestAnimationFrame(tick);
}

function pauseTimerMode() {
  if (state.screen !== 'timer_mode' || state.timerMode.status !== 'running') return;
  const rem = Math.max(0, turnDeadlinePerf - performance.now());
  stopTimerLoop();
  releaseWakeLock();
  state.timerMode.remainingMs = rem;
  state.timerMode.status = 'paused';
  playPause(state.muted);
  persist();
  render();
}

function startOrResumeTimerMode() {
  if (state.screen !== 'timer_mode') return;
  unlockAudio();
  state.ui.confirmTimerReset = false;
  if (state.timerMode.status === 'finished' || state.timerMode.remainingMs <= 0) {
    resetTimerClock(state);
  }
  state.timerMode.status = 'running';
  playStart(state.muted);
  persist();
  render();
  startTimerModeLoop();
}

function pauseActiveTurn() {
  if (state.screen !== 'playing') return;
  const rem = getLiveRemainingMs();
  stopTimerLoop();
  releaseWakeLock();
  state.game.remainingMs = rem;
  state.screen = 'paused';
  state.ui.confirmReset = false;
  playPause(state.muted);
  persist();
  render();
}

function resumeActiveTurn() {
  if (state.screen !== 'paused') return;
  unlockAudio();
  state.screen = 'playing';
  state.ui.confirmReset = false;
  playStart(state.muted);
  persist();
  render();
  startTimerLoop();
}

function handleCorrect() {
  if (state.screen !== 'playing') return;
  const now = performance.now();
  if (now < actionLockUntil) return;
  actionLockUntil = now + 150;

  const rem = getLiveRemainingMs();
  playCorrect(state.muted);
  const res = markCurrentNoteCorrect(state, rem);

  if (res.status === 'bowl_empty') {
    stopTimerLoop();
    releaseWakeLock();
    playRoundComplete(state.muted);
  } else if (res.status === 'next_from_skipped') {
    showToast('חזרתם לפתקית שדולגה — זו האחרונה בקערה');
  }

  persist();
  render();
}

function handleSkip() {
  if (state.screen !== 'playing') return;
  const now = performance.now();
  if (now < actionLockUntil) return;
  actionLockUntil = now + 150;

  const rem = getLiveRemainingMs();
  const res = skipCurrentNote(state, rem);
  if (res.status === 'limit_reached') {
    showToast('מותר דילוג אחד בלבד בכל תור');
    return;
  }

  playSkip(state.muted);
  if (res.status === 'next_from_skipped') {
    showToast('זו הפתקית האחרונה בקערה!');
  }

  persist();
  render();
}

function muteButtonHtml() {
  return `
    <button
      id="btn-mute"
      class="icon-btn ${state.muted ? 'is-active' : ''}"
      data-action="toggle-mute"
      aria-label="${state.muted ? 'הפעל צלילים' : 'השתק צלילים'}"
      title="${state.muted ? 'הפעל צלילים' : 'השתק צלילים'}"
    >
      ${state.muted ? ICONS.volumeOff : ICONS.volumeOn}
    </button>
  `;
}

function getAccent() {
  if (
    ['home', 'setup', 'note_entry', 'bowl_ready', 'room_setup', 'room_host_lobby', 'room_join', 'room_guest_entry', 'team_assign'].includes(
      state.screen
    )
  ) {
    return 'blue';
  }
  return getCurrentRound(state).accent;
}

/* ==========================================================================
   רנדור מסכים
   ========================================================================== */

function renderHome() {
  const canResumeDigital = Boolean(
    state.ui.resumeScreen &&
      state.notes.length > 0 &&
      (state.setup.appMode === 'digital' || state.setup.appMode === 'room')
  );
  const canResumeTimer = Boolean(state.ui.resumeScreen === 'timer_mode' && state.setup.appMode === 'timer');
  const resumable = canResumeDigital || canResumeTimer;
  const currentRound = getCurrentRound(state);
  const currentTeam = getCurrentTeam(state);

  return `
    <main class="screen">
      <header class="top-bar">
        <div class="brand-mark">
          <span class="brand-dot" aria-hidden="true"></span>
          <span>משחק קבוצתי</span>
        </div>
        ${muteButtonHtml()}
      </header>

      <section class="home-hero">
        <div>
          <h1 class="display-title">פתקיות</h1>
          <p class="subtitle" style="margin-top:12px;">
            שלושה סיבובים ושעון עצר לדקה. בחרו את הגרסה שמתאימה לכם למשחק.
          </p>
        </div>

        <div class="mode-choice-list" aria-label="בחירת מצב משחק">
          <button id="btn-choose-room" class="mode-choice-card is-primary" data-action="go-room-setup">
            <div class="mode-choice-text">
              <span class="mode-choice-title">חדר משותף (קוד 4 ספרות)</span>
              <span class="mode-choice-desc">כל אחד מזין פתקיות מהטלפון שלו, ובסוף משחקים מטלפון אחד</span>
            </div>
            <span class="mode-choice-arrow" aria-hidden="true">${ICONS.skip}</span>
          </button>

          <button id="btn-choose-digital" class="mode-choice-card" data-action="choose-app-mode" data-app-mode="digital">
            <div class="mode-choice-text">
              <span class="mode-choice-title">פתקיות דיגיטליות (טלפון אחד)</span>
              <span class="mode-choice-desc">הזנה בסבב על אותו מכשיר או משחק מהיר מהמאגר</span>
            </div>
            <span class="mode-choice-arrow" aria-hidden="true">${ICONS.skip}</span>
          </button>

          <button id="btn-choose-timer" class="mode-choice-card" data-action="choose-app-mode" data-app-mode="timer">
            <div class="mode-choice-text">
              <span class="mode-choice-title">טיימר, סיבובים וקבוצות בלבד</span>
              <span class="mode-choice-desc">למשחק עם פתקיות אמיתיות — שמות קבוצות, סיבוב, דקה וניקוד</span>
            </div>
            <span class="mode-choice-arrow" aria-hidden="true">${ICONS.skip}</span>
          </button>
        </div>

        <div class="join-link-bar">
          <button id="btn-home-join" class="text-link-btn" data-action="go-room-join">יש לי קוד חדר ← הצטרפות</button>
        </div>

        <div class="home-rounds" aria-label="שלבי המשחק">
          ${ROUNDS.map(
            (r) => `
              <div class="home-round-row" data-accent="${r.accent}">
                <div class="home-round-main">
                  <span class="home-round-index">${r.number}</span>
                  <span class="home-round-name">${esc(r.name)}</span>
                </div>
                <span class="home-round-desc">${esc(r.shortDesc)}</span>
              </div>
            `
          ).join('')}
        </div>

        ${
          resumable
            ? `
              <div class="saved-banner">
                <span>משחק שמור (${canResumeTimer ? 'טיימר' : 'דיגיטלי'}): <strong>${esc(currentTeam.name)}</strong> · סיבוב ${currentRound.number}</span>
                <button class="btn btn-soft btn-sm btn-inline" data-action="resume-saved" id="btn-resume-saved">המשך</button>
              </div>
            `
            : ''
        }
      </section>
    </main>
  `;
}

function renderSetup() {
  const { setup, teams } = state;
  const isTimerOnly = setup.appMode === 'timer';
  const totalNotesTarget =
    setup.noteMode === 'custom' ? setup.playerCount * setup.notesPerPlayer : setup.quickWordCount;

  return `
    <main class="screen">
      <header class="top-bar">
        <button id="btn-back-home" class="icon-btn" data-action="go-home" aria-label="חזרה לבית">
          ${ICONS.back}
        </button>
        <span class="eyebrow">הגדרת משחק</span>
        ${muteButtonHtml()}
      </header>

      <h1 class="page-title">מתארגנים</h1>

      <section class="section-block">
        <span class="section-label">סוג המשחק</span>
        <div class="segmented" role="tablist" aria-label="סוג המשחק">
          <button
            id="appmode-digital"
            role="tab"
            aria-selected="${!isTimerOnly}"
            class="segmented-btn ${!isTimerOnly ? 'is-active' : ''}"
            data-action="set-app-mode"
            data-app-mode="digital"
          >
            פתקיות דיגיטליות
          </button>
          <button
            id="appmode-timer"
            role="tab"
            aria-selected="${isTimerOnly}"
            class="segmented-btn ${isTimerOnly ? 'is-active' : ''}"
            data-action="set-app-mode"
            data-app-mode="timer"
          >
            טיימר בלבד
          </button>
        </div>
        ${
          isTimerOnly
            ? `<span class="section-hint">שמות הקבוצות, בחירת סיבוב (חופשי / מילה אחת / פנטומימה), שעון לדקה וניקוד.</span>`
            : ''
        }
      </section>

      <hr class="divider" />

      <section class="section-block">
        <div class="section-header">
          <span class="section-label">קבוצות (${teams.length})</span>
          ${
            teams.length < 6
              ? `<button id="btn-add-team" class="text-link-btn" data-action="add-team">+ הוסף קבוצה</button>`
              : ''
          }
        </div>
        <div class="team-list">
          ${teams
            .map(
              (team, idx) => `
                <div class="team-row">
                  <span class="team-num">${idx + 1}</span>
                  <input
                    type="text"
                    class="text-input"
                    data-team-input="${esc(team.id)}"
                    value="${esc(team.name)}"
                    maxlength="24"
                    placeholder="שם הקבוצה"
                    aria-label="שם קבוצה ${idx + 1}"
                  />
                  ${
                    teams.length > 2
                      ? `<button class="remove-btn" data-action="remove-team" data-team-id="${esc(team.id)}" aria-label="הסר קבוצה ${esc(team.name)}">${ICONS.trash}</button>`
                      : ''
                  }
                </div>
              `
            )
            .join('')}
        </div>
      </section>

      ${
        isTimerOnly
          ? ''
          : `
            <hr class="divider" />

            <section class="section-block">
              <span class="section-label">איך מכינים את הפתקיות?</span>
              <div class="segmented" role="tablist" aria-label="מקור הפתקיות">
                <button
                  id="mode-custom"
                  role="tab"
                  aria-selected="${setup.noteMode === 'custom'}"
                  class="segmented-btn ${setup.noteMode === 'custom' ? 'is-active' : ''}"
                  data-action="set-note-mode"
                  data-mode="custom"
                >
                  השחקנים מזינים
                </button>
                <button
                  id="mode-quick"
                  role="tab"
                  aria-selected="${setup.noteMode === 'quick'}"
                  class="segmented-btn ${setup.noteMode === 'quick' ? 'is-active' : ''}"
                  data-action="set-note-mode"
                  data-mode="quick"
                >
                  משחק מהיר מהמאגר
                </button>
              </div>

              ${
                setup.noteMode === 'custom'
                  ? `
                    <div class="stepper-grid" style="margin-top:4px;">
                      <div class="stepper-card">
                        <span class="stepper-label">מספר שחקנים</span>
                        <div class="stepper-controls">
                          <button class="stepper-btn" data-action="step" data-field="playerCount" data-delta="-1" aria-label="הפחת שחקנים" ${setup.playerCount <= 2 ? 'disabled' : ''}>−</button>
                          <span class="stepper-value">${setup.playerCount}</span>
                          <button class="stepper-btn" data-action="step" data-field="playerCount" data-delta="1" aria-label="הוסף שחקנים" ${setup.playerCount >= 12 ? 'disabled' : ''}>+</button>
                        </div>
                      </div>
                      <div class="stepper-card">
                        <span class="stepper-label">פתקיות לשחקן</span>
                        <div class="stepper-controls">
                          <button class="stepper-btn" data-action="step" data-field="notesPerPlayer" data-delta="-1" aria-label="הפחת פתקיות לשחקן" ${setup.notesPerPlayer <= 1 ? 'disabled' : ''}>−</button>
                          <span class="stepper-value">${setup.notesPerPlayer}</span>
                          <button class="stepper-btn" data-action="step" data-field="notesPerPlayer" data-delta="1" aria-label="הוסף פתקיות לשחקן" ${setup.notesPerPlayer >= 10 ? 'disabled' : ''}>+</button>
                        </div>
                      </div>
                    </div>
                    <span class="section-hint">סה״כ ${totalNotesTarget} פתקיות בקערה · אפשר להשלים מהמאגר בכל שלב</span>
                  `
                  : `
                    <div class="stepper-card" style="margin-top:4px;">
                      <span class="stepper-label">כמות פתקיות בקערה</span>
                      <div class="stepper-controls">
                        <button class="stepper-btn" data-action="step" data-field="quickWordCount" data-delta="-4" aria-label="הפחת 4 פתקיות" ${setup.quickWordCount <= 8 ? 'disabled' : ''}>−</button>
                        <span class="stepper-value">${setup.quickWordCount}</span>
                        <button class="stepper-btn" data-action="step" data-field="quickWordCount" data-delta="4" aria-label="הוסף 4 פתקיות" ${setup.quickWordCount >= 60 ? 'disabled' : ''}>+</button>
                      </div>
                    </div>
                  `
              }
            </section>

            <section class="section-block">
              <div class="section-header">
                <span class="section-label">קטגוריות מהמאגר המובנה</span>
                <span class="section-hint">${setup.selectedCategoryIds.length}/${WORD_CATEGORIES.length}</span>
              </div>
              <div class="chip-grid">
                ${WORD_CATEGORIES.map((cat) => {
                  const active = setup.selectedCategoryIds.includes(cat.id);
                  return `
                    <button
                      class="chip-btn ${active ? 'is-active' : ''}"
                      data-action="toggle-category"
                      data-category-id="${esc(cat.id)}"
                      aria-pressed="${active}"
                    >
                      ${esc(cat.shortName)}
                    </button>
                  `;
                }).join('')}
              </div>
            </section>
          `
      }

      <div class="stack-actions">
        <button id="btn-setup-next" class="btn btn-primary" data-action="finish-setup">
          ${
            isTimerOnly
              ? 'התחל משחק (טיימר בלבד)'
              : setup.noteMode === 'custom'
                ? 'המשך להזנת פתקיות'
                : `התחל עם ${totalNotesTarget} פתקיות`
          }
        </button>
      </div>
    </main>
  `;
}

function renderNoteEntry() {
  const { entry, setup } = state;
  const pIdx = entry.currentPlayerIndex;
  const playerNum = pIdx + 1;
  const totalPlayers = setup.playerCount;
  const myNotes = state.notes.filter((n) => n.authorIndex === pIdx);
  const target = setup.notesPerPlayer;
  const doneWithMe = myNotes.length >= target;
  const pct = Math.min(100, Math.round((myNotes.length / target) * 100));

  if (entry.phase === 'gate') {
    return `
      <main class="screen">
        <header class="top-bar">
          <button class="icon-btn" data-action="back-from-entry" aria-label="חזרה להגדרות">${ICONS.back}</button>
          <span class="eyebrow">שחקן ${playerNum} מתוך ${totalPlayers}</span>
          ${muteButtonHtml()}
        </header>

        <section class="gate-center">
          <span class="eyebrow">העבירו את הטלפון</span>
          <div class="gate-number">${playerNum}/${totalPlayers}</div>
          <h1 class="page-title">תור שחקן ${playerNum} להכניס פתקיות</h1>
          <p class="gate-rule">אחרים — אל תציצו למסך! כל אחד מוסיף ${target} פתקיות בסודיות.</p>
        </section>

        <div class="stack-actions">
          <button id="btn-ready-to-write" class="btn btn-primary" data-action="entry-start-writing">
            אני שחקן ${playerNum} — מוכן/ה להזין
          </button>
          <button class="btn btn-soft btn-sm" data-action="skip-remaining-to-bowl">
            דלג על השאר והשלם מהמאגר
          </button>
        </div>
      </main>
    `;
  }

  return `
    <main class="screen">
      <header class="top-bar">
        <button class="icon-btn" data-action="entry-back-gate" aria-label="הסתר מסך">${ICONS.eyeOff}</button>
        <span class="eyebrow">שחקן ${playerNum} מתוך ${totalPlayers}</span>
        <span class="eyebrow" style="font-variant-numeric:tabular-nums;">${myNotes.length} / ${target}</span>
      </header>

      <div class="progress-track" aria-hidden="true">
        <div class="progress-fill" style="width:${pct}%"></div>
      </div>

      <div>
        <h1 class="page-title">${doneWithMe ? 'כל הפתקיות שלך בקערה!' : `הוסף עוד ${target - myNotes.length} פתקיות`}</h1>
        <p class="subtitle" style="margin-top:6px;">מילים, אנשים, מאכלים, סרטים או ביטויים שקל להסביר ולחקות.</p>
      </div>

      ${
        !doneWithMe
          ? `
            <form id="note-entry-form" class="note-form" novalidate>
              <input
                id="note-input"
                type="text"
                class="text-input"
                placeholder="לדוגמה: שקשוקה, ים המלח..."
                value="${esc(entry.draftNote)}"
                maxlength="48"
                autocomplete="off"
                enterkeyhint="done"
                aria-label="טקסט הפתקית"
              />
              <button type="submit" id="btn-add-note" class="btn btn-primary">הוסף</button>
            </form>
            ${entry.error ? `<p class="form-error" role="alert">${esc(entry.error)}</p>` : ''}
            <button id="btn-fill-mine" class="btn btn-soft btn-sm" data-action="fill-player-notes">
              ${ICONS.shuffle}
              <span>השלם את החסרות מהמאגר המובנה</span>
            </button>
          `
          : ''
      }

      <div class="my-notes-list">
        ${myNotes
          .map(
            (note) => `
              <div class="my-note-item">
                <div>
                  <span>${esc(note.text)}</span>
                  ${note.source === 'bank' ? `<span class="my-note-meta">· מהמאגר</span>` : ''}
                </div>
                <button class="remove-btn" data-action="delete-note" data-note-id="${esc(note.id)}" aria-label="מחק פתקית ${esc(note.text)}">${ICONS.trash}</button>
              </div>
            `
          )
          .join('')}
      </div>

      <div class="stack-actions">
        <button
          id="btn-finish-player"
          class="btn btn-primary"
          data-action="finish-player-notes"
          ${myNotes.length === 0 ? 'disabled' : ''}
        >
          ${
            playerNum < totalPlayers
              ? 'שמור והעבר לשחקן הבא'
              : 'סיימנו! עוברים לקערה'
          }
        </button>
      </div>
    </main>
  `;
}

function renderBowlReady() {
  const count = state.notes.length;
  const firstRound = ROUNDS[0];

  return `
    <main class="screen">
      <header class="top-bar">
        <button class="icon-btn" data-action="go-setup" aria-label="חזרה להגדרות">${ICONS.back}</button>
        <span class="eyebrow">הקערה מוכנה</span>
        ${muteButtonHtml()}
      </header>

      <h1 class="page-title">הכל בפנים!</h1>

      <div class="stat-hero">
        <span class="stat-hero-num">${count}</span>
        <span class="stat-hero-unit">פתקיות בקערה</span>
      </div>

      <section class="section-block">
        <span class="section-label">רוצים להוסיף עוד פתקיות מהמאגר?</span>
        <div class="quick-add-row">
          <button class="btn btn-soft btn-sm btn-inline" data-action="add-bank-notes" data-count="4">+4 מהמאגר</button>
          <button class="btn btn-soft btn-sm btn-inline" data-action="add-bank-notes" data-count="8">+8 מהמאגר</button>
          <button class="btn btn-soft btn-sm btn-inline" data-action="add-bank-notes" data-count="12">+12 מהמאגר</button>
        </div>
      </section>

      <div class="home-rounds">
        ${ROUNDS.map(
          (r) => `
            <div class="home-round-row" data-accent="${r.accent}">
              <div class="home-round-main">
                <span class="home-round-index">${r.number}</span>
                <span class="home-round-name">${esc(r.name)}</span>
              </div>
              <span class="home-round-desc">${esc(r.shortDesc)}</span>
            </div>
          `
        ).join('')}
      </div>

      <div class="stack-actions">
        <button id="btn-go-first-turn" class="btn btn-primary" data-action="go-turn-ready" ${count < 1 ? 'disabled' : ''}>
          מתחילים סיבוב 1: ${esc(firstRound.name)}
        </button>
      </div>
    </main>
  `;
}

function renderTurnReady() {
  const round = getCurrentRound(state);
  const team = getCurrentTeam(state);
  const speaker = getCurrentSpeaker(state);
  const g = state.game;
  const secs = Math.max(1, Math.ceil(g.remainingMs / 1000));

  return `
    <main class="screen">
      <header class="top-bar">
        <span class="round-badge">
          <span class="round-dot" aria-hidden="true"></span>
          סיבוב ${round.number}/3 · ${esc(round.name)}
        </span>
        <div class="top-bar-group">
          ${muteButtonHtml()}
          <button class="icon-btn" data-action="open-menu-from-ready" aria-label="עצור או חזור">${ICONS.pause}</button>
        </div>
      </header>

      <section class="gate-center">
        ${
          g.isCarryover
            ? `
              <div class="carryover-banner">
                ממשיכים את התור של ${esc(team.name)}${speaker ? ` (${esc(speaker.name)})` : ''} בסיבוב ${round.number} עם ${secs} השניות שנשארו!
              </div>
            `
            : `<span class="eyebrow">העבירו את הטלפון אל</span>`
        }

        <h1 class="turn-team-name">${esc(team.name)}</h1>

        ${
          speaker
            ? `<div class="speaker-pill">המסביר/ה בתור הזה: <strong>${esc(speaker.name)}</strong></div>`
            : ''
        }

        <div class="turn-rule-box">
          <p>${esc(round.rule)}</p>
        </div>

        <div class="play-meta">
          <span>בקערה: <strong>${g.bowl.length}</strong></span>
          <span>·</span>
          <span>דילוגים בתור: <strong>${MAX_SKIPS_PER_TURN - g.skipsUsed}</strong></span>
          <span>·</span>
          <span>זמן: <strong>${secs} שניות</strong></span>
        </div>

        <div class="score-strip">
          ${state.teams
            .map(
              (t, idx) => `
                <div class="score-pill ${idx === g.teamIndex ? 'is-current' : ''}">
                  <span>${esc(t.name)}</span>
                  <strong>${getTeamTotal(t)}</strong>
                </div>
              `
            )
            .join('')}
        </div>
      </section>

      <div class="stack-actions">
        <button id="btn-start-turn" class="btn btn-accent" data-action="start-turn">
          ${ICONS.play}
          <span>${g.isCarryover ? `המשך תור (${secs} שניות)` : 'התחל תור (דקה)'}</span>
        </button>
      </div>
    </main>
  `;
}

function renderPlaying() {
  const round = getCurrentRound(state);
  const team = getCurrentTeam(state);
  const speaker = getCurrentSpeaker(state);
  const g = state.game;
  const note = getNoteById(state, g.currentNoteId);
  const secs = Math.ceil(g.remainingMs / 1000);
  const ratio = Math.max(0, Math.min(1, g.remainingMs / Math.max(1000, g.turnDurationMs)));
  const skipsLeft = MAX_SKIPS_PER_TURN - g.skipsUsed;
  const remainingInBowl = g.bowl.length + g.skippedThisTurn.length;
  const guessedThisTurn = g.turnEvents.filter((e) => e.status === 'guessed').length;

  return `
    <main class="play-screen">
      <header class="top-bar">
        <span class="round-badge">
          <span class="round-dot" aria-hidden="true"></span>
          ${esc(round.name)} · ${esc(team.name)}${speaker ? ` · ${esc(speaker.name)}` : ''}
        </span>
        <div class="top-bar-group">
          ${muteButtonHtml()}
          <button id="btn-pause" class="icon-btn" data-action="pause-turn" aria-label="הפסקה" title="הפסקה (הפתקית תוסתר)">
            ${ICONS.pause}
          </button>
        </div>
      </header>

      <div class="timer-block">
        <div id="live-timer" class="timer-display ${secs <= 10 ? 'is-urgent' : ''}" aria-live="off">${formatClock(g.remainingMs)}</div>
        <div class="timer-bar" aria-hidden="true">
          <div id="live-timer-bar" class="timer-bar-fill ${secs <= 10 ? 'is-urgent' : ''}" style="transform: scaleX(${ratio})"></div>
        </div>
      </div>

      <section class="play-stage">
        <div class="note-card" id="active-note-card">
          <h1 class="note-word">${esc(note ? note.text : '')}</h1>
        </div>
        <div class="play-meta">
          <span>נוחשו בתור: <strong>${guessedThisTurn}</strong></span>
          <span>·</span>
          <span>נותרו בקערה: <strong>${remainingInBowl}</strong></span>
        </div>
      </section>

      <div class="play-controls">
        <button id="btn-correct" class="btn btn-correct" data-action="mark-correct">
          ${ICONS.check}
          <span>נכון!</span>
        </button>
        <button id="btn-skip" class="btn btn-skip" data-action="skip-note" ${skipsLeft <= 0 ? 'disabled' : ''}>
          ${ICONS.skip}
          <span>${skipsLeft > 0 ? `דלג (${skipsLeft})` : 'הדילוג נוצל'}</span>
        </button>
      </div>
    </main>
  `;
}

function renderPaused() {
  const round = getCurrentRound(state);
  const team = getCurrentTeam(state);
  const hasActiveNote = Boolean(state.game.currentNoteId);

  return `
    <main class="screen">
      <header class="top-bar">
        <span class="round-badge">
          <span class="round-dot" aria-hidden="true"></span>
          סיבוב ${round.number}/3 · ${esc(round.name)}
        </span>
        ${muteButtonHtml()}
      </header>

      <section class="gate-center">
        <div class="pause-shield" aria-hidden="true">${ICONS.eyeOff}</div>
        <h1 class="page-title">המשחק מושהה</h1>
        <div class="pause-clock">${formatClock(state.game.remainingMs)}</div>
        <p class="gate-rule">
          ${
            hasActiveNote
              ? `הפתקית של ${esc(team.name)} מוסתרת כדי שאף אחד לא יציץ.`
              : `תור ${esc(team.name)} בהמתנה.`
          }
        </p>
      </section>

      <div class="stack-actions">
        ${
          hasActiveNote
            ? `
              <button id="btn-resume-turn" class="btn btn-accent" data-action="resume-turn">
                ${ICONS.play}
                <span>המשך משחק</span>
              </button>
              <button id="btn-end-turn-early" class="btn btn-secondary" data-action="end-turn-early">
                ערוך / סיים תור עכשיו
              </button>
            `
            : `
              <button id="btn-back-to-turn-ready" class="btn btn-accent" data-action="go-turn-ready">
                חזרה לתור
              </button>
            `
        }

        ${
          state.ui.confirmReset
            ? `
              <div class="confirm-box">
                <p>לצאת לתפריט הראשי? (אפשר לחזור למשחק השמור אחר כך)</p>
                <div class="confirm-row">
                  <button class="btn btn-secondary btn-sm" data-action="cancel-exit">ביטול</button>
                  <button id="btn-confirm-exit" class="btn btn-danger-outline btn-sm" data-action="go-home">צא לתפריט</button>
                </div>
              </div>
            `
            : `<button class="btn btn-soft btn-sm" data-action="ask-exit">תפריט ראשי</button>`
        }
      </div>
    </main>
  `;
}

function renderTurnReview() {
  const round = getCurrentRound(state);
  const team = getCurrentTeam(state);
  const g = state.game;
  const guessedCount = g.turnEvents.filter((e) => e.status === 'guessed').length;

  let reasonText = 'נגמר הזמן!';
  if (g.turnEndedReason === 'bowl_empty') {
    reasonText =
      g.carryoverPendingMs >= 2000
        ? `הקערה נגמרה! נשמרו ${Math.ceil(g.carryoverPendingMs / 1000)} שניות לסיבוב הבא`
        : 'הקערה נגמרה — כל הכבוד!';
  } else if (g.turnEndedReason === 'manual') {
    reasonText = 'התור הסתיים ידנית';
  }

  return `
    <main class="screen">
      <header class="top-bar">
        <span class="round-badge">
          <span class="round-dot" aria-hidden="true"></span>
          סיבוב ${round.number}/3 · ${esc(round.name)}
        </span>
        ${muteButtonHtml()}
      </header>

      <div class="review-summary">
        <div>
          <span class="eyebrow">${esc(reasonText)}</span>
          <h1 class="page-title">${esc(team.name)}</h1>
        </div>
        <div class="review-points" dir="ltr">+${guessedCount}</div>
      </div>

      <p class="subtitle">לחצו על פתקית כדי לתקן טעות לחיצה לפני שמאשרים.</p>

      <div class="review-list">
        ${
          g.turnEvents.length === 0
            ? `<div class="empty-note">לא הוצגו פתקיות בתור הזה.</div>`
            : g.turnEvents
                .map((evt, idx) => {
                  const isGuessed = evt.status === 'guessed';
                  let subLabel = '';
                  if (evt.initialStatus === 'timeout') subLabel = 'הייתה על המסך בסיום הדקה';
                  else if (evt.initialStatus === 'skipped') subLabel = 'דולגה במהלך התור';
                  else if (evt.initialStatus === 'manual') subLabel = 'פתקית אחרונה בעת עצירה';
                  return `
                    <button
                      class="review-item ${isGuessed ? 'is-guessed' : ''}"
                      data-action="toggle-review-item"
                      data-index="${idx}"
                      aria-pressed="${isGuessed}"
                    >
                      <div>
                        <span class="review-word">${esc(evt.text)}</span>
                        ${subLabel ? `<span class="review-sub">${esc(subLabel)}</span>` : ''}
                      </div>
                      <span class="review-status">${isGuessed ? '✓ ניחשנו' : 'לקערה'}</span>
                    </button>
                  `;
                })
                .join('')
        }
      </div>

      <div class="stack-actions">
        <button id="btn-commit-review" class="btn btn-primary" data-action="commit-review">
          אישור והמשך
        </button>
      </div>
    </main>
  `;
}

function renderRoundEnd() {
  const completedIdx = state.game.lastCompletedRoundIndex ?? Math.max(0, state.game.roundIndex - 1);
  const completedRound = ROUNDS[completedIdx] || ROUNDS[0];
  const nextRound = getCurrentRound(state);
  const nextTeam = getCurrentTeam(state);
  const sorted = [...state.teams].sort((a, b) => getTeamTotal(b) - getTeamTotal(a));
  const secsLeft = Math.ceil(state.game.remainingMs / 1000);

  return `
    <main class="screen">
      <header class="top-bar">
        <span class="eyebrow">מעבר סיבוב</span>
        ${muteButtonHtml()}
      </header>

      <div>
        <span class="round-badge" data-accent="${completedRound.accent}">
          <span class="round-dot" aria-hidden="true"></span>
          סיבוב ${completedRound.number} הושלם
        </span>
        <h1 class="page-title" style="margin-top:12px;">סיימתם את «${esc(completedRound.name)}»!</h1>
      </div>

      <div class="leaderboard">
        ${sorted
          .map(
            (team, idx) => `
              <div class="leader-row">
                <div class="leader-left">
                  <span class="leader-rank">${idx + 1}</span>
                  <span class="leader-name">${esc(team.name)}</span>
                </div>
                <span class="leader-score">${getTeamTotal(team)}</span>
              </div>
            `
          )
          .join('')}
      </div>

      <div class="turn-rule-box" data-accent="${nextRound.accent}">
        <span class="eyebrow">הבא בתור · סיבוב ${nextRound.number} מתוך 3</span>
        <h2 style="margin:6px 0 8px;font-size:1.7rem;font-weight:900;color:var(--accent);">${esc(nextRound.name)}</h2>
        <p>${esc(nextRound.rule)}</p>
      </div>

      ${
        state.game.isCarryover
          ? `
            <div class="carryover-banner">
              זמן שנותר נשמר! ${esc(nextTeam.name)} ממשיכה את סיבוב ${nextRound.number} עם ${secsLeft} שניות.
            </div>
          `
          : ''
      }

      <div class="stack-actions">
        <button id="btn-go-next-round" class="btn btn-accent" data-action="go-turn-ready">
          המשך לסיבוב ${nextRound.number}: ${esc(nextRound.name)}
        </button>
      </div>
    </main>
  `;
}

function renderTimerMode() {
  const round = getCurrentRound(state);
  const team = getCurrentTeam(state);
  const tm = state.timerMode;
  const secs = Math.ceil(tm.remainingMs / 1000);
  const ratio = Math.max(0, Math.min(1, tm.remainingMs / Math.max(1000, tm.turnDurationMs)));
  const isRunning = tm.status === 'running';
  const isPaused = tm.status === 'paused';
  const isFinished = tm.status === 'finished';
  const isLastRound = state.game.roundIndex >= ROUNDS.length - 1;

  let statusText = 'מוכן להתחלה';
  if (isRunning) statusText = 'הזמן רץ';
  else if (isPaused) statusText = 'השעון מושהה';
  else if (isFinished) statusText = 'נגמר הזמן! עדכנו ניקוד והמשיכו';
  else if (tm.isCarryover) statusText = `ממשיכים עם ${secs} השניות שנשארו`;

  return `
    <main class="screen">
      <header class="top-bar">
        <button id="btn-timer-home" class="icon-btn" data-action="go-home" aria-label="חזרה לבית" title="תפריט ראשי">
          ${ICONS.back}
        </button>
        <span class="eyebrow">טיימר, סיבובים וניקוד</span>
        ${muteButtonHtml()}
      </header>

      <div class="round-tabs" role="tablist" aria-label="בחירת סוג סיבוב">
        ${ROUNDS.map(
          (r, idx) => `
            <button
              id="timer-round-${r.id}"
              role="tab"
              aria-selected="${idx === state.game.roundIndex}"
              data-accent="${r.accent}"
              class="round-tab ${idx === state.game.roundIndex ? 'is-active' : ''}"
              data-action="timer-set-round"
              data-round-index="${idx}"
            >
              <span class="round-tab-dot" aria-hidden="true"></span>
              <span>${r.number}. ${esc(r.name)}</span>
            </button>
          `
        ).join('')}
      </div>

      <div class="turn-rule-box" style="padding:12px 14px;">
        <p style="font-size:0.95rem;">${esc(round.rule)}</p>
      </div>

      <section style="display:flex;flex-direction:column;align-items:center;gap:10px;">
        ${
          tm.isCarryover
            ? `
              <div class="carryover-banner" style="padding:10px 14px;font-size:0.94rem;">
                שארית זמן נשמרה! ${esc(team.name)} ממשיכה את סיבוב ${round.number} עם ${secs} שניות.
              </div>
            `
            : `<span class="eyebrow">תור פעיל</span>`
        }
        <h1 class="turn-team-name" style="font-size:clamp(2.1rem,9.5vw,3rem);">${esc(team.name)}</h1>
        <div class="score-strip">
          ${state.teams
            .map(
              (t, idx) => `
                <button
                  class="score-pill ${idx === state.game.teamIndex ? 'is-current' : ''}"
                  data-action="timer-select-team"
                  data-team-index="${idx}"
                  aria-label="עבור ל${esc(t.name)}, ניקוד ${getTeamTotal(t)}"
                >
                  <span>${esc(t.name)}</span>
                  <strong>${getTeamTotal(t)}</strong>
                </button>
              `
            )
            .join('')}
        </div>
      </section>

      <section class="timer-hero-card">
        <div id="live-timer" class="timer-giant ${secs <= 10 && isRunning ? 'is-urgent' : ''}" aria-live="off">${formatClock(tm.remainingMs)}</div>
        <div class="timer-bar" aria-hidden="true">
          <div id="live-timer-bar" class="timer-bar-fill ${secs <= 10 && isRunning ? 'is-urgent' : ''}" style="transform: scaleX(${ratio})"></div>
        </div>
        <span class="timer-status-text">${esc(statusText)}</span>

        <div class="timer-action-row">
          <button
            id="btn-timer-toggle"
            class="btn ${isRunning ? 'btn-secondary' : 'btn-accent'}"
            data-action="timer-toggle"
          >
            ${isRunning ? ICONS.pause : ICONS.play}
            <span>${isRunning ? 'הפסקה' : isPaused ? 'המשך' : isFinished ? 'התחל דקה חדשה' : tm.isCarryover ? `התחל (${secs} שנ׳)` : 'התחל דקה'}</span>
          </button>

          <button
            id="btn-timer-reset"
            class="btn btn-soft"
            data-action="timer-reset-ask"
            ${tm.status === 'idle' && !tm.isCarryover && tm.remainingMs === TURN_DURATION_MS ? 'disabled' : ''}
          >
            איפוס לדקה
          </button>
        </div>

        ${
          state.ui.confirmTimerReset
            ? `
              <div class="confirm-box" style="width:100%;" role="alertdialog" aria-label="אישור איפוס שעון">
                <p>לאפס את השעון לדקה חדשה? הזמן שנשאר (${formatClock(tm.remainingMs)}) יימחק.</p>
                <div class="confirm-row">
                  <button id="btn-timer-reset-cancel" class="btn btn-secondary btn-sm" data-action="timer-reset-cancel">ביטול</button>
                  <button id="btn-timer-reset-confirm" class="btn btn-danger-outline btn-sm" data-action="timer-reset-confirm">אפס לדקה</button>
                </div>
              </div>
            `
            : ''
        }
      </section>

      <section class="score-counter-card">
        <span class="section-label">כמה פתקיות הצליחו בתור הזה?</span>
        <div class="score-counter-controls">
          <button
            id="btn-timer-minus"
            class="score-counter-btn"
            data-action="timer-point"
            data-delta="-1"
            aria-label="הפחת נקודה"
            ${tm.turnPoints <= 0 ? 'disabled' : ''}
          >−</button>
          <span id="timer-turn-points" class="score-counter-val">${tm.turnPoints}</span>
          <button
            id="btn-timer-plus"
            class="score-counter-btn is-plus"
            data-action="timer-point"
            data-delta="1"
            aria-label="הוסף נקודה"
          >+</button>
        </div>
      </section>

      <div class="stack-actions">
        <button id="btn-timer-next-turn" class="btn btn-primary" data-action="timer-next-turn">
          ${tm.turnPoints > 0 ? `שמור <span class="ltr-num">+${tm.turnPoints}</span> ועבור לתור הבא` : 'עבור לקבוצה הבאה'}
        </button>
        <button id="btn-timer-next-round" class="btn btn-soft btn-sm" data-action="timer-next-round">
          ${
            isLastRound
              ? 'סיום משחק ותוצאות סופיות'
              : `נגמרה הקערה? מעבר לסיבוב ${state.game.roundIndex + 2}: ${esc(ROUNDS[state.game.roundIndex + 1].name)}`
          }
        </button>
      </div>
    </main>
  `;
}

function renderGameOver() {
  const sorted = [...state.teams].sort((a, b) => getTeamTotal(b) - getTeamTotal(a));
  const topScore = getTeamTotal(sorted[0]);
  const winners = sorted.filter((t) => getTeamTotal(t) === topScore);
  const isTie = winners.length > 1;
  const isTimerOnly = state.setup.appMode === 'timer';

  return `
    <main class="screen">
      <header class="top-bar">
        <span class="eyebrow">תוצאות סופיות</span>
        ${muteButtonHtml()}
      </header>

      <div>
        <span class="eyebrow">${isTie ? 'משחק צמוד!' : 'המנצחת הגדולה'}</span>
        <h1 class="page-title" style="margin-top:6px;">
          ${isTie ? `תיקו בין ${winners.map((w) => esc(w.name)).join(' ו-')}` : esc(winners[0].name)}
        </h1>
      </div>

      <div class="leaderboard">
        ${sorted
          .map((team, idx) => {
            const total = getTeamTotal(team);
            const isWin = total === topScore;
            return `
              <div class="leader-row ${isWin ? 'is-winner' : ''}">
                <div class="leader-left">
                  <span class="leader-rank">${idx + 1}</span>
                  <span class="leader-name">${esc(team.name)}</span>
                </div>
                <span class="leader-score">${total}</span>
              </div>
            `;
          })
          .join('')}
      </div>

      <section class="section-block">
        <span class="section-label">פירוט לפי סיבוב</span>
        <div class="breakdown-table-wrap">
          <table class="breakdown-table">
            <thead>
              <tr>
                <th>קבוצה</th>
                ${ROUNDS.map((r) => `<th>${esc(r.name)}</th>`).join('')}
                <th>סה״כ</th>
              </tr>
            </thead>
            <tbody>
              ${sorted
                .map(
                  (team) => `
                    <tr>
                      <td>${esc(team.name)}</td>
                      <td>${team.roundScores[0] || 0}</td>
                      <td>${team.roundScores[1] || 0}</td>
                      <td>${team.roundScores[2] || 0}</td>
                      <td class="breakdown-total">${getTeamTotal(team)}</td>
                    </tr>
                  `
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </section>

      <div class="stack-actions">
        <button id="btn-replay-same" class="btn btn-primary" data-action="replay-same">
          ${isTimerOnly ? 'שחק שוב (טיימר בלבד)' : `שחק שוב עם אותן פתקיות (${state.notes.length})`}
        </button>
        <button id="btn-new-game" class="btn btn-secondary" data-action="new-fresh-game">
          משחק חדש לגמרי
        </button>
      </div>
    </main>
  `;
}

function render() {
  const accent = getAccent();
  appEl.setAttribute('data-accent', accent);

  switch (state.screen) {
    case 'home':
      appEl.innerHTML = renderHome();
      break;
    case 'setup':
      appEl.innerHTML = renderSetup();
      break;
    case 'room_setup':
      appEl.innerHTML = renderRoomSetup({
        setup: state.setup,
        loading: roomLoading,
        error: roomError,
        muteHtml: muteButtonHtml(),
        icons: ICONS,
        esc,
      });
      break;
    case 'room_host_lobby':
      appEl.innerHTML = renderRoomHostLobby({
        roomCtx,
        setup: state.setup,
        loading: roomLoading,
        error: roomError,
        muteHtml: muteButtonHtml(),
        icons: ICONS,
        esc,
      });
      break;
    case 'room_join':
      appEl.innerHTML = renderRoomJoin({
        joinDraft,
        loading: roomLoading,
        error: roomError,
        muteHtml: muteButtonHtml(),
        icons: ICONS,
        esc,
      });
      break;
    case 'room_guest_entry':
      appEl.innerHTML = renderRoomGuestEntry({
        roomCtx,
        loading: roomLoading,
        error: roomError,
        muteHtml: muteButtonHtml(),
        icons: ICONS,
        esc,
      });
      break;
    case 'team_assign':
      appEl.innerHTML = renderTeamAssign({
        state,
        assignDraftName,
        assignError,
        muteHtml: muteButtonHtml(),
        icons: ICONS,
        esc,
      });
      break;
    case 'timer_mode':
      appEl.innerHTML = renderTimerMode();
      break;
    case 'note_entry':
      appEl.innerHTML = renderNoteEntry();
      if (state.entry.phase === 'writing') {
        const input = document.getElementById('note-input');
        if (input) {
          input.focus();
          const len = input.value.length;
          input.setSelectionRange(len, len);
        }
      }
      break;
    case 'bowl_ready':
      appEl.innerHTML = renderBowlReady();
      break;
    case 'turn_ready':
      appEl.innerHTML = renderTurnReady();
      break;
    case 'playing':
      appEl.innerHTML = renderPlaying();
      break;
    case 'paused':
      appEl.innerHTML = renderPaused();
      break;
    case 'turn_review':
      appEl.innerHTML = renderTurnReview();
      break;
    case 'round_end':
      appEl.innerHTML = renderRoundEnd();
      break;
    case 'game_over':
      appEl.innerHTML = renderGameOver();
      break;
    default:
      state.screen = 'home';
      appEl.innerHTML = renderHome();
  }
}

/* ==========================================================================
   טיפול באירועים (Delegation)
   ========================================================================== */

appEl.addEventListener('click', async (event) => {
  const target = event.target.closest('[data-action]');
  if (!target || target.disabled) return;

  unlockAudio();
  const action = target.dataset.action;

  switch (action) {
    case 'toggle-mute':
      state.muted = !state.muted;
      persist();
      render();
      break;

    case 'go-home':
      if (state.screen === 'timer_mode' && state.timerMode.status === 'running') {
        pauseTimerMode();
      } else {
        stopTimerLoop();
        releaseWakeLock();
      }
      stopRoomListeners();
      roomError = '';
      if (state.screen === 'timer_mode' && hasSavedGame(state)) {
        state.ui.resumeScreen = 'timer_mode';
      } else if (
        state.notes.length > 0 &&
        ['note_entry', 'bowl_ready', 'turn_ready', 'playing', 'paused', 'turn_review', 'round_end', 'team_assign'].includes(state.screen)
      ) {
        state.ui.resumeScreen = state.screen === 'playing' ? 'paused' : state.screen;
      }
      state.screen = 'home';
      state.ui.confirmReset = false;
      persist();
      render();
      break;

    case 'resume-saved': {
      const targetScreen = state.ui.resumeScreen || (state.setup.appMode === 'timer' ? 'timer_mode' : 'paused');
      if (targetScreen === 'timer_mode' && state.setup.appMode === 'timer') {
        state.screen = 'timer_mode';
        state.ui.resumeScreen = null;
        persist();
        render();
      } else if (state.notes.length > 0) {
        state.screen = targetScreen === 'playing' ? 'paused' : targetScreen;
        state.ui.resumeScreen = null;
        persist();
        render();
      }
      break;
    }

    case 'choose-app-mode':
      stopTimerLoop();
      releaseWakeLock();
      state.setup.appMode = target.dataset.appMode === 'timer' ? 'timer' : 'digital';
      state.screen = 'setup';
      persist();
      render();
      break;

    case 'set-app-mode':
      state.setup.appMode = target.dataset.appMode === 'timer' ? 'timer' : 'digital';
      persist();
      render();
      break;

    case 'go-setup':
      stopTimerLoop();
      releaseWakeLock();
      state.screen = 'setup';
      persist();
      render();
      break;

    case 'add-team':
      addTeam(state);
      persist();
      render();
      break;

    case 'remove-team':
      removeTeam(state, target.dataset.teamId);
      persist();
      render();
      break;

    case 'set-note-mode':
      state.setup.noteMode = target.dataset.mode === 'quick' ? 'quick' : 'custom';
      persist();
      render();
      break;

    case 'step': {
      const field = target.dataset.field;
      const delta = Number(target.dataset.delta || 0);
      if (field === 'playerCount') {
        state.setup.playerCount = Math.max(2, Math.min(12, state.setup.playerCount + delta));
      } else if (field === 'notesPerPlayer') {
        state.setup.notesPerPlayer = Math.max(1, Math.min(10, state.setup.notesPerPlayer + delta));
      } else if (field === 'roomNotesPerPlayer') {
        state.setup.roomNotesPerPlayer = Math.max(1, Math.min(10, (state.setup.roomNotesPerPlayer || 4) + delta));
      } else if (field === 'quickWordCount') {
        state.setup.quickWordCount = Math.max(8, Math.min(60, state.setup.quickWordCount + delta));
      }
      persist();
      render();
      break;
    }

    case 'toggle-category': {
      const catId = target.dataset.categoryId;
      const list = state.setup.selectedCategoryIds;
      if (list.includes(catId)) {
        if (list.length === 1) {
          showToast('חובה לבחור לפחות קטגוריה אחת');
          return;
        }
        state.setup.selectedCategoryIds = list.filter((id) => id !== catId);
      } else {
        state.setup.selectedCategoryIds = [...list, catId];
      }
      persist();
      render();
      break;
    }

    case 'finish-setup':
      if (state.setup.appMode === 'timer') {
        initTimerMode(state);
        persist();
        render();
        break;
      }
      prepareFreshGame(state, false);
      if (state.setup.noteMode === 'quick') {
        addRandomNotesFromBank(state, state.setup.quickWordCount);
        prepareFreshGame(state, true);
        state.screen = 'bowl_ready';
      } else {
        state.entry = {
          currentPlayerIndex: 0,
          phase: 'gate',
          draftNote: '',
          error: '',
        };
        state.screen = 'note_entry';
      }
      persist();
      render();
      break;

    case 'back-from-entry':
      state.screen = 'setup';
      persist();
      render();
      break;

    case 'entry-start-writing':
      state.entry.phase = 'writing';
      state.entry.error = '';
      persist();
      render();
      break;

    case 'entry-back-gate':
      state.entry.phase = 'gate';
      state.entry.error = '';
      persist();
      render();
      break;

    case 'fill-player-notes': {
      const added = fillCurrentPlayerFromBank(state);
      state.entry.error = '';
      state.entry.draftNote = '';
      if (added.length > 0) {
        showToast(`נוספו ${added.length} פתקיות מהמאגר`);
      }
      persist();
      render();
      break;
    }

    case 'delete-note':
      state.notes = state.notes.filter((n) => n.id !== target.dataset.noteId);
      state.entry.error = '';
      persist();
      render();
      break;

    case 'finish-player-notes': {
      const nextPlayer = state.entry.currentPlayerIndex + 1;
      if (nextPlayer < state.setup.playerCount) {
        state.entry.currentPlayerIndex = nextPlayer;
        state.entry.phase = 'gate';
        state.entry.draftNote = '';
        state.entry.error = '';
      } else {
        prepareFreshGame(state, true);
        state.screen = 'bowl_ready';
      }
      persist();
      render();
      break;
    }

    case 'skip-remaining-to-bowl': {
      const targetTotal = state.setup.playerCount * state.setup.notesPerPlayer;
      const needed = Math.max(0, targetTotal - state.notes.length);
      if (needed > 0) {
        addRandomNotesFromBank(state, needed);
      } else if (state.notes.length === 0) {
        addRandomNotesFromBank(state, 16);
      }
      prepareFreshGame(state, true);
      state.screen = 'bowl_ready';
      showToast('הקערה הושלמה מהמאגר המובנה');
      persist();
      render();
      break;
    }

    case 'add-bank-notes': {
      const count = Number(target.dataset.count || 4);
      const added = addRandomNotesFromBank(state, count);
      prepareFreshGame(state, true);
      if (added.length > 0) {
        showToast(`נוספו ${added.length} פתקיות חדשות לקערה`);
      } else {
        showToast('כל הפתקיות בקטגוריות שנבחרו כבר בקערה');
      }
      persist();
      render();
      break;
    }

    case 'go-turn-ready':
      state.screen = 'turn_ready';
      state.ui.confirmReset = false;
      persist();
      render();
      break;

    case 'open-menu-from-ready':
      state.screen = 'paused';
      state.ui.confirmReset = false;
      persist();
      render();
      break;

    case 'start-turn':
      if (!startTurn(state)) {
        showToast('אין פתקיות בקערה');
        return;
      }
      playStart(state.muted);
      persist();
      render();
      startTimerLoop();
      break;

    case 'mark-correct':
      handleCorrect();
      break;

    case 'skip-note':
      handleSkip();
      break;

    case 'pause-turn':
      pauseActiveTurn();
      break;

    case 'resume-turn':
      resumeActiveTurn();
      break;

    case 'end-turn-early':
      stopTimerLoop();
      releaseWakeLock();
      endTurnManually(state, state.game.remainingMs);
      persist();
      render();
      break;

    case 'ask-exit':
      state.ui.confirmReset = true;
      render();
      break;

    case 'cancel-exit':
      state.ui.confirmReset = false;
      render();
      break;

    case 'toggle-review-item':
      toggleTurnEventStatus(state, Number(target.dataset.index));
      persist();
      render();
      break;

    case 'commit-review': {
      const nextScreen = commitTurnReview(state);
      if (nextScreen === 'game_over') {
        playRoundComplete(state.muted);
      }
      persist();
      render();
      break;
    }

    case 'timer-set-round':
      stopTimerLoop();
      releaseWakeLock();
      state.ui.confirmTimerReset = false;
      setTimerRound(state, Number(target.dataset.roundIndex));
      persist();
      render();
      break;

    case 'timer-select-team':
      if (state.timerMode.status === 'running') {
        pauseTimerMode();
      }
      state.ui.confirmTimerReset = false;
      state.game.teamIndex = Number(target.dataset.teamIndex);
      persist();
      render();
      break;

    case 'timer-toggle':
      state.ui.confirmTimerReset = false;
      if (state.timerMode.status === 'running') {
        pauseTimerMode();
      } else {
        startOrResumeTimerMode();
      }
      break;

    case 'timer-reset-ask':
      if (state.timerMode.status === 'running') {
        pauseTimerMode();
      }
      state.ui.confirmTimerReset = true;
      render();
      break;

    case 'timer-reset-cancel':
      state.ui.confirmTimerReset = false;
      render();
      break;

    case 'timer-reset-confirm':
      stopTimerLoop();
      releaseWakeLock();
      state.ui.confirmTimerReset = false;
      resetTimerClock(state);
      playPause(state.muted);
      persist();
      render();
      break;

    case 'timer-point': {
      const delta = Number(target.dataset.delta || 0);
      const next = Math.max(0, state.timerMode.turnPoints + delta);
      if (next !== state.timerMode.turnPoints) {
        state.timerMode.turnPoints = next;
        if (delta > 0) playCorrect(state.muted);
        persist();
        const valEl = document.getElementById('timer-turn-points');
        const minusEl = document.getElementById('btn-timer-minus');
        const nextBtn = document.getElementById('btn-timer-next-turn');
        if (valEl) valEl.textContent = String(next);
        if (minusEl) minusEl.disabled = next <= 0;
        if (nextBtn) {
          nextBtn.innerHTML = next > 0 ? `שמור <span class="ltr-num">+${next}</span> ועבור לתור הבא` : 'עבור לקבוצה הבאה';
        }
      }
      break;
    }

    case 'timer-next-turn':
      stopTimerLoop();
      releaseWakeLock();
      state.ui.confirmTimerReset = false;
      commitTimerTurn(state, true);
      persist();
      render();
      break;

    case 'timer-next-round': {
      if (state.timerMode.status === 'running') {
        state.timerMode.remainingMs = Math.max(0, turnDeadlinePerf - performance.now());
      }
      stopTimerLoop();
      releaseWakeLock();
      state.ui.confirmTimerReset = false;
      const outcome = advanceTimerRound(state, true);
      playRoundComplete(state.muted);
      if (outcome === 'next_round' && state.timerMode.isCarryover) {
        showToast(`שארית זמן נשמרה: ${Math.ceil(state.timerMode.remainingMs / 1000)} שניות`);
      }
      persist();
      render();
      break;
    }

    case 'replay-same':
      if (state.setup.appMode === 'timer') {
        initTimerMode(state);
      } else {
        prepareFreshGame(state, true);
        state.screen = 'turn_ready';
      }
      persist();
      render();
      break;

    case 'new-fresh-game': {
      const prevMode = state.setup.appMode;
      stopTimerLoop();
      releaseWakeLock();
      stopRoomListeners();
      clearRoomSession();
      clearSavedState();
      state = createDefaultState();
      state.setup.appMode = prevMode;
      state.screen = prevMode === 'room' ? 'room_setup' : 'setup';
      persist();
      render();
      break;
    }

    case 'go-room-setup':
      stopTimerLoop();
      releaseWakeLock();
      stopRoomListeners();
      state.setup.appMode = 'room';
      roomError = '';
      state.screen = 'room_setup';
      persist();
      render();
      break;

    case 'go-room-join':
      stopTimerLoop();
      releaseWakeLock();
      stopRoomListeners();
      roomError = '';
      state.screen = 'room_join';
      render();
      break;

    case 'room-create': {
      roomLoading = true;
      roomError = '';
      render();
      try {
        const created = await createRoom({
          notesPerPlayer: state.setup.roomNotesPerPlayer || 4,
          selectedCategoryIds: state.setup.selectedCategoryIds,
          hostName: state.setup.hostName || 'מארח',
        });
        roomCtx = {
          role: 'host',
          code: created.code,
          salt: created.salt,
          status: 'open',
          expired: false,
          expiresAtMs: created.expiresAtMs,
          notesPerPlayer: created.notesPerPlayer,
          selectedCategoryIds: created.selectedCategoryIds,
          totalNotes: 0,
          hostPlayerId: created.hostPlayerId,
          playerId: created.hostPlayerId,
          playerName: state.setup.hostName || 'מארח',
          done: false,
          players: [],
          myNotes: [],
          draftNote: '',
        };
        persistRoomSessionNow();
        attachHostListeners(created.code);
        state.screen = 'room_host_lobby';
      } catch (err) {
        roomError = mapRoomError(err);
      } finally {
        roomLoading = false;
        render();
      }
      break;
    }

    case 'room-copy-link': {
      const url = new URL(window.location.href);
      url.search = '';
      url.hash = '';
      url.searchParams.set('room', roomCtx.code);
      try {
        await navigator.clipboard.writeText(url.toString());
        showToast('הקישור הועתק! שלחו לחברים');
      } catch {
        showToast(`קוד חדר: ${roomCtx.code}`);
      }
      break;
    }

    case 'room-leave-confirm':
      stopRoomListeners();
      clearRoomSession();
      roomError = '';
      state.screen = 'home';
      persist();
      render();
      break;

    case 'room-guest-exit':
      stopRoomListeners();
      clearRoomSession();
      roomError = '';
      roomCtx.code = '';
      roomCtx.myNotes = [];
      state.screen = 'home';
      render();
      break;

    case 'room-fill-mine': {
      const needed = Math.max(0, roomCtx.notesPerPlayer - roomCtx.myNotes.length);
      if (needed === 0) break;
      roomLoading = true;
      roomError = '';
      render();
      try {
        const added = await addBankNotesToRoom({
          code: roomCtx.code,
          salt: roomCtx.salt,
          expiresAtMs: roomCtx.expiresAtMs,
          authorId: roomCtx.playerId,
          categoryIds: roomCtx.selectedCategoryIds,
          count: needed,
          enforceQuota: true,
          existingTexts: roomCtx.myNotes.map((n) => n.text),
        });
        roomCtx.myNotes = [...roomCtx.myNotes, ...added];
        roomCtx.draftNote = '';
        if (added.length > 0) {
          showToast(`נוספו ${added.length} פתקיות מהמאגר`);
        } else {
          roomError = 'לא הצלחנו להוסיף פתקיות נוספות מהמאגר.';
        }
      } catch (err) {
        roomError = mapRoomError(err);
      } finally {
        roomLoading = false;
        render();
      }
      break;
    }

    case 'room-add-bank': {
      const count = Number(target.dataset.count || 4);
      roomLoading = true;
      roomError = '';
      render();
      try {
        const added = await addBankNotesToRoom({
          code: roomCtx.code,
          salt: roomCtx.salt,
          expiresAtMs: roomCtx.expiresAtMs,
          authorId: createBankAuthorId(),
          categoryIds: roomCtx.selectedCategoryIds,
          count,
          enforceQuota: false,
          existingTexts: roomCtx.myNotes.map((n) => n.text),
        });
        if (added.length > 0) {
          showToast(`נוספו ${added.length} פתקיות לקערה`);
        } else {
          showToast('לא נותרו פתקיות חדשות בקטגוריות שנבחרו');
        }
      } catch (err) {
        roomError = mapRoomError(err);
      } finally {
        roomLoading = false;
        render();
      }
      break;
    }

    case 'room-delete-note': {
      const noteId = target.dataset.noteId;
      const hash = target.dataset.hash;
      roomLoading = true;
      roomError = '';
      render();
      try {
        const res = await deleteNoteFromRoom({
          code: roomCtx.code,
          authorId: roomCtx.playerId,
          noteId,
          hash,
        });
        if (res.ok) {
          roomCtx.myNotes = roomCtx.myNotes.filter((n) => n.id !== noteId);
        } else {
          roomError = res.error;
        }
      } finally {
        roomLoading = false;
        render();
      }
      break;
    }

    case 'room-remove-player': {
      const pid = target.dataset.playerId;
      if (!pid || pid === roomCtx.hostPlayerId) break;
      try {
        await removePlayerFromRoom({ code: roomCtx.code, playerId: pid });
        showToast('השחקן הוסר מהלובי');
      } catch (err) {
        roomError = mapRoomError(err);
        render();
      }
      break;
    }

    case 'room-guest-toggle-done': {
      const doneVal = target.dataset.done === 'true';
      roomLoading = true;
      roomError = '';
      render();
      try {
        await setPlayerDone({ code: roomCtx.code, playerId: roomCtx.playerId, done: doneVal });
        roomCtx.done = doneVal;
        persistRoomSessionNow();
      } catch (err) {
        roomError = mapRoomError(err);
      } finally {
        roomLoading = false;
        render();
      }
      break;
    }

    case 'room-close-and-assign': {
      roomLoading = true;
      roomError = '';
      render();
      try {
        const pulled = await closeRoomAndPullNotes(roomCtx.code);
        stopRoomListeners();
        clearRoomSession();
        if (pulled.notes.length === 0) {
          roomError = 'אין פתקיות בקערה עדיין — הוסיפו לפחות פתקית אחת.';
          break;
        }
        state.setup.appMode = 'room';
        state.notes = pulled.notes;
        prepareFreshGame(state, true);
        const playersForTeams = pulled.players.map((p) => ({ id: p.id, name: p.name }));
        shufflePlayersIntoTeams(state, playersForTeams, 2);
        assignDraftName = '';
        assignError = '';
        state.screen = 'team_assign';
        persist();
      } catch (err) {
        roomError = mapRoomError(err);
      } finally {
        roomLoading = false;
        render();
      }
      break;
    }

    case 'assign-team-count': {
      const delta = Number(target.dataset.delta || 0);
      setTeamCountForAssign(state, state.teams.length + delta);
      persist();
      render();
      break;
    }

    case 'assign-shuffle': {
      const players = getAllAssignedPlayers(state);
      shufflePlayersIntoTeams(state, players, state.teams.length);
      showToast('הקבוצות עורבבו מחדש');
      persist();
      render();
      break;
    }

    case 'assign-remove-player':
      removeAssignedPlayer(state, target.dataset.playerId);
      persist();
      render();
      break;

    case 'assign-start-game':
      if (!allAssignedTeamsValid(state)) {
        assignError = 'ודאו שבכל קבוצה יש לפחות שחקן אחד.';
        render();
        break;
      }
      prepareFreshGame(state, true);
      state.screen = 'turn_ready';
      persist();
      render();
      break;

    default:
      break;
  }
});

function createBankAuthorId() {
  return `bank_pool_${roomCtx.code}`;
}

appEl.addEventListener('change', (event) => {
  const moveSelect = event.target.closest('[data-move-player]');
  if (moveSelect) {
    movePlayerToTeam(state, moveSelect.dataset.movePlayer, moveSelect.value);
    assignError = '';
    persist();
    render();
  }
});

appEl.addEventListener('input', (event) => {
  const teamInput = event.target.closest('[data-team-input]');
  if (teamInput) {
    const teamId = teamInput.dataset.teamInput;
    const team = state.teams.find((t) => t.id === teamId);
    if (team) {
      team.name = teamInput.value;
      persist();
    }
    return;
  }

  const roomField = event.target.closest('[data-room-input]');
  if (roomField && roomField.dataset.roomInput === 'hostName') {
    state.setup.hostName = roomField.value;
    persist();
    return;
  }

  if (event.target.id === 'join-code-input') {
    joinDraft.code = event.target.value.replace(/\D/g, '').slice(0, 4);
    event.target.value = joinDraft.code;
    return;
  }

  if (event.target.id === 'join-name-input') {
    joinDraft.name = event.target.value;
    return;
  }

  if (event.target.id === 'room-note-input') {
    roomCtx.draftNote = event.target.value;
    if (roomError) {
      roomError = '';
      const errEl = appEl.querySelector('.form-error');
      if (errEl) errEl.remove();
    }
    return;
  }

  if (event.target.id === 'assign-player-input') {
    assignDraftName = event.target.value;
    if (assignError) assignError = '';
    return;
  }

  if (event.target.id === 'note-input') {
    state.entry.draftNote = event.target.value;
    if (state.entry.error) {
      state.entry.error = '';
      const errEl = appEl.querySelector('.form-error');
      if (errEl) errEl.remove();
    }
  }
});

appEl.addEventListener('submit', async (event) => {
  if (event.target.id === 'room-join-form') {
    event.preventDefault();
    unlockAudio();
    roomLoading = true;
    roomError = '';
    render();
    try {
      const prev = loadRoomSession();
      const reuseId = prev?.role === 'guest' && prev?.code === joinDraft.code ? prev.playerId : null;
      const joined = await joinRoom({
        code: joinDraft.code,
        playerName: joinDraft.name,
        existingPlayerId: reuseId,
      });
      roomCtx = {
        role: 'guest',
        code: joined.room.code,
        salt: joined.room.salt,
        status: joined.room.status,
        expired: false,
        expiresAtMs: joined.room.expiresAtMs,
        notesPerPlayer: joined.room.notesPerPlayer,
        selectedCategoryIds: joined.room.selectedCategoryIds,
        totalNotes: joined.room.totalNotes,
        hostPlayerId: '',
        playerId: joined.playerId,
        playerName: joined.playerName,
        done: joined.done,
        players: [],
        myNotes: joined.myNotes,
        draftNote: '',
      };
      persistRoomSessionNow();
      attachGuestListeners(roomCtx.code);
      state.screen = 'room_guest_entry';
      // מנקים פרמטר ?room= מהכתובת כדי לא להיתקע בלולאה
      if (window.history?.replaceState) {
        const clean = new URL(window.location.href);
        clean.searchParams.delete('room');
        window.history.replaceState({}, '', clean.toString());
      }
    } catch (err) {
      roomError = err?.code ? mapRoomError(err) : err?.message || mapRoomError(err);
    } finally {
      roomLoading = false;
      render();
    }
    return;
  }

  if (event.target.id === 'room-note-form') {
    event.preventDefault();
    unlockAudio();
    if (roomLoading) return;
    roomLoading = true;
    roomError = '';
    const text = roomCtx.draftNote;
    render();
    try {
      const res = await submitNoteToRoom({
        code: roomCtx.code,
        salt: roomCtx.salt,
        expiresAtMs: roomCtx.expiresAtMs,
        authorId: roomCtx.playerId,
        text,
        source: 'player',
        enforceQuota: true,
      });
      if (!res.ok) {
        roomError = res.error;
      } else {
        roomCtx.myNotes = [...roomCtx.myNotes, res.note];
        roomCtx.draftNote = '';
      }
    } finally {
      roomLoading = false;
      render();
    }
    return;
  }

  if (event.target.id === 'assign-add-player-form') {
    event.preventDefault();
    const ok = addManualPlayerToTeam(state, state.teams[state.teams.length - 1]?.id, assignDraftName);
    if (!ok) {
      assignError = 'כתבו שם שחקן לפני ההוספה.';
    } else {
      assignDraftName = '';
      assignError = '';
      persist();
    }
    render();
    return;
  }

  if (event.target.id !== 'note-entry-form') return;
  event.preventDefault();
  unlockAudio();

  const res = addPlayerNote(state, state.entry.draftNote);
  if (!res.ok) {
    state.entry.error = res.error;
    render();
    return;
  }

  state.entry.draftNote = '';
  state.entry.error = '';
  persist();
  render();
});

// קיצורי מקלדת נוחים לשימוש במחשב (בלי להפריע בזמן הקלדה בשדות טקסט)
window.addEventListener('keydown', (event) => {
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

  if (state.screen === 'playing') {
    if (event.code === 'Space' || event.code === 'Enter') {
      event.preventDefault();
      handleCorrect();
    } else if (event.key === 's' || event.key === 'S' || event.key === 'ד') {
      event.preventDefault();
      handleSkip();
    } else if (event.key === 'p' || event.key === 'P' || event.key === 'Escape' || event.key === 'פ') {
      event.preventDefault();
      pauseActiveTurn();
    }
  } else if (state.screen === 'paused' && state.game.currentNoteId) {
    if (event.key === 'p' || event.key === 'P' || event.key === 'Escape' || event.code === 'Space') {
      event.preventDefault();
      resumeActiveTurn();
    }
  } else if (state.screen === 'timer_mode') {
    if (event.code === 'Space' || event.key === 'p' || event.key === 'P' || event.key === 'Escape' || event.key === 'פ') {
      event.preventDefault();
      if (state.timerMode.status === 'running') pauseTimerMode();
      else startOrResumeTimerMode();
    } else if (event.key === '+' || event.key === '=' || event.key === 'ArrowUp') {
      event.preventDefault();
      const plusBtn = document.getElementById('btn-timer-plus');
      if (plusBtn) plusBtn.click();
    } else if (event.key === '-' || event.key === 'ArrowDown') {
      event.preventDefault();
      const minusBtn = document.getElementById('btn-timer-minus');
      if (minusBtn && !minusBtn.disabled) minusBtn.click();
    }
  }
});

// השהיה בטוחה אם המשתמש עובר אפליקציה בטלפון באמצע תור
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    if (state.screen === 'playing') pauseActiveTurn();
    else if (state.screen === 'timer_mode' && state.timerMode.status === 'running') pauseTimerMode();
  }
});

// אתחול חכם: קישור הצטרפות (?room=XXXX) או שחזור סשן חדר פעיל
async function bootstrapApp() {
  const params = new URLSearchParams(window.location.search);
  const urlRoom = params.get('room');
  if (urlRoom && /^\d{4}$/.test(urlRoom.trim())) {
    joinDraft.code = urlRoom.trim();
    const saved = loadRoomSession();
    if (saved?.playerName) joinDraft.name = saved.playerName;
    state.screen = 'room_join';
    render();
    return;
  }

  const savedSession = loadRoomSession();
  if (savedSession && savedSession.code) {
    roomCtx = {
      ...roomCtx,
      role: savedSession.role,
      code: savedSession.code,
      salt: savedSession.salt,
      notesPerPlayer: savedSession.notesPerPlayer || 4,
      selectedCategoryIds: savedSession.selectedCategoryIds || state.setup.selectedCategoryIds,
      expiresAtMs: savedSession.expiresAtMs || 0,
      hostPlayerId: savedSession.hostPlayerId || '',
      playerId: savedSession.playerId || '',
      playerName: savedSession.playerName || '',
      done: Boolean(savedSession.done),
      status: 'open',
      expired: false,
      myNotes: [],
      draftNote: '',
    };

    if (savedSession.role === 'host' && state.screen === 'room_host_lobby') {
      attachHostListeners(savedSession.code);
      render();
      try {
        roomCtx.myNotes = await fetchMyRoomNotes(savedSession.code, savedSession.playerId);
        render();
      } catch {
        // ממשיכים בשקט
      }
      return;
    }

    if (savedSession.role === 'guest' && state.screen === 'room_guest_entry') {
      attachGuestListeners(savedSession.code);
      render();
      try {
        roomCtx.myNotes = await fetchMyRoomNotes(savedSession.code, savedSession.playerId);
        render();
      } catch {
        // ממשיכים בשקט
      }
      return;
    }
  }

  // אם אין סשן חדר תואם למסך שנשמר — חוזרים לבית בצורה נקייה
  if (['room_host_lobby', 'room_guest_entry'].includes(state.screen)) {
    state.screen = 'home';
  }
  render();
}

bootstrapApp();
