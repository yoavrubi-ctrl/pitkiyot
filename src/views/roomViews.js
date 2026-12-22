/**
 * תצוגות חדר משותף (קוד 4 ספרות) ומסך חלוקה לקבוצות (כולל אי-זוגיות כמו 2 נגד 3)
 * עיצוב מינימליסטי ונקי — ללא אזכור טכנולוגיית הענן בממשק המשתמש.
 */

import { WORD_CATEGORIES } from '../data/words.js';
import { allAssignedTeamsValid, getAllAssignedPlayers } from '../state.js';

function getJoinUrl(code) {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('room', code);
  return url.toString();
}

export function renderRoomSetup({ setup, loading, error, muteHtml, icons, esc }) {
  return `
    <main class="screen">
      <header class="top-bar">
        <button class="icon-btn" data-action="go-home" aria-label="חזרה לבית">${icons.back}</button>
        <span class="eyebrow">חדר משותף</span>
        ${muteHtml}
      </header>

      <div>
        <h1 class="page-title">הקמת חדר</h1>
        <p class="subtitle" style="margin-top:6px;">
          בוחרים קודם את המכסה לשחקן והקטגוריות, ורק אז מייצרים קוד ל-4 ספרות שכל אחד יוכל להצטרף מהטלפון שלו.
        </p>
      </div>

      <section class="section-block">
        <label class="section-label" for="host-name-input">השם שלך (המארח)</label>
        <input
          id="host-name-input"
          type="text"
          class="text-input"
          data-room-input="hostName"
          value="${esc(setup.hostName || 'מארח')}"
          maxlength="24"
          placeholder="למשל: דני"
          autocomplete="off"
        />
      </section>

      <section class="section-block">
        <div class="stepper-card">
          <span class="stepper-label">כמות פתקיות לכל שחקן</span>
          <div class="stepper-controls">
            <button class="stepper-btn" data-action="step" data-field="roomNotesPerPlayer" data-delta="-1" aria-label="הפחת פתקיות לשחקן" ${setup.roomNotesPerPlayer <= 1 ? 'disabled' : ''}>−</button>
            <span class="stepper-value">${setup.roomNotesPerPlayer}</span>
            <button class="stepper-btn" data-action="step" data-field="roomNotesPerPlayer" data-delta="1" aria-label="הוסף פתקיות לשחקן" ${setup.roomNotesPerPlayer >= 10 ? 'disabled' : ''}>+</button>
          </div>
        </div>
        <span class="section-hint">המארח יוכל להוסיף פתקיות משלו וגם להשלים מהמאגר מתוך הלובי.</span>
      </section>

      <section class="section-block">
        <div class="section-header">
          <span class="section-label">קטגוריות זמינות להשלמה מהמאגר</span>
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

      ${error ? `<p class="form-error" role="alert">${esc(error)}</p>` : ''}

      <div class="stack-actions">
        <button id="btn-create-room" class="btn btn-primary" data-action="room-create" ${loading ? 'disabled' : ''}>
          ${loading ? 'יוצר חדר...' : 'צור חדר וקבל קוד'}
        </button>
        <div class="join-link-bar">
          <button class="text-link-btn" data-action="go-room-join">יש לי כבר קוד חדר ← הצטרפות</button>
        </div>
      </div>
    </main>
  `;
}

export function renderRoomHostLobby({ roomCtx, loading, error, muteHtml, icons, esc }) {
  const { code, notesPerPlayer, totalNotes, players, myNotes, draftNote, hostPlayerId } = roomCtx;
  const joinUrl = getJoinUrl(code);
  const waText = encodeURIComponent(`בואו להכניס פתקיות למשחק!\nקוד חדר: ${code}\n${joinUrl}`);
  const waUrl = `https://wa.me/?text=${waText}`;
  const myCount = myNotes.length;
  const doneWithMine = myCount >= notesPerPlayer;
  const displayTotal = Math.max(totalNotes, players.reduce((s, p) => s + (p.noteCount || 0), 0));

  return `
    <main class="screen">
      <header class="top-bar">
        <button class="icon-btn" data-action="room-leave-confirm" aria-label="חזרה לבית">${icons.back}</button>
        <span class="eyebrow">לובי מארח</span>
        ${muteHtml}
      </header>

      <section class="room-code-card">
        <span class="eyebrow">קוד החדר</span>
        <div id="room-code-display" class="room-code-value" dir="ltr">${esc(code)}</div>
        <span class="section-hint">${displayTotal} פתקיות בקערה · ${notesPerPlayer} לכל שחקן</span>
        <div class="room-share-row">
          <button id="btn-copy-room-link" class="btn btn-soft btn-sm" data-action="room-copy-link">העתק קישור</button>
          <a id="btn-share-whatsapp" class="btn btn-soft btn-sm" href="${esc(waUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">שלח בוואטסאפ</a>
        </div>
      </section>

      <section class="host-note-panel">
        <div class="section-header">
          <span class="section-label">הפתקיות שלך (המארח)</span>
          <span class="eyebrow" style="font-variant-numeric:tabular-nums;">${myCount} / ${notesPerPlayer}</span>
        </div>

        ${
          !doneWithMine
            ? `
              <form id="room-note-form" class="note-form" novalidate>
                <input
                  id="room-note-input"
                  type="text"
                  class="text-input"
                  placeholder="לדוגמה: שקשוקה, ים המלח..."
                  value="${esc(draftNote)}"
                  maxlength="48"
                  autocomplete="off"
                  enterkeyhint="done"
                  aria-label="טקסט הפתקית"
                />
                <button type="submit" id="btn-room-add-note" class="btn btn-primary" ${loading ? 'disabled' : ''}>הוסף</button>
              </form>
              <button id="btn-room-fill-mine" class="btn btn-soft btn-sm" data-action="room-fill-mine" ${loading ? 'disabled' : ''}>
                ${icons.shuffle}
                <span>השלם את שלי מהמאגר</span>
              </button>
            `
            : `<span class="section-hint" style="color:var(--success);font-weight:700;">הפתקיות שלך מוכנות בקערה ✓</span>`
        }

        ${error ? `<p class="form-error" role="alert">${esc(error)}</p>` : ''}

        ${
          myNotes.length > 0
            ? `
              <div class="my-notes-list">
                ${myNotes
                  .map(
                    (note) => `
                      <div class="my-note-item" style="padding:8px 12px;font-size:0.98rem;">
                        <div>
                          <span>${esc(note.text)}</span>
                          ${note.source === 'bank' ? `<span class="my-note-meta">· מהמאגר</span>` : ''}
                        </div>
                        <button class="remove-btn" style="width:36px;height:36px;" data-action="room-delete-note" data-note-id="${esc(note.id)}" data-hash="${esc(note.hash)}" aria-label="מחק פתקית ${esc(note.text)}">${icons.trash}</button>
                      </div>
                    `
                  )
                  .join('')}
              </div>
            `
            : ''
        }
      </section>

      <section class="section-block">
        <div class="section-header">
          <span class="section-label">משתתפים שהצטרפו (${players.length})</span>
          <span class="section-hint">תוכן הפתקיות לא מוצג בלובי</span>
        </div>

        <div class="lobby-list">
          ${players
            .map((p) => {
              const isSelf = p.id === hostPlayerId || p.isHost;
              const isDone = p.done || p.noteCount >= notesPerPlayer;
              return `
                <div class="lobby-row">
                  <div class="lobby-row-main">
                    <span class="lobby-player-name">${esc(p.name)}</span>
                    ${p.isHost ? `<span class="lobby-tag-host">מארח</span>` : ''}
                  </div>
                  <div style="display:flex;align-items:center;gap:6px;">
                    <span class="lobby-badge ${isDone ? 'is-done' : ''}">${p.noteCount}/${notesPerPlayer}${isDone ? ' ✓' : ''}</span>
                    ${
                      !isSelf
                        ? `<button class="remove-btn" style="width:34px;height:34px;" data-action="room-remove-player" data-player-id="${esc(p.id)}" aria-label="הסר שחקן ${esc(p.name)}">${icons.trash}</button>`
                        : ''
                    }
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      </section>

      <section class="section-block">
        <span class="section-label">רוצים להשלים עוד פתקיות לקערה מהמאגר?</span>
        <div class="quick-add-row">
          <button class="btn btn-soft btn-sm btn-inline" data-action="room-add-bank" data-count="4" ${loading ? 'disabled' : ''}>+4 מהמאגר</button>
          <button class="btn btn-soft btn-sm btn-inline" data-action="room-add-bank" data-count="8" ${loading ? 'disabled' : ''}>+8 מהמאגר</button>
          <button class="btn btn-soft btn-sm btn-inline" data-action="room-add-bank" data-count="12" ${loading ? 'disabled' : ''}>+12 מהמאגר</button>
        </div>
      </section>

      <span class="room-ttl-note">החדר והפתקיות נמחקים אוטומטית עם סגירתו (או לכל המאוחר אחרי שעתיים).</span>

      <div class="stack-actions">
        <button id="btn-close-room" class="btn btn-primary" data-action="room-close-and-assign" ${loading || displayTotal === 0 ? 'disabled' : ''}>
          ${loading ? 'אוסף פתקיות...' : `סגור חדר וחלק לקבוצות (${displayTotal} פתקיות)`}
        </button>
      </div>
    </main>
  `;
}

export function renderRoomJoin({ joinDraft, loading, error, muteHtml, icons, esc }) {
  return `
    <main class="screen">
      <header class="top-bar">
        <button class="icon-btn" data-action="go-home" aria-label="חזרה לבית">${icons.back}</button>
        <span class="eyebrow">הצטרפות לחדר</span>
        ${muteHtml}
      </header>

      <section class="gate-center" style="justify-content:flex-start;padding-top:16px;text-align:right;align-items:stretch;">
        <div>
          <h1 class="page-title">הצטרפו למשחק</h1>
          <p class="subtitle" style="margin-top:6px;">הקלידו את הקוד מהטלפון הראשי ואת השם שלכם — בלי הרשמה ובלי חשבון.</p>
        </div>

        <form id="room-join-form" class="section-block" novalidate>
          <label class="section-label" for="join-code-input">קוד חדר (4 ספרות)</label>
          <input
            id="join-code-input"
            type="text"
            inputmode="numeric"
            pattern="[0-9]*"
            maxlength="4"
            class="text-input room-code-input"
            placeholder="0000"
            value="${esc(joinDraft.code)}"
            autocomplete="off"
          />

          <label class="section-label" for="join-name-input" style="margin-top:8px;">השם שלכם</label>
          <input
            id="join-name-input"
            type="text"
            maxlength="24"
            class="text-input"
            placeholder="למשל: מיכל"
            value="${esc(joinDraft.name)}"
            autocomplete="given-name"
          />

          ${error ? `<p class="form-error" role="alert" style="margin-top:4px;">${esc(error)}</p>` : ''}

          <button id="btn-join-room" type="submit" class="btn btn-primary" style="margin-top:12px;" ${loading ? 'disabled' : ''}>
            ${loading ? 'מצטרף...' : 'הצטרף לחדר'}
          </button>
        </form>
      </section>
    </main>
  `;
}

export function renderRoomGuestEntry({ roomCtx, loading, error, muteHtml, icons, esc }) {
  const { code, playerName, notesPerPlayer, myNotes, draftNote, done, status, expired } = roomCtx;

  if (status === 'closed') {
    return `
      <main class="screen">
        <header class="top-bar">
          <span class="eyebrow">חדר ${esc(code)}</span>
          ${muteHtml}
        </header>

        <section class="gate-center">
          <div class="pause-shield" style="background:var(--success-bg);color:var(--success);" aria-hidden="true">${icons.check}</div>
          <h1 class="page-title">המשחק התחיל!</h1>
          <p class="gate-rule">כל הפתקיות עברו לטלפון הראשי. אפשר להניח את הטלפון ולשחק 🎉</p>
        </section>

        <div class="stack-actions">
          <button id="btn-guest-home" class="btn btn-soft" data-action="room-guest-exit">חזרה למסך הראשי</button>
        </div>
      </main>
    `;
  }

  if (expired) {
    return `
      <main class="screen">
        <header class="top-bar">
          <span class="eyebrow">חדר ${esc(code)}</span>
          ${muteHtml}
        </header>
        <section class="gate-center">
          <h1 class="page-title">תוקף החדר פג</h1>
          <p class="gate-rule">החדר נמחק אוטומטית אחרי שעתיים. בקשו קוד חדש מהטלפון הראשי.</p>
        </section>
        <div class="stack-actions">
          <button class="btn btn-primary" data-action="room-guest-exit">חזרה לבית</button>
        </div>
      </main>
    `;
  }

  const count = myNotes.length;
  const doneWithQuota = count >= notesPerPlayer;
  const pct = Math.min(100, Math.round((count / Math.max(1, notesPerPlayer)) * 100));

  if (done) {
    return `
      <main class="screen">
        <header class="top-bar">
          <span class="eyebrow">חדר ${esc(code)} · ${esc(playerName)}</span>
          ${muteHtml}
        </header>

        <section class="gate-center">
          <div class="pause-shield" style="background:var(--success-bg);color:var(--success);" aria-hidden="true">${icons.check}</div>
          <h1 class="page-title">סיימת!</h1>
          <p class="gate-rule">הכנסת ${count} פתקיות לקערה. מחכים שהטלפון הראשי יסגור את החדר ויתחיל את המשחק.</p>
        </section>

        <div class="stack-actions">
          <button class="btn btn-soft" data-action="room-guest-toggle-done" data-done="false">ערוך את הפתקיות שלי</button>
        </div>
      </main>
    `;
  }

  return `
    <main class="screen">
      <header class="top-bar">
        <span class="eyebrow">חדר ${esc(code)} · ${esc(playerName)}</span>
        <span class="eyebrow" style="font-variant-numeric:tabular-nums;">${count} / ${notesPerPlayer}</span>
      </header>

      <div class="progress-track" aria-hidden="true">
        <div class="progress-fill" style="width:${pct}%"></div>
      </div>

      <div>
        <h1 class="page-title">${doneWithQuota ? 'כל הפתקיות שלך בקערה!' : `הוסף עוד ${notesPerPlayer - count} פתקיות`}</h1>
        <p class="subtitle" style="margin-top:6px;">הפתקיות שלך חסויות — אם מילה כבר הוכנסה ע״י מישהו אחר, תקבלו הודעה לבחור מילה אחרת.</p>
      </div>

      ${
        !doneWithQuota
          ? `
            <form id="room-note-form" class="note-form" novalidate>
              <input
                id="room-note-input"
                type="text"
                class="text-input"
                placeholder="לדוגמה: שקשוקה, ים המלח..."
                value="${esc(draftNote)}"
                maxlength="48"
                autocomplete="off"
                enterkeyhint="done"
                aria-label="טקסט הפתקית"
              />
              <button type="submit" id="btn-room-add-note" class="btn btn-primary" ${loading ? 'disabled' : ''}>הוסף</button>
            </form>
            ${error ? `<p class="form-error" role="alert">${esc(error)}</p>` : ''}
            <button id="btn-room-fill-mine" class="btn btn-soft btn-sm" data-action="room-fill-mine" ${loading ? 'disabled' : ''}>
              ${icons.shuffle}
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
                <button class="remove-btn" data-action="room-delete-note" data-note-id="${esc(note.id)}" data-hash="${esc(note.hash)}" aria-label="מחק פתקית ${esc(note.text)}">${icons.trash}</button>
              </div>
            `
          )
          .join('')}
      </div>

      <div class="stack-actions">
        <button
          id="btn-guest-done"
          class="btn btn-primary"
          data-action="room-guest-toggle-done"
          data-done="true"
          ${count === 0 ? 'disabled' : ''}
        >
          סיימתי!
        </button>
      </div>
    </main>
  `;
}

export function renderTeamAssign({ state, assignDraftName, assignError, muteHtml, icons, esc }) {
  const { teams, notes } = state;
  const totalPlayers = getAllAssignedPlayers(state).length;
  const valid = allAssignedTeamsValid(state);

  return `
    <main class="screen">
      <header class="top-bar">
        <span class="eyebrow">חלוקה לקבוצות</span>
        ${muteHtml}
      </header>

      <div>
        <h1 class="page-title">מחלקים לקבוצות</h1>
        <p class="subtitle" style="margin-top:6px;">
          ${notes.length} פתקיות כבר בטלפון הראשי! אפשר גם חלוקה אי-זוגית (לדוגמה 2 נגד 3).
        </p>
      </div>

      <section class="assign-toolbar">
        <div class="stepper-card" style="padding:10px 12px;">
          <span class="stepper-label">מספר קבוצות</span>
          <div class="stepper-controls">
            <button class="stepper-btn" data-action="assign-team-count" data-delta="-1" aria-label="הפחת קבוצות" ${teams.length <= 2 ? 'disabled' : ''}>−</button>
            <span class="stepper-value">${teams.length}</span>
            <button class="stepper-btn" data-action="assign-team-count" data-delta="1" aria-label="הוסף קבוצות" ${teams.length >= 6 ? 'disabled' : ''}>+</button>
          </div>
        </div>

        <button id="btn-shuffle-teams" class="btn btn-soft btn-inline" style="min-height:84px;padding:12px 16px;" data-action="assign-shuffle">
          ${icons.shuffle}
          <span>ערבב</span>
        </button>
      </section>

      <div class="assign-buckets">
        ${teams
          .map((team, tIdx) => {
            const players = team.players || [];
            const isEmpty = totalPlayers > 0 && players.length === 0;
            return `
              <div class="team-bucket ${isEmpty ? 'is-empty' : ''}">
                <div class="team-bucket-header">
                  <input
                    type="text"
                    class="text-input"
                    style="min-height:42px;padding:8px 12px;font-size:1rem;"
                    data-team-input="${esc(team.id)}"
                    value="${esc(team.name)}"
                    maxlength="24"
                    aria-label="שם קבוצה ${tIdx + 1}"
                  />
                  <span class="team-bucket-count">${players.length} שחקנים</span>
                </div>

                <div class="team-bucket-players">
                  ${
                    players.length === 0
                      ? `<span class="section-hint">${totalPlayers > 0 ? 'העבירו לכאן לפחות שחקן אחד' : 'אין שחקנים בקבוצה זו'}</span>`
                      : players
                          .map(
                            (p) => `
                              <div class="assign-player-row">
                                <span class="assign-player-name">${esc(p.name)}</span>
                                <div class="assign-player-actions">
                                  <select class="team-select" data-move-player="${esc(p.id)}" aria-label="העבר את ${esc(p.name)} לקבוצה">
                                    ${teams
                                      .map(
                                        (opt) =>
                                          `<option value="${esc(opt.id)}" ${opt.id === team.id ? 'selected' : ''}>${esc(opt.name)}</option>`
                                      )
                                      .join('')}
                                  </select>
                                  <button class="remove-btn" style="width:32px;height:32px;" data-action="assign-remove-player" data-player-id="${esc(p.id)}" aria-label="הסר את ${esc(p.name)}">${icons.trash}</button>
                                </div>
                              </div>
                            `
                          )
                          .join('')
                  }
                </div>
              </div>
            `;
          })
          .join('')}
      </div>

      <form id="assign-add-player-form" class="note-form" novalidate>
        <input
          id="assign-player-input"
          type="text"
          class="text-input"
          placeholder="הוסיפו שחקן נוסף (בלי טלפון)..."
          value="${esc(assignDraftName)}"
          maxlength="24"
          autocomplete="off"
        />
        <button type="submit" class="btn btn-soft" style="min-width:74px;">הוסף</button>
      </form>
      ${assignError ? `<p class="form-error" role="alert">${esc(assignError)}</p>` : ''}

      <div class="stack-actions">
        ${!valid ? `<p class="form-error" style="text-align:center;">ודאו שבכל קבוצה יש לפחות שחקן אחד.</p>` : ''}
        <button id="btn-start-from-assign" class="btn btn-primary" data-action="assign-start-game" ${!valid || notes.length === 0 ? 'disabled' : ''}>
          יאללה מתחילים! (${notes.length} פתקיות)
        </button>
      </div>
    </main>
  `;
}
