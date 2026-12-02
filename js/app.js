/**
 * JLPT MASTER - Core Application Logic
 * Interactive Quiz & Smart Self-Updating Mistake Notebook
 */

(function () {
  'use strict';

  // --- Device & Viewport Adaptation ---
  (function initDeviceMode() {
    function updateDeviceMode() {
      const isTouch = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
      const isMobileUA = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
      const isNarrow = window.innerWidth <= 900;
      if (isMobileUA || (isTouch && window.innerWidth <= 1024) || isNarrow) {
        document.documentElement.classList.add('is-mobile-device');
      } else {
        document.documentElement.classList.remove('is-mobile-device');
      }
    }
    updateDeviceMode();
    window.addEventListener('resize', updateDeviceMode, { passive: true });
    window.addEventListener('orientationchange', updateDeviceMode, { passive: true });
  })();

  // --- Sound Effects using Web Audio API (Offline & Zero-dependency) ---
  class SoundFX {
    constructor() {
      this.ctx = null;
    }

    init() {
      if (!this.ctx && (window.AudioContext || window.webkitAudioContext)) {
        this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      }
    }

    playCorrect() {
      if (!state.sound) return;
      this.init();
      if (!this.ctx) return;

      const now = this.ctx.currentTime;
      const notes = [523.25, 659.25, 783.99, 1046.5]; // C5, E5, G5, C6 (Bright chime)
      notes.forEach((freq, idx) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.08);

        gain.gain.setValueAtTime(0.12, now + idx * 0.08);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.35);

        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now + idx * 0.08);
        osc.stop(now + idx * 0.08 + 0.35);
      });
    }

    playWrong() {
      if (!state.sound) return;
      this.init();
      if (!this.ctx) return;

      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(180, now);
      osc.frequency.exponentialRampToValueAtTime(110, now + 0.28);

      gain.gain.setValueAtTime(0.15, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.28);
    }
  }

  const sound = new SoundFX();

  // --- Local Storage Keys ---
  const STORAGE_KEYS = {
    STATE: 'jlpt_state_v1',
    MISTAKES: 'jlpt_mistakes_v1',
    HISTORY: 'jlpt_history_v1',
    BOOKMARKS: 'jlpt_bookmarks_v1',
    SRS: 'jlpt_srs_v1',
    DAILY_STATS: 'jlpt_daily_stats_v1',
    DELETED_MISTAKES: 'jlpt_deleted_mistakes_v1'
  };

  // --- Global Application State ---
  let state = {
    theme: 'light',
    furigana: true,
    showTrans: false, // false: hidden by default (peek on click/press), true: always visible
    sound: true,
    currentTab: 'quiz',
    level: 'N1',
    type: 'ALL',
    mode: 'drill', // 'drill' (instant feedback) | 'exam' (mock test) | 'mistake-drill'
    mistakesSubview: 'quiz', // 'quiz' (SRS review quiz) | 'list' (mistakes management)
    currentIndex: 0,
    levelIndices: {},
    isShuffled: false,
    answered: false,
    selectedOption: null,
    // Exam mode state
    exam: {
      active: false,
      questions: [],
      userAnswers: {},
      startTime: null,
      timerInterval: null
    }
  };

  // Anki Spaced Repetition (SRS) State (카드 뒤집기 없이 객관식 실전 풀이 + 복습곡선 자동 연동)
  let ankiState = {
    level: 'ALL',
    category: 'ALL', // 'ALL' | 'reading' | 'non_reading'
    source: 'due', // 'due' | 'mistakes' | 'all_srs' | 'history' | 'bookmarks'
    mode: 'quiz',
    currentQueue: [],
    queueIndex: 0,
    answered: false,
    selectedOption: null,
    sessionSolvedCount: 0
  };

  // User persistent data
  let mistakes = {}; // id -> mistake object
  let history = {};  // id -> { solved: 0, correct: 0, lastResult: true/false }
  let bookmarks = new Set();
  let srs = {};      // id -> { id, level, repetitions, interval, easeFactor, dueDate, lastReviewed, state, lapses }
  let dailyStats = {}; // 'YYYY-MM-DD' -> { date, solved, correct, quizSolved, grammarSolved, readingSolved, ankiSolved, lastUpdated }
  let dailyChartRange = 7; // 7 | 14 | 30 days

  // Active question set based on level & filters
  let currentQuestions = [];

  // --- Google Drive Sync Manager ---
  const syncManager = {
    connected: false,
    syncUrl: '',
    debounceTimer: null,

    getComputedSyncUrl() {
      if (window.location.protocol.startsWith('http')) {
        if (window.location.port === '3000' || 
            window.location.hostname === 'localhost' || 
            window.location.hostname === '127.0.0.1' ||
            window.location.hostname.startsWith('192.168.')) {
          return ''; // Same origin (localhost:3000 or 192.168.8.152:3000)
        }
        if (window.location.protocol === 'http:') {
          return 'http://192.168.8.152:3000';
        }
      } else if (window.location.protocol === 'file:') {
        return 'http://localhost:3000';
      }
      return '';
    },

    async init() {
      this.syncUrl = this.getComputedSyncUrl();
      const syncDot = document.getElementById('sync-dot');
      const syncText = document.getElementById('sync-text');
      const syncBadge = document.getElementById('sync-status-badge');

      // If Firebase Auth is already active/connected, do not overwrite status badge
      if (window.JLPT_FIREBASE && window.JLPT_FIREBASE.getCurrentUser && window.JLPT_FIREBASE.getCurrentUser()) {
        return;
      }

      if (!this.syncUrl && window.location.protocol === 'https:') {
        this.connected = false;
        if (syncDot) syncDot.className = 'sync-dot cloud';
        if (syncText) syncText.textContent = '드라이브 동기화';
        if (syncBadge) syncBadge.title = '클릭하여 구글 드라이브 파일 백업 및 복원을 진행하세요.';
        return;
      }

      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 2000);
        const res = await fetch(`${this.syncUrl}/api/sync-data`, {
          method: 'GET',
          cache: 'no-cache',
          signal: controller.signal
        });
        clearTimeout(timeoutId);

        if (res.ok) {
          const driveData = await res.json();
          this.connected = true;
          if (syncDot) syncDot.className = 'sync-dot connected';
          if (syncText) syncText.textContent = '구글 드라이브 실시간 연동 중';
          if (syncBadge) syncBadge.title = 'PC 구글 드라이브와 실시간으로 오답노트가 자동 연동됩니다.';

          this.mergeDriveData(driveData);
          console.log('[Sync] Connected to Google Drive sync server!');
          window.addEventListener('focus', () => this.checkRemoteUpdates());
          setInterval(() => {
            if (this.connected) this.checkRemoteUpdates();
          }, 4000);
          return;
        }
      } catch (err) {
        // Server offline
      }

      this.connected = false;
      if (syncDot) syncDot.className = 'sync-dot offline';
      if (syncText) syncText.textContent = '드라이브 동기화';
      if (syncBadge) syncBadge.title = '클릭하여 구글 드라이브 동기화 및 백업을 진행하세요.';
    },

    mergeDriveData(driveData) {
      let updated = false;
      if (driveData.mistakes) {
        for (const [id, m] of Object.entries(driveData.mistakes)) {
          if (!mistakes[id] || (m.lastWrongDate || 0) > (mistakes[id].lastWrongDate || 0) || (m.count || 1) > (mistakes[id].count || 1) || (m.isMastered && !mistakes[id].isMastered)) {
            mistakes[id] = m;
            if (!srs[id]) {
              srs[id] = {
                id,
                level: m.level || 'N1',
                repetitions: 0,
                interval: 1,
                easeFactor: 2.5,
                state: 'learning',
                lapses: 1,
                lastReviewed: m.lastWrongDate || Date.now(),
                dueDate: Date.now()
              };
            }
            updated = true;
          }
        }
      }
      if (driveData.history) {
        for (const [id, h] of Object.entries(driveData.history)) {
          if (!history[id] || (h.lastDate || 0) > (history[id].lastDate || 0) || (h.solved || 0) > (history[id].solved || 0)) {
            history[id] = h;
            updated = true;
          }
        }
      }
      if (driveData.bookmarks && Array.isArray(driveData.bookmarks)) {
        driveData.bookmarks.forEach(bId => {
          if (!bookmarks.has(bId)) {
            bookmarks.add(bId);
            updated = true;
          }
        });
      }
      if (driveData.dailyStats) {
        for (const [dt, ds] of Object.entries(driveData.dailyStats)) {
          if (!dailyStats[dt]) {
            dailyStats[dt] = { ...ds };
            updated = true;
          } else {
            const localSolved = dailyStats[dt].solved || 0;
            const remoteSolved = ds.solved || 0;
            if (remoteSolved > localSolved || (ds.lastUpdated || 0) > (dailyStats[dt].lastUpdated || 0)) {
              dailyStats[dt] = {
                date: dt,
                solved: Math.max(localSolved, remoteSolved),
                correct: Math.max(dailyStats[dt].correct || 0, ds.correct || 0),
                quizSolved: Math.max(dailyStats[dt].quizSolved || 0, ds.quizSolved || 0),
                grammarSolved: Math.max(dailyStats[dt].grammarSolved || 0, ds.grammarSolved || 0),
                readingSolved: Math.max(dailyStats[dt].readingSolved || 0, ds.readingSolved || 0),
                ankiSolved: Math.max(dailyStats[dt].ankiSolved || 0, ds.ankiSolved || 0),
                lastUpdated: Math.max(dailyStats[dt].lastUpdated || 0, ds.lastUpdated || 0)
              };
              updated = true;
            }
          }
        }
      }

      if (driveData.srs) {
        for (const [id, s] of Object.entries(driveData.srs)) {
          if (!srs[id] || (s.repetitions || 0) > (srs[id].repetitions || 0) || (s.dueDate || 0) > (srs[id].dueDate || 0) || (s.lastReviewed || 0) > (srs[id].lastReviewed || 0) || ((srs[id].dueDate || 0) <= Date.now() && (s.dueDate || 0) > Date.now())) {
            srs[id] = { ...s };
            updated = true;
          }
        }
      }

      if (window.grammarApp && typeof window.grammarApp.mergeGrammarData === 'function') {
        window.grammarApp.mergeGrammarData(driveData);
      }

      if (updated) {
        localStorage.setItem(STORAGE_KEYS.MISTAKES, JSON.stringify(mistakes));
        localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(history));
        localStorage.setItem(STORAGE_KEYS.BOOKMARKS, JSON.stringify(Array.from(bookmarks)));
        localStorage.setItem(STORAGE_KEYS.DAILY_STATS, JSON.stringify(dailyStats));
        localStorage.setItem(STORAGE_KEYS.SRS, JSON.stringify(srs));
        updateMistakeBadge();
        updateAnkiBadge();
        renderStats();
        if (state.currentTab === 'mistakes') {
          if (state.mistakesSubview === 'quiz') {
            if (!ankiState.answered && (!ankiState.currentQueue || ankiState.currentQueue.length === 0)) {
              ankiState.currentQueue = buildAnkiQueue();
              renderAnkiSession();
            }
          } else {
            renderMistakesList();
          }
        }
      }
    },

    async checkRemoteUpdates() {
      if (!this.connected && !this.syncUrl) return;
      try {
        const url = this.syncUrl || '';
        const res = await fetch(`${url}/api/sync-data`, { method: 'GET', cache: 'no-cache' });
        if (res.ok) {
          const driveData = await res.json();
          this.mergeDriveData(driveData);
        }
      } catch (e) {}
    },

    scheduleSync() {
      if (!this.connected) return;
      clearTimeout(this.debounceTimer);
      this.debounceTimer = setTimeout(() => this.pushToDrive(), 400);
    },

    async pushToDrive() {
      if (!this.connected) return;
      try {
        let grammarHistory = {};
        let grammarBookmarks = [];
        if (window.grammarApp && typeof window.grammarApp.getGrammarData === 'function') {
          const gData = window.grammarApp.getGrammarData();
          grammarHistory = gData.grammarHistory;
          grammarBookmarks = gData.grammarBookmarks;
        } else {
          try {
            grammarHistory = JSON.parse(localStorage.getItem('jlpt_grammar_history_v1') || '{}');
            grammarBookmarks = JSON.parse(localStorage.getItem('jlpt_grammar_bookmarks_v1') || '[]');
          } catch (e) {}
        }

        const payload = {
          mistakes,
          history,
          bookmarks: Array.from(bookmarks),
          dailyStats,
          grammarHistory,
          grammarBookmarks,
          clientTimestamp: Date.now()
        };

        const res = await fetch(`${this.syncUrl}/api/sync-data`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });

        if (res.ok) {
          const syncText = document.getElementById('sync-text');
          if (syncText) {
            syncText.textContent = '구글 드라이브 동기화됨 ✓';
            setTimeout(() => {
              if (syncText) syncText.textContent = '구글 드라이브 실시간 연동 중';
            }, 1500);
          }
        }
      } catch (err) {
        console.warn('[Sync] Failed to push to Google Drive sync server:', err);
      }
    }
  };

  // --- Initialization ---
  function init() {
    loadPersistentData();
    applyTheme(state.theme);
    setupEventListeners();
    document.querySelectorAll('#mode-segmented .seg-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.mode === state.mode);
    });
    updateMistakeBadge();
    updateAnkiBadge();
    loadLevelQuestions(state.level);
    renderTypeFilterChips();
    renderCurrentQuestion();
    renderStats();
    setupExternalImportModal();
    window.name = 'jlpt_master_tab';
    checkUrlHashImport();
    window.addEventListener('hashchange', checkUrlHashImport);
    syncManager.init();

    // Check for pending cloud data received before app was ready
    if (window.__PENDING_CLOUD_DATA__) {
      console.log('[App] Applying pending cloud data received before init');
      mergeExternalData(window.__PENDING_CLOUD_DATA__);
    }

    // Trigger two-way cloud sync check now that app is fully loaded
    if (window.JLPT_FIREBASE && typeof window.JLPT_FIREBASE.checkAndSyncWithCloud === 'function') {
      window.JLPT_FIREBASE.checkAndSyncWithCloud();
    }
  }

  // --- Persistence Handlers ---
  function loadPersistentData() {
    try {
      const savedState = localStorage.getItem(STORAGE_KEYS.STATE);
      const themeVersion = localStorage.getItem('jlpt_theme_v3');
      if (savedState) {
        const parsed = JSON.parse(savedState);
        // Default to 'light' as requested. If theme version 3 hasn't been set, apply light default
        if (!themeVersion) {
          state.theme = 'light';
          localStorage.setItem('jlpt_theme_v3', 'applied');
        } else {
          state.theme = parsed.theme || 'light';
        }
        state.furigana = parsed.furigana !== undefined ? parsed.furigana : true;
        state.showTrans = parsed.showTrans !== undefined ? parsed.showTrans : false;
        state.sound = parsed.sound !== undefined ? parsed.sound : true;
        state.level = parsed.level || 'N1';
        state.type = parsed.type || 'ALL';
        state.levelIndices = parsed.levelIndices || {};
        state.mode = (parsed.mode === 'srs-drill' || parsed.mode === 'new-drill') ? 'new-drill' : (parsed.mode || 'drill');
      } else {
        state.theme = 'light';
        localStorage.setItem('jlpt_theme_v3', 'applied');
      }

      const savedMistakes = localStorage.getItem(STORAGE_KEYS.MISTAKES);
      if (savedMistakes) mistakes = JSON.parse(savedMistakes);

      const savedHistory = localStorage.getItem(STORAGE_KEYS.HISTORY);
      if (savedHistory) history = JSON.parse(savedHistory);

      const savedBookmarks = localStorage.getItem(STORAGE_KEYS.BOOKMARKS);
      if (savedBookmarks) bookmarks = new Set(JSON.parse(savedBookmarks));

      const savedSrs = localStorage.getItem(STORAGE_KEYS.SRS);
      if (savedSrs) {
        srs = JSON.parse(savedSrs);
      }

      const savedDaily = localStorage.getItem(STORAGE_KEYS.DAILY_STATS);
      if (savedDaily) {
        dailyStats = JSON.parse(savedDaily);
      } else {
        dailyStats = {};
      }
      if (Object.keys(dailyStats).length === 0) {
        initDailyStatsMigration();
      }

      // Auto-migration & seeding of SRS from mistakes if SRS is empty
      if (Object.keys(srs).length === 0 && Object.keys(mistakes).length > 0) {
        for (const [id, m] of Object.entries(mistakes)) {
          srs[id] = {
            id: m.id || id,
            level: m.level || id.split('-')[0] || 'N1',
            repetitions: m.isMastered ? 3 : 0,
            interval: m.isMastered ? 21 : 1,
            easeFactor: 2.5,
            dueDate: m.isMastered ? Date.now() + 21 * 86400000 : Date.now(),
            lastReviewed: m.lastWrongDate || Date.now(),
            state: m.isMastered ? 'mastered' : 'learning',
            lapses: m.count || 1
          };
        }
        localStorage.setItem(STORAGE_KEYS.SRS, JSON.stringify(srs));
      }

      // Carefully merge preloaded initial sync data (from PC / sync_init.js) without overwriting local mastery or deleted items
      if (window.JLPT_INITIAL_SYNC) {
        let changed = false;
        let deletedMistakes = {};
        try {
          const savedDel = localStorage.getItem(STORAGE_KEYS.DELETED_MISTAKES);
          if (savedDel) deletedMistakes = JSON.parse(savedDel);
        } catch (e) {}

        if (window.JLPT_INITIAL_SYNC.deletedMistakes && typeof window.JLPT_INITIAL_SYNC.deletedMistakes === 'object') {
          let delChanged = false;
          for (const [delId, delTime] of Object.entries(window.JLPT_INITIAL_SYNC.deletedMistakes)) {
            if (!deletedMistakes[delId] || delTime > deletedMistakes[delId]) {
              deletedMistakes[delId] = delTime;
              delChanged = true;
            }
            if (mistakes[delId]) {
              delete mistakes[delId];
              changed = true;
            }
            if (srs[delId]) {
              delete srs[delId];
              changed = true;
            }
          }
          if (delChanged) {
            try {
              localStorage.setItem(STORAGE_KEYS.DELETED_MISTAKES, JSON.stringify(deletedMistakes));
            } catch (e) {}
          }
        }

        if (window.JLPT_INITIAL_SYNC.history) {
          for (const [id, h] of Object.entries(window.JLPT_INITIAL_SYNC.history)) {
            if (!history[id] || (h.solved || 0) > (history[id].solved || 0)) {
              history[id] = { ...h };
              changed = true;
            }
          }
        }
        if (window.JLPT_INITIAL_SYNC.mistakes) {
          for (const [id, m] of Object.entries(window.JLPT_INITIAL_SYNC.mistakes)) {
            if (deletedMistakes[id]) continue; // Never resurrect deleted items from static seed
            if (!mistakes[id]) {
              mistakes[id] = { ...m };
              changed = true;
            } else {
              const localCount = mistakes[id].count || 1;
              const remoteCount = m.count || 1;
              const localTime = mistakes[id].lastModified || mistakes[id].masteredDate || mistakes[id].lastWrongDate || 0;
              const remoteTime = m.lastModified || m.masteredDate || m.lastWrongDate || 0;

              // Only update if remote has strictly higher count or strictly newer modification
              if (remoteCount > localCount || remoteTime > localTime) {
                const isMastered = mistakes[id].isMastered || m.isMastered;
                mistakes[id] = { ...mistakes[id], ...m, count: Math.max(localCount, remoteCount), isMastered };
                changed = true;
              } else if ((m.explVersion || 0) > (mistakes[id].explVersion || 0)) {
                mistakes[id] = {
                  ...mistakes[id],
                  qPlain: m.qPlain || mistakes[id].qPlain,
                  qRuby: m.qRuby || mistakes[id].qRuby,
                  qTrans: m.qTrans !== undefined ? m.qTrans : mistakes[id].qTrans,
                  options: m.options || mistakes[id].options,
                  wrongChoice: m.wrongChoice !== undefined ? m.wrongChoice : mistakes[id].wrongChoice,
                  ansJa: m.ansJa || mistakes[id].ansJa,
                  ansKo: m.ansKo !== undefined ? m.ansKo : mistakes[id].ansKo,
                  expl: m.expl || mistakes[id].expl,
                  explVersion: m.explVersion
                };
                changed = true;
              }
            }
          }
        }
        if (window.JLPT_INITIAL_SYNC.bookmarks && Array.isArray(window.JLPT_INITIAL_SYNC.bookmarks)) {
          window.JLPT_INITIAL_SYNC.bookmarks.forEach(bId => {
            if (!bookmarks.has(bId)) {
              bookmarks.add(bId);
              changed = true;
            }
          });
        }
        if (window.JLPT_INITIAL_SYNC.dailyStats) {
          for (const [dt, ds] of Object.entries(window.JLPT_INITIAL_SYNC.dailyStats)) {
            if (!dailyStats[dt] || (ds.solved || 0) > (dailyStats[dt].solved || 0)) {
              dailyStats[dt] = { ...ds };
              changed = true;
            }
          }
        }
        if (window.JLPT_INITIAL_SYNC.srs) {
          for (const [id, s] of Object.entries(window.JLPT_INITIAL_SYNC.srs)) {
            if (deletedMistakes[id]) continue;
            if (!srs[id] || (s.repetitions || 0) > (srs[id].repetitions || 0) || (s.dueDate || 0) > (srs[id].dueDate || 0) || (s.lastReviewed || 0) > (srs[id].lastReviewed || 0) || ((srs[id].dueDate || 0) <= Date.now() && (s.dueDate || 0) > Date.now())) {
              srs[id] = { ...s };
              changed = true;
            }
          }
        }
        if (changed) {
          localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(history));
          localStorage.setItem(STORAGE_KEYS.MISTAKES, JSON.stringify(mistakes));
          localStorage.setItem(STORAGE_KEYS.BOOKMARKS, JSON.stringify(Array.from(bookmarks)));
          localStorage.setItem(STORAGE_KEYS.DAILY_STATS, JSON.stringify(dailyStats));
          localStorage.setItem(STORAGE_KEYS.SRS, JSON.stringify(srs));
        }
      }
      upgradeReadingMistakesInPlace();
    } catch (e) {
      console.warn('Failed to parse saved state from localStorage:', e);
    }
  }

  function getLocalDateString(ts = Date.now()) {
    const d = new Date(ts);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function initDailyStatsMigration() {
    let migrated = false;
    for (const [id, h] of Object.entries(history)) {
      if (h.lastDate && h.solved) {
        const dt = getLocalDateString(h.lastDate);
        if (!dailyStats[dt]) {
          dailyStats[dt] = {
            date: dt,
            solved: 0,
            correct: 0,
            quizSolved: 0,
            grammarSolved: 0,
            readingSolved: 0,
            ankiSolved: 0,
            lastUpdated: h.lastDate
          };
        }
        dailyStats[dt].solved += (h.solved || 1);
        dailyStats[dt].correct += (h.correct || 0);
        dailyStats[dt].quizSolved += (h.solved || 1);
        dailyStats[dt].lastUpdated = Math.max(dailyStats[dt].lastUpdated || 0, h.lastDate);
        migrated = true;
      }
    }

    try {
      const gHist = JSON.parse(localStorage.getItem('jlpt_grammar_history_v1') || '{}');
      for (const [id, gh] of Object.entries(gHist)) {
        if (gh.answeredAt) {
          const dt = getLocalDateString(gh.answeredAt);
          if (!dailyStats[dt]) {
            dailyStats[dt] = {
              date: dt,
              solved: 0,
              correct: 0,
              quizSolved: 0,
              grammarSolved: 0,
              readingSolved: 0,
              ankiSolved: 0,
              lastUpdated: gh.answeredAt
            };
          }
          dailyStats[dt].solved++;
          if (gh.isCorrect) dailyStats[dt].correct++;
          dailyStats[dt].grammarSolved = (dailyStats[dt].grammarSolved || 0) + 1;
          dailyStats[dt].lastUpdated = Math.max(dailyStats[dt].lastUpdated || 0, gh.answeredAt);
          migrated = true;
        }
      }
    } catch (e) {}

    try {
      const rHist = JSON.parse(localStorage.getItem('jlpt_reading_answers_v1') || '{}');
      for (const [id, rh] of Object.entries(rHist)) {
        if (rh.answeredAt) {
          const dt = getLocalDateString(rh.answeredAt);
          if (!dailyStats[dt]) {
            dailyStats[dt] = {
              date: dt,
              solved: 0,
              correct: 0,
              quizSolved: 0,
              grammarSolved: 0,
              readingSolved: 0,
              ankiSolved: 0,
              lastUpdated: rh.answeredAt
            };
          }
          dailyStats[dt].solved++;
          if (rh.isCorrect) dailyStats[dt].correct++;
          dailyStats[dt].readingSolved = (dailyStats[dt].readingSolved || 0) + 1;
          dailyStats[dt].lastUpdated = Math.max(dailyStats[dt].lastUpdated || 0, rh.answeredAt);
          migrated = true;
        }
      }
    } catch (e) {}

    if (migrated) {
      localStorage.setItem(STORAGE_KEYS.DAILY_STATS, JSON.stringify(dailyStats));
    }
  }

  function saveState() {
    localStorage.setItem(STORAGE_KEYS.STATE, JSON.stringify({
      theme: state.theme,
      furigana: state.furigana,
      showTrans: state.showTrans,
      sound: state.sound,
      level: state.level,
      type: state.type,
      mode: state.mode,
      currentIndex: state.currentIndex,
      levelIndices: state.levelIndices || {}
    }));
  }

  function saveMistakes() {
    localStorage.setItem(STORAGE_KEYS.MISTAKES, JSON.stringify(mistakes));
    updateMistakeBadge();
    renderStats();
    if (state.currentTab === 'mistakes' && state.mistakesSubview === 'list') {
      renderMistakesList();
    }
    syncManager.scheduleSync();
    if (window.JLPT_FIREBASE) window.JLPT_FIREBASE.scheduleCloudUpload();
  }

  function recordMistakeDeletion(id) {
    if (!id) return;
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.DELETED_MISTAKES);
      const del = saved ? JSON.parse(saved) : {};
      del[id] = Date.now();
      localStorage.setItem(STORAGE_KEYS.DELETED_MISTAKES, JSON.stringify(del));
    } catch (e) {}
  }

  function getDeletedMistakes() {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.DELETED_MISTAKES);
      return saved ? JSON.parse(saved) : {};
    } catch (e) {
      return {};
    }
  }

  function saveHistory() {
    localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(history));
    renderStats();
    syncManager.scheduleSync();
    if (window.JLPT_FIREBASE) window.JLPT_FIREBASE.scheduleCloudUpload();
  }

  function saveBookmarks() {
    localStorage.setItem(STORAGE_KEYS.BOOKMARKS, JSON.stringify(Array.from(bookmarks)));
    syncManager.scheduleSync();
    if (window.JLPT_FIREBASE) window.JLPT_FIREBASE.scheduleCloudUpload();
  }

  function saveSrs() {
    localStorage.setItem(STORAGE_KEYS.SRS, JSON.stringify(srs));
    updateAnkiBadge();
    renderStats();
    syncManager.scheduleSync();
    if (window.JLPT_FIREBASE) window.JLPT_FIREBASE.scheduleCloudUpload();
  }

  function saveDailyStats() {
    localStorage.setItem(STORAGE_KEYS.DAILY_STATS, JSON.stringify(dailyStats));
    renderStats();
    syncManager.scheduleSync();
    if (window.JLPT_FIREBASE) window.JLPT_FIREBASE.scheduleCloudUpload();
  }

  function recordDailyActivity({ category = 'quiz', isCorrect = false, count = 1 }) {
    const today = getLocalDateString();
    if (!dailyStats[today]) {
      dailyStats[today] = {
        date: today,
        solved: 0,
        correct: 0,
        quizSolved: 0,
        grammarSolved: 0,
        readingSolved: 0,
        ankiSolved: 0,
        lastUpdated: Date.now()
      };
    }
    dailyStats[today].solved += count;
    if (isCorrect) dailyStats[today].correct += count;
    if (category === 'grammar') dailyStats[today].grammarSolved = (dailyStats[today].grammarSolved || 0) + count;
    else if (category === 'reading') dailyStats[today].readingSolved = (dailyStats[today].readingSolved || 0) + count;
    else if (category === 'anki') dailyStats[today].ankiSolved = (dailyStats[today].ankiSolved || 0) + count;
    else dailyStats[today].quizSolved = (dailyStats[today].quizSolved || 0) + count;
    dailyStats[today].lastUpdated = Date.now();

    saveDailyStats();
  }
  window.recordDailyActivity = recordDailyActivity;

  function calculateStreak() {
    const dates = Object.keys(dailyStats).filter(d => (dailyStats[d].solved || 0) > 0).sort();
    if (dates.length === 0) return 0;

    const today = getLocalDateString();
    const yesterday = getLocalDateString(Date.now() - 86400000);

    const lastStudied = dates[dates.length - 1];
    if (lastStudied !== today && lastStudied !== yesterday) {
      return 0;
    }

    let streak = 0;
    let checkDate = new Date();
    if (lastStudied !== today) {
      checkDate.setDate(checkDate.getDate() - 1);
    }

    while (true) {
      const dStr = getLocalDateString(checkDate.getTime());
      if (dailyStats[dStr] && dailyStats[dStr].solved > 0) {
        streak++;
        checkDate.setDate(checkDate.getDate() - 1);
      } else {
        break;
      }
    }
    return streak;
  }

  // Resume from the user's last solved question or next question in line
  function getResumeIndex(level, questions) {
    if (!questions || questions.length === 0) return 0;

    // 1. Check if user was previously viewing a specific question in this level
    if (state.levelIndices && state.levelIndices[level] !== undefined) {
      const idx = state.levelIndices[level];
      if (idx >= 0 && idx < questions.length) {
        const qAtIdx = questions[idx];
        // If this question is NOT yet solved, resume right here (user was reading this question)
        if (!history[qAtIdx.id] || (history[qAtIdx.id].solved || 0) === 0) {
          return idx;
        }
        // If this question WAS already solved, advance to next question
        if (idx + 1 < questions.length) {
          return idx + 1;
        }
      }
    }

    // 2. Find the question right after the most recently solved question in this level
    let mostRecentId = null;
    let maxDate = 0;
    for (const q of questions) {
      if (history[q.id] && (history[q.id].lastDate || 0) > maxDate) {
        maxDate = history[q.id].lastDate;
        mostRecentId = q.id;
      }
    }

    if (mostRecentId) {
      const solvedIdx = questions.findIndex(q => q.id === mostRecentId);
      if (solvedIdx !== -1) {
        if (solvedIdx + 1 < questions.length) {
          return solvedIdx + 1;
        }
        return solvedIdx;
      }
    }

    // 3. Otherwise find the first unsolved question
    const firstUnsolved = questions.findIndex(q => !history[q.id] || (history[q.id].solved || 0) === 0);
    if (firstUnsolved !== -1) {
      return firstUnsolved;
    }

    return 0;
  }

  // --- Anki-style Weighted Repetition Queue Builder ---
  function buildSrsDrillQueue(questions) {
    if (!questions || questions.length === 0) return [];

    const now = Date.now();
    const highMistakes = [];
    const regularMistakes = [];
    const dueQuestions = [];
    const unseenQuestions = [];
    const solvedQuestions = [];

    questions.forEach(q => {
      const m = mistakes[q.id];
      const s = srs[q.id];
      const h = history[q.id];

      if (m && !m.isMastered) {
        if (m.count >= 2) {
          highMistakes.push(q);
        } else {
          regularMistakes.push(q);
        }
      } else if (s && (s.dueDate || 0) <= now + 60000) {
        dueQuestions.push(q);
      } else if (!h || h.solved === 0) {
        unseenQuestions.push(q);
      } else {
        solvedQuestions.push(q);
      }
    });

    // Sort high-frequency mistakes by highest wrong count descending
    highMistakes.sort((a, b) => (mistakes[b.id].count || 1) - (mistakes[a.id].count || 1));
    shuffleArray(regularMistakes);
    shuffleArray(dueQuestions);
    shuffleArray(unseenQuestions);
    shuffleArray(solvedQuestions);

    const queue = [];

    // 1. High-frequency mistakes appear multiple times (up to 3 times) throughout the queue
    highMistakes.forEach(q => {
      const count = mistakes[q.id].count || 2;
      const repeats = Math.min(3, count);
      for (let r = 0; r < repeats; r++) {
        queue.push({ ...q, isWeightedRepeat: true });
      }
    });

    // 2. Regular mistakes (1~2 times)
    regularMistakes.forEach(q => {
      queue.push({ ...q, isWeightedRepeat: true });
    });

    // 3. Due spaced repetition cards
    dueQuestions.forEach(q => {
      queue.push({ ...q, isDueReview: true });
    });

    // 4. Mix in fresh unseen questions
    unseenQuestions.forEach(q => {
      queue.push({ ...q });
    });

    // 5. Already solved questions
    solvedQuestions.forEach(q => {
      queue.push({ ...q });
    });

    return interleaveQueue(queue);
  }

  function interleaveQueue(items) {
    if (items.length <= 3) return items;
    const result = [];
    const pool = [...items];

    while (pool.length > 0) {
      let foundIdx = -1;
      for (let i = 0; i < pool.length; i++) {
        const id = pool[i].id;
        const recent = result.slice(-3).map(x => x.id);
        if (!recent.includes(id)) {
          foundIdx = i;
          break;
        }
      }
      if (foundIdx === -1) foundIdx = 0;
      result.push(pool.splice(foundIdx, 1)[0]);
    }
    return result;
  }

  // --- Level & Questions Management ---
  function loadLevelQuestions(level, preserveIndex = false) {
    state.level = level;

    const rawQuestions = (window.JLPT_DATA && window.JLPT_DATA[level]) || [];
    
    // Filter by type (fallback to ALL if current type doesn't exist in this level)
    const hasHackers = rawQuestions.some(q => q.source && q.source.includes('해커스'));
    if (state.type === 'HACKERS' && !hasHackers) {
      state.type = 'ALL';
    } else if (state.type !== 'ALL' && state.type !== 'HACKERS' && !rawQuestions.some(q => q.typeName === state.type)) {
      state.type = 'ALL';
    }

    if (state.type === 'ALL') {
      currentQuestions = [...rawQuestions];
    } else if (state.type === 'HACKERS') {
      currentQuestions = rawQuestions.filter(q => q.source && q.source.includes('해커스'));
    } else {
      currentQuestions = rawQuestions.filter(q => q.typeName === state.type);
    }

    if (state.mode === 'new-drill' || state.mode === 'srs-drill') {
      // 새로운 문제 풀기: 아직 풀지 않은(미풀이) 문제만 추출
      const unseen = currentQuestions.filter(q => !history[q.id] || (history[q.id].solved || 0) === 0);
      currentQuestions = unseen;
      if (state.isShuffled) {
        shuffleArray(currentQuestions);
      }
      if (!preserveIndex) {
        state.currentIndex = 0;
      }
    } else {
      if (state.isShuffled) {
        shuffleArray(currentQuestions);
      }
      if (!preserveIndex) {
        state.currentIndex = getResumeIndex(level, currentQuestions);
      }
    }

    state.answered = false;
    state.selectedOption = null;

    saveState();
    updateLevelTabsUI();
    renderTypeFilterChips();
  }

  function shuffleArray(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
  }

  function updateLevelTabsUI() {
    document.querySelectorAll('#level-tabs-container .level-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.level === state.level);
    });

    // Update counts on buttons if available
    ['N1', 'N2', 'N3', 'N4', 'N5'].forEach(lvl => {
      const cntEl = document.getElementById(`count-${lvl.toLowerCase()}`);
      if (cntEl && window.JLPT_DATA && window.JLPT_DATA[lvl]) {
        cntEl.textContent = window.JLPT_DATA[lvl].length.toLocaleString();
      }
    });
  }

  function renderTypeFilterChips() {
    const container = document.getElementById('type-filter-container');
    if (!container) return;

    const rawQuestions = (window.JLPT_DATA && window.JLPT_DATA[state.level]) || [];
    const typeCounts = { ALL: rawQuestions.length };

    let hackersCount = 0;
    rawQuestions.forEach(q => {
      typeCounts[q.typeName] = (typeCounts[q.typeName] || 0) + 1;
      if (q.source && q.source.includes('해커스')) hackersCount++;
    });

    let html = `<button class="type-chip ${state.type === 'ALL' ? 'active' : ''}" data-type="ALL">전체 (${typeCounts.ALL})</button>`;
    if (hackersCount > 0) {
      html += `<button class="type-chip ${state.type === 'HACKERS' ? 'active' : ''}" data-type="HACKERS">📘 해커스 모의고사 (${hackersCount})</button>`;
    }
    
    for (const [tName, count] of Object.entries(typeCounts)) {
      if (tName === 'ALL') continue;
      html += `<button class="type-chip ${state.type === tName ? 'active' : ''}" data-type="${tName}">${tName} (${count})</button>`;
    }

    container.innerHTML = html;

    container.querySelectorAll('.type-chip').forEach(chip => {
      chip.addEventListener('click', () => {
        state.type = chip.dataset.type;
        loadLevelQuestions(state.level);
        renderCurrentQuestion();
      });
    });
  }

  // --- Question Rendering & Interaction ---
  function renderCurrentQuestion() {
    const qTextEl = document.getElementById('q-text');
    const qTransEl = document.getElementById('q-translation');
    const qInstructEl = document.getElementById('q-instruction');
    const badgeLevel = document.getElementById('q-badge-level');
    const badgeType = document.getElementById('q-badge-type');
    const indicator = document.getElementById('q-index-indicator');
    const mistakeBadge = document.getElementById('q-mistake-status');
    const btnBookmark = document.getElementById('btn-bookmark');
    const explBox = document.getElementById('explanation-box');
    const optionsContainer = document.getElementById('options-container');

    if (!currentQuestions || currentQuestions.length === 0) {
      if (state.mode === 'new-drill' || state.mode === 'srs-drill') {
        qTextEl.innerHTML = `
          <div style="text-align:center; padding:2.5rem 1rem;">
            <div style="font-size:2.5rem; margin-bottom:0.75rem;">🎉</div>
            <div style="font-size:1.2rem; font-weight:700; color:var(--text-primary); margin-bottom:0.5rem;">
              새로운 문제를 모두 풀었습니다!
            </div>
            <div style="font-size:0.95rem; color:var(--text-muted); line-height:1.6;">
              해당 레벨(${state.level}) 및 유형(${state.type})의 미풀이 문제를 전부 완주하셨습니다.<br>
              <strong>[⚡ 즉시 풀기]</strong>로 복습하거나 다른 레벨/유형을 선택해 보세요.
            </div>
          </div>
        `;
      } else {
        qTextEl.innerHTML = '<div style="color:var(--text-muted); font-size:1.1rem;">해당 조건에 맞는 문제가 없습니다. 다른 필터를 선택해 주세요.</div>';
      }
      const emptyQuizPassage = document.getElementById('quiz-passage-panel');
      if (emptyQuizPassage) emptyQuizPassage.classList.add('hidden');
      qTransEl.textContent = '';
      optionsContainer.innerHTML = '';
      explBox.classList.add('hidden');
      if (indicator) indicator.textContent = '0 / 0';
      return;
    }

    // Bounds checking
    if (state.currentIndex >= currentQuestions.length) state.currentIndex = 0;
    if (state.currentIndex < 0) state.currentIndex = currentQuestions.length - 1;

    state.levelIndices[state.level] = state.currentIndex;

    const q = currentQuestions[state.currentIndex];
    state.answered = false;
    state.selectedOption = null;

    // Header info
    badgeLevel.textContent = q.level;
    badgeType.textContent = q.source ? `${q.typeName} · ${q.source}` : q.typeName;
    indicator.textContent = `# ${state.currentIndex + 1} / ${currentQuestions.length.toLocaleString()}`;
    qInstructEl.textContent = q.instruction || '문제를 잘 읽고 알맞은 것을 고르세요.';

    // Bookmark state
    const isBookmarked = bookmarks.has(q.id);
    btnBookmark.classList.toggle('active', isBookmarked);

    // Quick Yomigana and Korean Translation toggle buttons
    const btnQuickFurigana = document.getElementById('btn-quick-furigana');
    if (btnQuickFurigana) {
      btnQuickFurigana.classList.toggle('active', state.furigana);
      const dot = btnQuickFurigana.querySelector('.pill-dot');
      if (dot) dot.classList.toggle('active', state.furigana);
    }

    const btnQuickTrans = document.getElementById('btn-quick-trans');
    if (btnQuickTrans) {
      btnQuickTrans.classList.toggle('active', state.showTrans);
      const dot = btnQuickTrans.querySelector('.pill-dot');
      if (dot) dot.classList.toggle('active', state.showTrans);
    }

    // Mistake badge & Anki frequency indicators
    const m = mistakes[q.id];
    mistakeBadge.style.color = '';
    mistakeBadge.style.borderColor = '';
    mistakeBadge.style.background = '';
    if (q.isRequeued) {
      mistakeBadge.classList.remove('hidden');
      mistakeBadge.style.color = '#ef4444';
      mistakeBadge.style.borderColor = 'rgba(239, 68, 68, 0.4)';
      mistakeBadge.style.background = 'rgba(239, 68, 68, 0.12)';
      mistakeBadge.textContent = '🔄 방금 틀린 문제 재도전 (안키 반복)';
    } else if (m && !m.isMastered) {
      mistakeBadge.classList.remove('hidden');
      if (m.count >= 2) {
        mistakeBadge.style.color = '#dc2626';
        mistakeBadge.style.borderColor = 'rgba(220, 38, 38, 0.4)';
        mistakeBadge.style.background = 'rgba(220, 38, 38, 0.15)';
        mistakeBadge.textContent = `🔥 누적 오답 ${m.count}회 (빈도 집중)`;
      } else {
        mistakeBadge.textContent = `⚠️ 오답 ${m.count}회`;
      }
    } else if (m && m.isMastered) {
      mistakeBadge.classList.remove('hidden');
      mistakeBadge.style.color = 'var(--success)';
      mistakeBadge.style.borderColor = 'var(--success-border)';
      mistakeBadge.style.background = 'var(--success-bg)';
      mistakeBadge.textContent = '✨ 정복 완료';
    } else if (state.mode === 'new-drill' || state.mode === 'srs-drill') {
      mistakeBadge.classList.remove('hidden');
      mistakeBadge.style.color = '#3b82f6';
      mistakeBadge.style.borderColor = 'rgba(59, 130, 246, 0.3)';
      mistakeBadge.style.background = 'rgba(59, 130, 246, 0.1)';
      mistakeBadge.textContent = '✨ 새로운 문제 풀기';
    } else {
      mistakeBadge.classList.add('hidden');
    }

    // Render Reading Passage Box if this is a reading comprehension question
    renderPassagePanelInView('quiz', q);

    // Text rendering with furigana toggle
    let displayedQuestion = state.furigana ? (q.qRuby || q.qPlain) : q.qPlain;
    qTextEl.innerHTML = isReadingItem(q)
      ? formatReadingPassageHtml(displayedQuestion, state.furigana, extractBlankNumberFromPrompt(q.qPlain))
      : formatQuestionDisplay(displayedQuestion, q.typeCode);
    
    // Question Translation
    qTransEl.textContent = q.qTrans || '';
    if (state.showTrans || state.answered) {
      qTransEl.classList.remove('hidden');
    } else {
      qTransEl.classList.add('hidden');
    }

    // Question text interaction (Long-press or click toggles question translation)
    if (qTextEl) {
      let qPressTimer = null;
      let qMoved = false;
      let qStartX = 0;
      let qStartY = 0;
      let isQLongPress = false;

      qTextEl.onpointerdown = (e) => {
        qMoved = false;
        isQLongPress = false;
        qStartX = e.clientX;
        qStartY = e.clientY;

        qPressTimer = setTimeout(() => {
          if (!qMoved && q.qTrans) {
            isQLongPress = true;
            qTransEl.classList.toggle('hidden');
            if (navigator.vibrate) navigator.vibrate(30);
          }
        }, 250);
      };

      qTextEl.onpointermove = (e) => {
        if (Math.abs(e.clientX - qStartX) > 8 || Math.abs(e.clientY - qStartY) > 8) {
          qMoved = true;
          clearTimeout(qPressTimer);
        }
      };

      qTextEl.onpointerup = () => clearTimeout(qPressTimer);
      qTextEl.onpointercancel = () => clearTimeout(qPressTimer);

      qTextEl.onclick = () => {
        if (!isQLongPress && q.qTrans) {
          qTransEl.classList.toggle('hidden');
        }
        isQLongPress = false;
      };
    }

    // Render Options (Clean display with hidden inline translation)
    let optionsHtml = '';
    const isTransVisible = state.showTrans || state.answered;

    q.options.forEach((opt, idx) => {
      const copyDisplay = state.furigana ? opt.copy : (opt.copyNoRuby || opt.copy);
      
      let transHtml = '';
      if (opt.trans) {
        transHtml = `<div class="opt-trans-text ${isTransVisible ? '' : 'hidden'}" id="opt-trans-${idx}">${escapeHtml(opt.trans)}</div>`;
      }

      optionsHtml += `
        <button class="option-btn" data-index="${idx}" id="opt-${idx}">
          <span class="opt-marker">${opt.marker || (idx + 1)}</span>
          <div class="opt-content">
            <span class="opt-text">${copyDisplay}</span>
            ${transHtml}
          </div>
        </button>
      `;
    });
    optionsContainer.innerHTML = optionsHtml;

    // Attach long-press (reveal Korean translation) and click (submit answer) to option buttons
    optionsContainer.querySelectorAll('.option-btn').forEach((btn, idx) => {
      let optPressTimer = null;
      let isLongPress = false;
      let pointerMoved = false;
      let startX = 0;
      let startY = 0;

      btn.addEventListener('pointerdown', (e) => {
        isLongPress = false;
        pointerMoved = false;
        startX = e.clientX;
        startY = e.clientY;
        btn.classList.add('pressing');

        optPressTimer = setTimeout(() => {
          if (!pointerMoved && q.options[idx]) {
            isLongPress = true;
            btn.classList.remove('pressing');
            btn.classList.add('long-pressing');

            // Reveal/toggle this option's Korean translation
            const transEl = document.getElementById(`opt-trans-${idx}`);
            if (transEl) {
              transEl.classList.toggle('hidden');
            }
            if (navigator.vibrate) navigator.vibrate(35);

            setTimeout(() => btn.classList.remove('long-pressing'), 350);
          }
        }, 250); // 250ms long-press threshold
      });

      btn.addEventListener('pointermove', (e) => {
        if (Math.abs(e.clientX - startX) > 8 || Math.abs(e.clientY - startY) > 8) {
          pointerMoved = true;
          clearTimeout(optPressTimer);
          btn.classList.remove('pressing', 'long-pressing');
        }
      });

      btn.addEventListener('pointerup', () => {
        clearTimeout(optPressTimer);
        btn.classList.remove('pressing');
      });

      btn.addEventListener('pointercancel', () => {
        clearTimeout(optPressTimer);
        btn.classList.remove('pressing', 'long-pressing');
      });

      // Click listener: Only submit if this was a quick click, NOT a long-press!
      btn.addEventListener('click', (e) => {
        if (isLongPress) {
          e.preventDefault();
          e.stopPropagation();
          isLongPress = false;
          return; // Do NOT submit answer on long-press!
        }
        btn.classList.remove('pressing', 'long-pressing');
        const optIdx = parseInt(btn.dataset.index, 10);
        handleOptionSelect(optIdx);
      });
    });

    // Hide explanation initially
    explBox.classList.add('hidden');
  }

  function formatQuestionDisplay(text, typeCode) {
    if (!text) return '';
    return text
      .replace(/\(　\)/g, '<span class="question-blank">(　)</span>')
      .replace(/\[(.*?)\]/g, '<span class="question-target-word">【$1】</span>');
  }

  function handleOptionSelect(optIndex) {
    if (state.answered && (state.mode === 'drill' || state.mode === 'new-drill' || state.mode === 'srs-drill' || state.mode === 'mistake-drill')) return;

    const q = currentQuestions[state.currentIndex];
    const selectedOpt = q.options[optIndex];
    if (!selectedOpt) return;

    state.answered = true;
    state.selectedOption = optIndex;

    const isCorrect = selectedOpt.isCorrect;
    const optionBtns = document.querySelectorAll('.option-btn');

    // Auto-reveal all translations upon answering
    const qTransEl = document.getElementById('q-translation');
    if (qTransEl) qTransEl.classList.remove('hidden');
    document.querySelectorAll('.opt-trans-text').forEach(el => el.classList.remove('hidden'));

    // Update button visual states
    optionBtns.forEach((btn, idx) => {
      btn.classList.add('disabled');
      if (q.options[idx].isCorrect) {
        btn.classList.add('state-correct');
      }
      if (idx === optIndex && !isCorrect) {
        btn.classList.add('state-wrong');
      }
    });

    // Update History stats
    if (!history[q.id]) {
      history[q.id] = { solved: 0, correct: 0, lastResult: isCorrect, lastDate: Date.now() };
    }
    history[q.id].solved++;
    if (isCorrect) history[q.id].correct++;
    history[q.id].lastResult = isCorrect;
    history[q.id].lastDate = Date.now();
    saveHistory();
    recordDailyActivity({ category: 'quiz', isCorrect: isCorrect, count: 1 });

    // Auto-update Mistake Notebook & Anki SRS
    if (!isCorrect) {
      sound.playWrong();
      const now = Date.now();
      if (!mistakes[q.id]) {
        mistakes[q.id] = {
          ...q,
          count: 1,
          firstWrongDate: now,
          lastWrongDate: now,
          lastModified: now,
          wrongChoice: selectedOpt.copy,
          isMastered: false,
          isBookmarked: bookmarks.has(q.id)
        };
      } else {
        mistakes[q.id].count++;
        mistakes[q.id].lastWrongDate = now;
        mistakes[q.id].lastModified = now;
        mistakes[q.id].wrongChoice = selectedOpt.copy;
        mistakes[q.id].isMastered = false;
      }
      saveMistakes();

      // Automatically enroll or update in Anki SRS with 'again' (1 day interval)
      const curSrs = srs[q.id] || {
        id: q.id,
        level: q.level || state.level,
        repetitions: 0,
        interval: 1,
        easeFactor: 2.5,
        state: 'learning',
        lapses: 0
      };
      srs[q.id] = calculateNextSrs(curSrs, 'again');
      saveSrs();

      if (state.mode === 'srs-drill') {
        const offset = Math.min(3, Math.max(2, currentQuestions.length - state.currentIndex - 1));
        const targetIndex = state.currentIndex + offset + 1;
        currentQuestions.splice(targetIndex, 0, { ...q, isRequeued: true });
        showToast(`🔁 [안키 빈도 반복] ${offset + 1}문제 뒤에 다시 출제됩니다! (누적 오답 ${mistakes[q.id].count}회)`);
      } else {
        showToast('⚠️ 오답노트 & 안키 복습 덱에 자동 등록되었습니다.');
      }
    } else {
      sound.playCorrect();
      // If this was an existing mistake, celebrate mastery!
      if (mistakes[q.id] && !mistakes[q.id].isMastered) {
        const now = Date.now();
        mistakes[q.id].isMastered = true;
        mistakes[q.id].masteredDate = now;
        mistakes[q.id].lastModified = now;
        saveMistakes();
        if (state.mode === 'srs-drill' && q.isRequeued) {
          showToast('🎉 재도전 성공! 오답을 완전히 극복했습니다.');
        } else {
          showToast('🎉 오답노트 문제 정복(마스터) 완료!');
        }
      }

      // If card was in Anki SRS deck, reward with 'good'
      if (srs[q.id]) {
        srs[q.id] = calculateNextSrs(srs[q.id], 'good');
        saveSrs();
      }
    }

    state.levelIndices[state.level] = state.currentIndex;
    saveState();

    // Reveal Explanation Drawer in drill mode
    if (state.mode === 'drill' || state.mode === 'new-drill' || state.mode === 'srs-drill' || state.mode === 'mistake-drill') {
      revealExplanation(q, isCorrect);
    }
  }

  function revealExplanation(q, isCorrect) {
    const explBox = document.getElementById('explanation-box');
    const resultBanner = document.getElementById('result-banner');
    const resultIcon = document.getElementById('result-icon');
    const resultText = document.getElementById('result-text');
    const autoNoteTag = document.getElementById('auto-note-tag');
    const autoNoteText = document.getElementById('auto-note-text');
    const csJa = document.getElementById('cs-ja');
    const csKo = document.getElementById('cs-ko');
    const csCard = document.getElementById('completed-sentence-card');
    const explMain = document.getElementById('expl-main-text');
    const choiceNotesList = document.getElementById('choice-notes-list');

    explBox.classList.remove('hidden');

    if (isCorrect) {
      resultBanner.className = 'result-banner is-correct';
      resultIcon.textContent = '✓';
      resultText.textContent = '정답입니다! 잘하셨습니다.';
      autoNoteTag.classList.add('hidden');
    } else {
      resultBanner.className = 'result-banner is-wrong';
      resultIcon.textContent = '✗';
      resultText.textContent = '아쉽습니다. 오답입니다.';
      autoNoteTag.classList.remove('hidden');
      autoNoteText.textContent = `오답노트에 기록됨 (총 ${mistakes[q.id] ? mistakes[q.id].count : 1}회 오답)`;
    }

    // Update Quiz Anki SRS Bar
    const quizAnkiStatusTag = document.getElementById('quiz-anki-status-tag');
    if (quizAnkiStatusTag) {
      const card = srs[q.id];
      if (card) {
        const stateName = card.state === 'mastered' ? '✨ 마스터' : (card.state === 'review' ? '복습' : '학습중');
        const dueText = getCardDueDateText(card);
        quizAnkiStatusTag.textContent = `${stateName} (${card.interval}일 간격 · ${dueText})`;
      } else {
        quizAnkiStatusTag.textContent = '새 카드 (클릭하여 안키 복습 주기 지정)';
      }

      ['again', 'hard', 'good', 'easy'].forEach(grade => {
        const btn = document.getElementById(`quiz-btn-anki-${grade}`);
        if (btn) {
          btn.onclick = () => {
            const currentCard = srs[q.id] || {
              id: q.id,
              level: q.level || state.level,
              repetitions: 0,
              interval: 1,
              easeFactor: 2.5,
              state: 'learning',
              lapses: 0
            };
            const next = calculateNextSrs(currentCard, grade);
            srs[q.id] = next;
            saveSrs();
            showToast(`🔁 안키: ${next.interval}일 후 복습으로 저장되었습니다.`);
            const stateName = next.state === 'mastered' ? '✨ 마스터' : (next.state === 'review' ? '복습' : '학습중');
            quizAnkiStatusTag.textContent = `${stateName} (${next.interval}일 간격 · ${getCardDueDateText(next)})`;
          };
        }
      });
    }

    // Complete sentence display
    if (q.ansJa && q.typeCode !== 'kanji_reading') {
      csCard.classList.remove('hidden');
      csJa.textContent = q.ansJa;
      csKo.textContent = q.ansKo || '';
    } else {
      csCard.classList.add('hidden');
    }

    // Core explanation
    explMain.innerHTML = formatExplanation(q.expl && q.expl.main ? q.expl.main : '정답과 해설을 확인하고 복습하세요.');

    // Choice notes breakdown
    if (q.expl && q.expl.choices && q.expl.choices.length > 0) {
      let choicesHtml = '';
      q.expl.choices.forEach(c => {
        choicesHtml += `
          <div class="choice-note-item">
            <span class="choice-note-marker">${c.marker}</span>
            <span>${escapeHtml(c.note)}</span>
          </div>
        `;
      });
      choiceNotesList.innerHTML = choicesHtml;
      document.getElementById('expl-choices-section').classList.remove('hidden');
    } else {
      document.getElementById('expl-choices-section').classList.add('hidden');
    }

    // Scroll to explanation smoothly
    explBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function nextQuestion() {
    if (state.currentIndex < currentQuestions.length - 1) {
      state.currentIndex++;
    } else {
      state.currentIndex = 0;
      showToast('한 바퀴를 모두 풀었습니다! 처음 문제로 돌아갑니다.');
    }
    state.levelIndices[state.level] = state.currentIndex;
    saveState();
    renderCurrentQuestion();
    if (window.innerWidth <= 900 || document.documentElement.classList.contains('is-mobile-device')) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  function prevQuestion() {
    if (state.currentIndex > 0) {
      state.currentIndex--;
    } else {
      state.currentIndex = currentQuestions.length - 1;
    }
    state.levelIndices[state.level] = state.currentIndex;
    saveState();
    renderCurrentQuestion();
    if (window.innerWidth <= 900 || document.documentElement.classList.contains('is-mobile-device')) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  // --- Mistakes Notebook Tab Rendering ---
  function renderMistakesList() {
    const listContainer = document.getElementById('mistakes-list');
    const emptyState = document.getElementById('mistakes-empty-state');
    updateMistakesHeroStats();

    const searchKeyword = (document.getElementById('input-mistake-search')?.value || '').trim().toLowerCase();
    const filterLevel = document.getElementById('select-mistake-level')?.value || 'ALL';
    const filterType = document.getElementById('select-mistake-type')?.value || 'ALL';
    const filterStatus = document.getElementById('select-mistake-status')?.value || 'ALL';
    const allMistakes = Object.values(mistakes || {});

    // Filter items
    let filtered = allMistakes.map(m => hydrateMistake(m)).filter(m => {
      if (!m) return false;
      if (filterLevel !== 'ALL' && m.level !== filterLevel) return false;
      if (filterType !== 'ALL') {
        const readingFlag = isReadingItem(m);
        if (filterType === 'READING_ALL') {
          if (!readingFlag) return false;
        } else if (filterType === 'GRAMMAR_ALL') {
          if (readingFlag || !(m.typeCode === 'grammar' || (m.typeName && m.typeName.includes('문법')))) return false;
        } else if (filterType === 'EXTERNAL_ALL') {
          if (readingFlag || !(m.typeCode === 'external' || m.source === 'nihonez')) return false;
        } else if (filterType.startsWith('독해 - ')) {
          if (!readingFlag || !(m.typeName || '').replace(/\s+/g, '').startsWith(filterType.replace(/\s+/g, ''))) return false;
        } else if (m.typeName !== filterType) {
          return false;
        }
      }
      if (filterStatus === 'active' && m.isMastered) return false;
      if (filterStatus === 'mastered' && !m.isMastered) return false;
      if (filterStatus === 'bookmarked' && !bookmarks.has(m.id)) return false;

      if (searchKeyword) {
        const text = `${m.qPlain || ''} ${m.qTrans || ''} ${m.passageTitle || ''} ${m.passagePlain || ''} ${m.ansJa || ''} ${m.ansKo || ''} ${m.expl?.main || ''}`.toLowerCase();
        if (!text.includes(searchKeyword)) return false;
      }
      return true;
    });

    // Sort by latest wrong date descending
    // Sort: 1) Most frequent mistakes first (많이 틀린 순), 2) Latest date
    filtered.sort((a, b) => {
      if ((b.count || 1) !== (a.count || 1)) {
        return (b.count || 1) - (a.count || 1);
      }
      return (b.lastWrongDate || 0) - (a.lastWrongDate || 0);
    });

    if (filtered.length === 0) {
      listContainer.innerHTML = '';
      emptyState.classList.remove('hidden');
      return;
    }

    emptyState.classList.add('hidden');
    let html = '';
    filtered.forEach(m => {
      const isBookmarked = bookmarks.has(m.id);
      const isMastered = m.isMastered;
      const correctOpt = (m.options || []).find(o => o.isCorrect);
      const readingFlag = isReadingItem(m);
      const blankNum = extractBlankNumberFromPrompt(m.qPlain);
      const passagePreviewHtml = readingFlag && m.passagePlain ? `
        <div class="mc-reading-meta">
          <span class="mistake-passage-pill">📖 지문</span>
          <strong style="font-size:0.88rem; color:var(--text-primary);">${escapeHtml(m.passageTitle || '독해 지문')}</strong>
          ${m.passageSource ? `<span style="font-size:0.76rem; color:var(--text-muted);">(${escapeHtml(m.passageSource)})</span>` : ''}
        </div>
        <details class="mc-passage-details">
          <summary><span>📜 독해 지문 본문 보기 (${m.passagePlain.length}자)</span></summary>
          <div class="mc-passage-content ${state.furigana ? '' : 'hide-ruby'}">${formatReadingPassageHtml(state.furigana ? (m.passageRuby || m.passagePlain) : m.passagePlain, state.furigana, blankNum)}${m.passageTrans ? `<div class="mc-passage-trans-preview">🇰🇷 ${escapeHtml(m.passageTrans)}</div>` : ''}</div>
        </details>
      ` : '';

      html += `
        <div class="mistake-card-item ${isMastered ? 'is-mastered' : ''}" data-id="${m.id}">
          <div class="mc-header">
            <div class="mc-meta">
              <span class="badge badge-level">${m.level}</span>
              <span class="badge badge-type">${m.typeName}</span>
              <span class="badge badge-mistake">⚠️ 오답 ${m.count}회</span>
              ${isMastered ? '<span class="badge" style="background:var(--success); color:#fff;">✨ 정복됨</span>' : ''}
            </div>
            <div class="mc-actions">
              <button class="btn btn-primary btn-sm btn-mc-drill" data-id="${m.id}" title="오답노트에서 지문과 함께 바로 풀기">
                ⚡ 복습 풀기
              </button>
              ${readingFlag && m.passageId ? `
                <button class="btn btn-secondary btn-sm btn-mc-open-reading" data-passage-id="${m.passageId}" data-qid="${m.id}" title="독해 탭의 2단 지문 뷰어에서 열기">
                  📖 독해 탭 이동
                </button>
              ` : ''}
              <button class="btn btn-ghost btn-sm btn-mc-bookmark ${isBookmarked ? 'active' : ''}" data-id="${m.id}" title="북마크">
                ★
              </button>
              <button class="btn btn-secondary btn-sm btn-mc-master" data-id="${m.id}">
                ${isMastered ? '마스터 취소' : '✓ 정복 완료'}
              </button>
              <button class="btn btn-danger-ghost btn-sm btn-mc-delete" data-id="${m.id}" title="오답노트에서 영구 삭제">
                ✕
              </button>
            </div>
          </div>

          ${passagePreviewHtml}
          <div class="mc-question">${escapeHtml(m.qPlain)}</div>
          <div class="mc-trans">${escapeHtml(m.qTrans || '')}</div>

          <div class="mc-details">
            <div class="mc-ans-row">
              <span class="mc-ans-badge">정답:</span>
              <span>${correctOpt ? escapeHtml((correctOpt.marker ? correctOpt.marker + ' ' : '') + (correctOpt.copy || '')) : ''} ${correctOpt && correctOpt.trans ? '(' + escapeHtml(correctOpt.trans) + ')' : ''}</span>
              ${m.wrongChoice ? `<span style="color:var(--danger); font-size:0.8rem; margin-left:auto;">(내가 찍은 답: ${escapeHtml(m.wrongChoice)})</span>` : ''}
            </div>
            ${m.ansJa && !readingFlag && m.typeCode !== 'kanji_reading' ? `<div style="color:var(--text-secondary); font-size:0.85rem;">완성문: ${escapeHtml(m.ansJa)}</div>` : ''}
            ${m.evidenceText ? `<div style="color:var(--primary); font-size:0.84rem; margin-top:0.35rem;">🎯 지문 근거: ${escapeHtml(m.evidenceText)}</div>` : ''}
            <div class="mc-expl-preview" style="margin-top:0.6rem;">${formatExplanation(m.expl?.main || '')}</div>
          </div>
        </div>
      `;
    });

    listContainer.innerHTML = html;

    // Attach listeners for card actions
    listContainer.querySelectorAll('.btn-mc-open-reading').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const el = e.target.closest('button');
        const pId = el?.dataset.passageId;
        const qId = el?.dataset.qid;
        if (window.readingApp && typeof window.readingApp.openPassageById === 'function') {
          window.readingApp.openPassageById(pId, qId);
        }
      });
    });
    listContainer.querySelectorAll('.btn-mc-drill').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const id = e.target.closest('button').dataset.id;
        if (id && window.app && window.app.startAnkiSingleCard) {
          window.app.startAnkiSingleCard(id);
        }
      });
    });

    listContainer.querySelectorAll('.btn-mc-master').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const id = e.target.closest('button').dataset.id;
        if (mistakes[id]) {
          const now = Date.now();
          mistakes[id].isMastered = !mistakes[id].isMastered;
          mistakes[id].lastModified = now;
          if (mistakes[id].isMastered) mistakes[id].masteredDate = now;
          saveMistakes();
          renderMistakesList();
        }
      });
    });

    listContainer.querySelectorAll('.btn-mc-bookmark').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const id = e.target.closest('button').dataset.id;
        if (bookmarks.has(id)) {
          bookmarks.delete(id);
        } else {
          bookmarks.add(id);
        }
        saveBookmarks();
        renderMistakesList();
      });
    });

    listContainer.querySelectorAll('.btn-mc-delete').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const id = e.target.closest('button').dataset.id;
        if (confirm('이 문제를 오답노트에서 삭제하시겠습니까?')) {
          recordMistakeDeletion(id);
          delete mistakes[id];
          if (srs[id]) delete srs[id];
          saveMistakes();
          saveSrs();
          renderMistakesList();
        }
      });
    });
  }

  // --- Export Mistakes to Markdown for NotebookLM ---
  function exportMistakesToMarkdown() {
    const allMistakes = Object.values(mistakes).map(m => hydrateMistake(m));
    if (allMistakes.length === 0) {
      showToast('내보낼 오답노트가 비어 있습니다.');
      return;
    }

    let md = `# 📓 JLPT 실전 오답노트 (${allMistakes.length}문제)\n\n`;
    md += `> 생성 일자: ${new Date().toLocaleDateString('ko-KR')} | JLPT Master 자동 수집 오답노트\n\n`;
    md += `---\n\n`;

    allMistakes.forEach((m, idx) => {
      const correctOpt = m.options.find(o => o.isCorrect);
      md += `### [오답 ${idx + 1}] ${m.level} ${m.typeName} (총 ${m.count}회 오답)\n\n`;
      md += `- **지시사항**: ${m.instruction || ''}\n`;
      md += `- **문제**: ${m.qPlain}\n`;
      if (m.qTrans) md += `- **해석**: ${m.qTrans}\n`;
      md += `- **보기**:\n`;
      m.options.forEach(o => {
        const mark = o.isCorrect ? ' **[정답]**' : '';
        const tr = o.trans ? ` (${o.trans})` : '';
        md += `  - ${o.marker} ${o.copy}${tr}${mark}\n`;
      });
      if (correctOpt) {
        md += `- **정답**: ${correctOpt.marker} ${correctOpt.copy} ${correctOpt.trans ? '(' + correctOpt.trans + ')' : ''}\n`;
      }
      if (m.ansJa && m.typeCode !== 'kanji_reading') {
        md += `- **완성 문장**: ${m.ansJa}\n`;
        if (m.ansKo) md += `- **완성 해석**: ${m.ansKo}\n`;
      }
      if (m.expl && m.expl.main) {
        md += `- **정답 해설**: ${m.expl.main}\n`;
        if (m.expl.choices && m.expl.choices.length > 0) {
          m.expl.choices.forEach(c => {
            md += `  - ${c.marker}: ${c.note}\n`;
          });
        }
      }
      md += `\n---\n\n`;
    });

    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `JLPT_오답노트_${new Date().toISOString().slice(0, 10)}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    showToast('📥 오답노트 마크다운 파일이 다운로드되었습니다.');
  }

  // --- Export Mistakes to CSV (Excel compatible with UTF-8 BOM) ---
  function exportMistakesToCsv() {
    const allMistakes = Object.values(mistakes).map(m => hydrateMistake(m));
    if (allMistakes.length === 0) {
      showToast('내보낼 오답노트가 비어 있습니다.');
      return;
    }

    const headers = [
      '번호', '급수', '문제유형', '오답횟수', '정복여부', '지시사항',
      '문제(일본어)', '문제해석',
      '보기1', '보기2', '보기3', '보기4',
      '정답', '정답해석', '정답완성문장', '완성문장해석', '해설'
    ];

    function escapeCsv(cell) {
      if (cell === null || cell === undefined) return '""';
      const str = String(cell).replace(/"/g, '""').replace(/\r?\n/g, ' ');
      return `"${str}"`;
    }

    const rows = [headers.join(',')];

    allMistakes.forEach((m, idx) => {
      const correctOpt = m.options ? m.options.find(o => o.isCorrect) : null;
      const optTexts = (m.options || []).map(o => {
        let t = `${o.marker || ''} ${o.copy || ''}`;
        if (o.trans) t += ` (${o.trans})`;
        if (o.isCorrect) t += ' [정답]';
        return t;
      });
      while (optTexts.length < 4) optTexts.push('');

      let explText = '';
      if (m.expl && m.expl.main) {
        explText = m.expl.main;
        if (m.expl.choices && m.expl.choices.length > 0) {
          explText += ' | ' + m.expl.choices.map(c => `${c.marker}: ${c.note}`).join('; ');
        }
      }

      const row = [
        idx + 1,
        escapeCsv(m.level || ''),
        escapeCsv(m.typeName || ''),
        m.count || 1,
        escapeCsv(m.isMastered ? '정복완료' : '복습대기'),
        escapeCsv(m.instruction || ''),
        escapeCsv(m.qPlain || ''),
        escapeCsv(m.qTrans || ''),
        escapeCsv(optTexts[0]),
        escapeCsv(optTexts[1]),
        escapeCsv(optTexts[2]),
        escapeCsv(optTexts[3]),
        escapeCsv(correctOpt ? `${correctOpt.marker || ''} ${correctOpt.copy || ''}` : ''),
        escapeCsv(correctOpt && correctOpt.trans ? correctOpt.trans : ''),
        escapeCsv(m.ansJa || ''),
        escapeCsv(m.ansKo || ''),
        escapeCsv(explText)
      ];
      rows.push(row.join(','));
    });

    const csvContent = '\uFEFF' + rows.join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `JLPT_오답노트_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    showToast('📊 오답노트 엑셀/CSV 파일이 다운로드되었습니다.');
  }

  // --- Export Mistakes to Clean Printable PDF Report ---
  function exportMistakesToPdf() {
    const allMistakes = Object.values(mistakes).map(m => hydrateMistake(m));
    if (allMistakes.length === 0) {
      showToast('인쇄/저장할 오답노트가 비어 있습니다.');
      return;
    }

    const activeCount = allMistakes.filter(m => !m.isMastered).length;
    const masteredCount = allMistakes.filter(m => m.isMastered).length;

    const reportHtml = `<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8">
  <title>JLPT 스마트 오답노트 & 학습 보고서</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;600;700&family=Noto+Sans+KR:wght@400;600;700&family=Outfit:wght@600;700&display=swap" rel="stylesheet">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Noto Sans KR', 'Noto Sans JP', -apple-system, BlinkMacSystemFont, sans-serif;
      background: #f8fafc;
      color: #1e293b;
      line-height: 1.6;
      padding: 2.5rem 1.5rem;
    }
    .container {
      max-width: 860px;
      margin: 0 auto;
      background: #ffffff;
      padding: 2.5rem;
      border-radius: 16px;
      box-shadow: 0 4px 20px rgba(0,0,0,0.06);
    }
    .header-bar {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #e2e8f0;
      padding-bottom: 1.5rem;
      margin-bottom: 2rem;
    }
    .title-area h1 {
      font-size: 1.65rem;
      font-weight: 800;
      color: #0f172a;
      letter-spacing: -0.02em;
    }
    .meta-date {
      font-size: 0.88rem;
      color: #64748b;
      margin-top: 0.25rem;
    }
    .summary-pills {
      display: flex;
      flex-wrap: wrap;
      gap: 0.6rem;
      margin-top: 0.75rem;
    }
    .pill {
      font-size: 0.82rem;
      font-weight: 700;
      padding: 0.3rem 0.8rem;
      border-radius: 9999px;
    }
    .pill-blue { background: #e0e7ff; color: #4338ca; }
    .pill-green { background: #dcfce7; color: #15803d; }
    .pill-wrong { background: #fee2e2; color: #dc2626; }
    
    .actions-bar {
      display: flex;
      gap: 0.5rem;
    }
    .btn-action {
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      background: #4f46e5;
      color: #ffffff;
      border: none;
      padding: 0.65rem 1.25rem;
      border-radius: 8px;
      font-size: 0.92rem;
      font-weight: 700;
      cursor: pointer;
      box-shadow: 0 2px 8px rgba(79, 70, 229, 0.3);
      transition: all 0.2s;
    }
    .btn-action:hover { background: #4338ca; }

    .mistake-card {
      background: #ffffff;
      border: 1.5px solid #e2e8f0;
      border-radius: 12px;
      padding: 1.4rem;
      margin-bottom: 1.5rem;
      page-break-inside: avoid;
    }
    .card-top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 0.75rem;
    }
    .card-badges {
      display: flex;
      gap: 0.5rem;
      align-items: center;
    }
    .badge {
      font-size: 0.75rem;
      font-weight: 700;
      padding: 0.2rem 0.6rem;
      border-radius: 6px;
    }
    .badge-level { background: #e0e7ff; color: #4338ca; }
    .badge-type { background: #f1f5f9; color: #475569; }
    .badge-count { background: #fef2f2; color: #ef4444; border: 1px solid #fecaca; }

    .q-text {
      font-size: 1.15rem;
      font-weight: 700;
      color: #0f172a;
      line-height: 1.6;
      margin-bottom: 0.35rem;
    }
    .q-trans {
      font-size: 0.92rem;
      color: #64748b;
      margin-bottom: 1rem;
    }

    .options-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 1rem;
      font-size: 0.93rem;
    }
    .options-table td {
      padding: 0.5rem 0.75rem;
      border: 1px solid #edf2f7;
    }
    .opt-correct {
      background: #f0fdf4;
      font-weight: 700;
      color: #15803d;
    }
    .tag-correct {
      background: #16a34a;
      color: #fff;
      font-size: 0.72rem;
      padding: 0.1rem 0.4rem;
      border-radius: 4px;
      margin-left: 0.4rem;
    }

    .cs-box {
      background: #f8fafc;
      border-left: 4px solid #4f46e5;
      padding: 0.75rem 1rem;
      border-radius: 0 8px 8px 0;
      margin-bottom: 0.85rem;
    }
    .cs-label { font-size: 0.75rem; font-weight: 700; color: #4f46e5; margin-bottom: 0.2rem; }
    .cs-ja { font-size: 0.98rem; font-weight: 700; color: #1e293b; }
    .cs-ko { font-size: 0.88rem; color: #64748b; }

    .expl-box {
      background: #fffbeb;
      border: 1px solid #fef3c7;
      border-radius: 8px;
      padding: 0.75rem 1rem;
      font-size: 0.92rem;
      color: #92400e;
    }
    .expl-label { font-weight: 700; margin-bottom: 0.2rem; }

    @media print {
      body { background: #ffffff; padding: 0; }
      .container { max-width: 100%; box-shadow: none; padding: 0; }
      .actions-bar { display: none !important; }
      .mistake-card { border: 1px solid #cbd5e1; break-inside: avoid; }
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="header-bar">
      <div class="title-area">
        <h1>📓 JLPT 실시간 스마트 오답노트 & 학습 보고서</h1>
        <div class="meta-date">생성 일시: ${new Date().toLocaleString('ko-KR')}</div>
        <div class="summary-pills">
          <span class="pill pill-blue">총 오답 문항: ${allMistakes.length}개</span>
          <span class="pill pill-wrong">⚠️ 복습 대기: ${activeCount}문항</span>
          <span class="pill pill-green">✨ 정복 완료: ${masteredCount}문항</span>
        </div>
      </div>
      <div class="actions-bar">
        <button class="btn-action" onclick="window.print()">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect width="12" height="8" x="6" y="14"/></svg>
          <span>PDF 인쇄 / 저장</span>
        </button>
      </div>
    </div>

    <h2 style="font-size:1.15rem; font-weight:700; color:#0f172a; margin-bottom:1rem;">⚠️ 오답 상세 분석 및 복습 노트 (${allMistakes.length}문항)</h2>
    
    ${allMistakes.map((m, idx) => {
      const correctOpt = (m.options || []).find(o => o.isCorrect);
      return `
      <div class="mistake-card">
        <div class="card-top">
          <div class="card-badges">
            <span class="badge badge-level">${m.level}</span>
            <span class="badge badge-type">${m.typeName}</span>
            <span class="badge badge-count">${m.count || 1}회 오답</span>
            ${m.isMastered ? '<span class="badge" style="background:#dcfce7; color:#15803d;">✨ 마스터</span>' : ''}
          </div>
          <span style="font-size:0.85rem; color:#64748b; font-weight:700;">#${idx + 1}</span>
        </div>

        <div class="q-text">${m.qRuby || m.qPlain}</div>
        ${m.qTrans ? `<div class="q-trans">${m.qTrans}</div>` : ''}

        <table class="options-table">
          ${(m.options || []).map(o => {
            const isCorr = o.isCorrect;
            return `
            <tr class="${isCorr ? 'opt-correct' : ''}">
              <td style="width:30px; text-align:center; font-weight:700;">${o.marker}</td>
              <td>${o.copy} ${o.trans ? `<span style="color:#64748b; font-size:0.88rem;">(${o.trans})</span>` : ''}</td>
              <td style="width:70px; text-align:right;">
                ${isCorr ? '<span class="tag-correct">정답</span>' : ''}
              </td>
            </tr>
            `;
          }).join('')}
        </table>

        ${m.ansJa ? `
        <div class="cs-box">
          <div class="cs-label">정답 완성 문장</div>
          <div class="cs-ja">${m.ansJa}</div>
          ${m.ansKo ? `<div class="cs-ko">${m.ansKo}</div>` : ''}
        </div>
        ` : ''}

        ${m.expl && m.expl.main ? `
        <div class="expl-box">
          <div class="expl-label">💡 핵심 해설</div>
          <div>${m.expl.main}</div>
          ${m.expl.choices && m.expl.choices.length > 0 ? `
            <div style="margin-top:0.4rem; font-size:0.88rem; line-height:1.5;">
              ${m.expl.choices.map(c => `<div><b>${c.marker}</b>: ${c.note}</div>`).join('')}
            </div>
          ` : ''}
        </div>
        ` : ''}
      </div>
      `;
    }).join('')}
  </div>
  <script>
    window.addEventListener('load', () => {
      setTimeout(() => window.print(), 350);
    });
  <\/script>
</body>
</html>`;

    const blob = new Blob([reportHtml], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank');
  }

  // --- Start Quiz with Mistakes Only ---
  function startMistakesQuiz() {
    const allMistakes = Object.values(mistakes).filter(m => !m.isMastered);
    if (allMistakes.length === 0) {
      showToast('복습할 미완료 오답이 없습니다. 훌륭합니다!');
      return;
    }

    currentQuestions = allMistakes.map(m => hydrateMistake(m));
    state.currentIndex = 0;
    state.mode = 'mistake-drill';
    state.isShuffled = true;
    shuffleArray(currentQuestions);

    switchTab('quiz');
    showToast(`총 ${currentQuestions.length}개의 오답 문제로 집중 테스트를 시작합니다.`);
    renderCurrentQuestion();
  }

  // --- Analytics & Stats Rendering ---
  function renderStats() {
    renderDailySummary();
    renderDailyBarChart(dailyChartRange);
    renderDailyLogList();

    const totalSolvedEl = document.getElementById('stat-total-solved');
    const accuracyRateEl = document.getElementById('stat-accuracy-rate');
    const currentMistakesEl = document.getElementById('stat-current-mistakes');
    const conqueredEl = document.getElementById('stat-conquered-count');
    const levelProgressList = document.getElementById('level-progress-list');
    const typeWeaknessList = document.getElementById('type-weakness-list');

    let totalSolved = 0;
    let totalCorrect = 0;
    for (const h of Object.values(history)) {
      totalSolved += h.solved || 0;
      totalCorrect += h.correct || 0;
    }

    const accuracy = totalSolved > 0 ? Math.round((totalCorrect / totalSolved) * 100) : 0;
    const activeMistakes = Object.values(mistakes).filter(m => !m.isMastered).length;
    const masteredMistakes = Object.values(mistakes).filter(m => m.isMastered).length;

    if (totalSolvedEl) totalSolvedEl.textContent = totalSolved.toLocaleString();
    if (accuracyRateEl) accuracyRateEl.textContent = `${accuracy}%`;
    if (currentMistakesEl) currentMistakesEl.textContent = activeMistakes.toLocaleString();
    if (conqueredEl) conqueredEl.textContent = masteredMistakes.toLocaleString();

    // Level breakdown
    const levelStats = { N1: { s: 0, c: 0 }, N2: { s: 0, c: 0 }, N3: { s: 0, c: 0 }, N4: { s: 0, c: 0 }, N5: { s: 0, c: 0 } };
    const typeStats = {};

    for (const [id, h] of Object.entries(history)) {
      const lvl = id.split('-')[0];
      if (levelStats[lvl]) {
        levelStats[lvl].s += h.solved;
        levelStats[lvl].c += h.correct;
      }
    }

    // Calculate mistakes per type for weakness analysis
    for (const m of Object.values(mistakes)) {
      if (!typeStats[m.typeName]) {
        typeStats[m.typeName] = { wrongCount: 0 };
      }
      typeStats[m.typeName].wrongCount += m.count;
    }

    // Render level progress
    let levelHtml = '';
    ['N1', 'N2', 'N3', 'N4', 'N5'].forEach(lvl => {
      const s = levelStats[lvl].s;
      const c = levelStats[lvl].c;
      const rate = s > 0 ? Math.round((c / s) * 100) : 0;
      const totalInLevel = (window.JLPT_DATA && window.JLPT_DATA[lvl]) ? window.JLPT_DATA[lvl].length : 0;

      levelHtml += `
        <div class="progress-item">
          <div class="pi-header">
            <span>${lvl} 종합 실전 (${s} / ${totalInLevel}문제 완료)</span>
            <span style="color:var(--primary); font-weight:700;">정답률 ${rate}%</span>
          </div>
          <div class="pi-bar-bg">
            <div class="pi-bar-fill" style="width: ${rate}%; background: var(--primary-gradient);"></div>
          </div>
        </div>
      `;
    });
    if (levelProgressList) levelProgressList.innerHTML = levelHtml;

    // Render type weakness ranking
    const typeEntries = Object.entries(typeStats).sort((a, b) => b[1].wrongCount - a[1].wrongCount);
    if (typeWeaknessList) {
      if (typeEntries.length === 0) {
        typeWeaknessList.innerHTML = '<div style="color:var(--text-muted); font-size:0.9rem;">아직 오답 데이터가 충분하지 않습니다. 문제를 풀면 취약 유형 순위가 표시됩니다.</div>';
      } else {
        let typeHtml = '';
        const maxWrong = Math.max(...typeEntries.map(e => e[1].wrongCount), 1);
        typeEntries.forEach(([tName, data]) => {
          const percent = Math.round((data.wrongCount / maxWrong) * 100);
          typeHtml += `
            <div class="progress-item">
              <div class="pi-header">
                <span>${tName}</span>
                <span style="color:var(--danger); font-weight:700;">오답 ${data.wrongCount}회</span>
              </div>
              <div class="pi-bar-bg">
                <div class="pi-bar-fill" style="width: ${percent}%; background: var(--danger);"></div>
              </div>
            </div>
          `;
        });
        typeWeaknessList.innerHTML = typeHtml;
      }
    }
  }

  function renderDailySummary() {
    const todayStr = getLocalDateString();
    const todayData = dailyStats[todayStr] || {
      solved: 0,
      correct: 0,
      quizSolved: 0,
      grammarSolved: 0,
      readingSolved: 0,
      ankiSolved: 0
    };

    const solved = todayData.solved || 0;
    const correct = todayData.correct || 0;
    const rate = solved > 0 ? Math.round((correct / solved) * 100) : 0;
    const streak = calculateStreak();

    const d = new Date();
    const dayNames = ['일', '월', '화', '수', '목', '금', '토'];
    const dateFormatted = `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()} (${dayNames[d.getDay()]})`;

    const elDate = document.getElementById('daily-stat-today-date');
    if (elDate) elDate.textContent = dateFormatted;

    const elStreak = document.getElementById('daily-stat-streak');
    if (elStreak) {
      elStreak.textContent = streak > 0 ? `연속 ${streak}일 달성!` : '오늘 첫 학습 시작!';
    }

    const elSolved = document.getElementById('daily-today-solved');
    if (elSolved) elSolved.textContent = solved.toLocaleString();

    const elRate = document.getElementById('daily-today-rate');
    if (elRate) elRate.textContent = `${rate}%`;

    const elQuiz = document.getElementById('daily-today-quiz');
    if (elQuiz) elQuiz.textContent = (todayData.quizSolved || 0).toLocaleString();

    const elGrammar = document.getElementById('daily-today-grammar');
    if (elGrammar) elGrammar.textContent = (todayData.grammarSolved || 0).toLocaleString();

    const elReading = document.getElementById('daily-today-reading');
    if (elReading) elReading.textContent = (todayData.readingSolved || 0).toLocaleString();

    const elAnki = document.getElementById('daily-today-anki');
    if (elAnki) elAnki.textContent = (todayData.ankiSolved || 0).toLocaleString();

    // Goal Progress (30 questions goal)
    const GOAL_QUESTIONS = 30;
    const goalPct = Math.min(100, Math.round((solved / GOAL_QUESTIONS) * 100));
    const elGoalPct = document.getElementById('daily-today-goal-pct');
    if (elGoalPct) {
      elGoalPct.textContent = `${solved} / ${GOAL_QUESTIONS}문제 (${goalPct}% 달성)`;
    }
    const elGoalFill = document.getElementById('daily-today-goal-fill');
    if (elGoalFill) {
      elGoalFill.style.width = `${goalPct}%`;
      if (goalPct >= 100) {
        elGoalFill.style.background = 'linear-gradient(90deg, #10b981, #059669)';
      } else {
        elGoalFill.style.background = 'linear-gradient(90deg, var(--primary), #8b5cf6)';
      }
    }
  }

  function renderDailyBarChart(days = 7) {
    const chartContainer = document.getElementById('daily-bar-chart');
    if (!chartContainer) return;

    // Generate date array from (days-1) ago to today
    const dates = [];
    const todayTs = Date.now();
    for (let i = days - 1; i >= 0; i--) {
      const ts = todayTs - (i * 86400000);
      dates.push(getLocalDateString(ts));
    }

    const todayStr = getLocalDateString();
    const dayNames = ['일', '월', '화', '수', '목', '금', '토'];

    // Find max solved in this range
    let maxSolved = 10;
    dates.forEach(dt => {
      const data = dailyStats[dt];
      if (data && data.solved > maxSolved) {
        maxSolved = data.solved;
      }
    });

    let chartHtml = '';
    dates.forEach(dt => {
      const data = dailyStats[dt] || { solved: 0, correct: 0, quizSolved: 0, grammarSolved: 0, readingSolved: 0, ankiSolved: 0 };
      const solved = data.solved || 0;
      const isToday = dt === todayStr;
      const dtParts = dt.split('-');
      const monthDay = `${parseInt(dtParts[1], 10)}.${parseInt(dtParts[2], 10)}`;
      const dateObj = new Date(parseInt(dtParts[0], 10), parseInt(dtParts[1], 10) - 1, parseInt(dtParts[2], 10));
      const weekday = dayNames[dateObj.getDay()];

      // Height % calculation (min 8%, max 100%)
      const heightPercent = solved > 0 ? Math.max(8, Math.round((solved / maxSolved) * 100)) : 0;
      const rate = solved > 0 ? Math.round((data.correct / solved) * 100) : 0;

      const tooltipText = `[${dt} (${weekday})]\n총 ${solved}문제 풀이 (정답률 ${rate}%)\n• 실전: ${data.quizSolved || 0}문제\n• 문법: ${data.grammarSolved || 0}문제\n• 독해: ${data.readingSolved || 0}문제\n• 안키: ${data.ankiSolved || 0}문제`;

      chartHtml += `
        <div class="daily-bar-col ${isToday ? 'is-today' : ''} ${solved === 0 ? 'empty' : ''}" title="${tooltipText}">
          <span class="daily-bar-val">${solved > 0 ? solved : ''}</span>
          <div class="daily-bar-track">
            <div class="daily-bar-fill" style="height: ${heightPercent}%;"></div>
          </div>
          <div class="daily-bar-axis-label">
            <span class="daily-bar-date">${isToday ? '오늘' : monthDay}</span>
            <span class="daily-bar-weekday">${weekday}</span>
          </div>
        </div>
      `;
    });

    chartContainer.innerHTML = chartHtml;
  }

  function renderDailyLogList() {
    const listContainer = document.getElementById('daily-log-list');
    const totalDaysEl = document.getElementById('daily-log-total-days');
    if (!listContainer) return;

    // Filter dates with actual solved count > 0, sorted reverse chronological
    const activeDates = Object.keys(dailyStats)
      .filter(dt => (dailyStats[dt].solved || 0) > 0)
      .sort()
      .reverse();

    if (totalDaysEl) {
      totalDaysEl.textContent = `총 ${activeDates.length}일 기록`;
    }

    if (activeDates.length === 0) {
      listContainer.innerHTML = `
        <div class="empty-daily-state">
          <span>🌱 아직 일일 풀이 기록이 없습니다. 문제를 풀면 오늘부터 날짜별 학습량이 자동 누적됩니다!</span>
        </div>
      `;
      return;
    }

    const dayNames = ['일', '월', '화', '수', '목', '금', '토'];
    const todayStr = getLocalDateString();

    let logsHtml = '';
    activeDates.slice(0, 30).forEach(dt => {
      const data = dailyStats[dt];
      const solved = data.solved || 0;
      const correct = data.correct || 0;
      const rate = solved > 0 ? Math.round((correct / solved) * 100) : 0;
      const dtParts = dt.split('-');
      const dateObj = new Date(parseInt(dtParts[0], 10), parseInt(dtParts[1], 10) - 1, parseInt(dtParts[2], 10));
      const weekday = dayNames[dateObj.getDay()];
      const isToday = dt === todayStr;

      // Achievement badge
      let badgeHtml = '';
      if (solved >= 50) {
        badgeHtml = '<span class="daily-log-badge" style="background:rgba(239,68,68,0.12); color:#ef4444;">🔥 열공 마스터</span>';
      } else if (solved >= 30) {
        badgeHtml = '<span class="daily-log-badge" style="background:rgba(16,185,129,0.12); color:#10b981;">🎯 목표 달성</span>';
      } else if (solved >= 10) {
        badgeHtml = '<span class="daily-log-badge">✨ 꾸준한 실천</span>';
      } else {
        badgeHtml = '<span class="daily-log-badge" style="background:rgba(148,163,184,0.15); color:var(--text-muted);">🌱 학습 시작</span>';
      }

      // Breakdown tags
      let tagsHtml = '';
      if (data.quizSolved > 0) tagsHtml += `<span class="badge-tag tag-quiz">실전 ${data.quizSolved}</span>`;
      if (data.grammarSolved > 0) tagsHtml += `<span class="badge-tag tag-grammar">문법 ${data.grammarSolved}</span>`;
      if (data.readingSolved > 0) tagsHtml += `<span class="badge-tag tag-reading">독해 ${data.readingSolved}</span>`;
      if (data.ankiSolved > 0) tagsHtml += `<span class="badge-tag tag-anki">안키 ${data.ankiSolved}</span>`;

      logsHtml += `
        <div class="daily-log-card">
          <div class="daily-log-left">
            <div class="daily-log-date-badge">
              <span class="daily-log-date-num">${dtParts[1]}.${dtParts[2]}</span>
              <span class="daily-log-date-day">${isToday ? '오늘' : weekday}</span>
            </div>
            <div class="daily-log-summary">
              <div class="daily-log-solved-text">
                총 ${solved.toLocaleString()}문제 풀이 (${correct}정답)
              </div>
              <div class="daily-log-tags">
                ${tagsHtml}
              </div>
            </div>
          </div>
          <div class="daily-log-right">
            <span class="daily-log-rate-pill">정답률 ${rate}%</span>
            ${badgeHtml}
          </div>
        </div>
      `;
    });

    listContainer.innerHTML = logsHtml;
  }

  // ==========================================================================
  // Anki Spaced Repetition (SRS) Engine
  // ==========================================================================

  function getAllReadingPassagesForApp() {
    const defaults = Array.isArray(window.JLPT_READING_DATA) ? window.JLPT_READING_DATA : [];
    let customs = [];
    try {
      const saved = localStorage.getItem('jlpt_custom_readings_v1');
      if (saved) customs = JSON.parse(saved);
    } catch (e) {}
    const seen = new Set(defaults.map(p => p && p.id).filter(Boolean));
    const extra = (Array.isArray(customs) ? customs : []).filter(p => p && (!p.id || !seen.has(p.id)));
    return [...defaults, ...extra];
  }

  function isReadingItem(item) {
    if (!item) return false;
    return Boolean(
      item.isReadingQuestion ||
      (item.typeCode && String(item.typeCode).startsWith('reading_')) ||
      (item.typeName && String(item.typeName).startsWith('독해')) ||
      item.passagePlain ||
      item.passageId
    );
  }

  function extractBlankNumberFromPrompt(promptText) {
    if (!promptText) return null;
    const s = String(promptText).trim();
    const m = s.match(/\[\s*(\d{1,3})\s*\]|（\s*(\d{1,3})\s*）/);
    if (m) return m[1] || m[2];
    const bare = s.match(/^(\d{2})$/);
    return bare ? bare[1] : null;
  }

  function formatReadingPassageHtml(rawText, showFurigana = true, activeBlankNum = null) {
    if (!rawText) return '';
    let html = String(rawText);
    if (!html.includes('<ruby>') && !html.includes('<rt>')) {
      html = escapeHtml(html)
        .replace(/&lt;u&gt;(.*?)&lt;\/u&gt;/g, '<u>$1</u>')
        .replace(/&lt;b&gt;(.*?)&lt;\/b&gt;/g, '<b>$1</b>');
      if (showFurigana) {
        html = html
          .replace(/([\u4E00-\u9FAF\u3400-\u4DBF々ヶ]+)[(（]([\u3040-\u309F\u30A0-\u30FFー]+)[)）]/g, '<ruby>$1<rt>$2</rt></ruby>')
          .replace(/([\u4E00-\u9FAF\u3400-\u4DBF々ヶ]+)\[([\u3040-\u309F\u30A0-\u30FFー]+)\]/g, '<ruby>$1<rt>$2</rt></ruby>');
      } else {
        html = html
          .replace(/([\u4E00-\u9FAF\u3400-\u4DBF々ヶ]+)[(（][\u3040-\u309F\u30A0-\u30FFー]+[)）]/g, '$1')
          .replace(/([\u4E00-\u9FAF\u3400-\u4DBF々ヶ]+)\[[\u3040-\u309F\u30A0-\u30FFー]+\]/g, '$1');
      }
    }
    html = html.replace(/\[\s*(\d{1,3})\s*\]|（\s*(\d{1,3})\s*）/g, (match, d1, d2) => {
      const num = d1 || d2;
      const isActive = activeBlankNum && String(activeBlankNum) === String(num);
      return `<span class="reading-blank-slot${isActive ? ' active-blank' : ''}" data-blank-num="${num}">[ ${num} ]</span>`;
    });
    return html;
  }

  function normalizeReadingExplObj(expl) {
    if (!expl) return { main: '', choices: [] };
    if (typeof expl === 'string') return { main: expl, choices: [] };
    const main = expl.main || [expl.summary, expl.whyCorrect, expl.whyWrong].filter(Boolean).join('\n\n') || '';
    const choices = Array.isArray(expl.choices) ? expl.choices : [];
    return { main, choices };
  }

  function findReadingQuestionById(id) {
    if (!id) return null;
    const allPassages = getAllReadingPassagesForApp();
    for (const p of allPassages) {
      if (!p || !Array.isArray(p.questions)) continue;
      let matchedQ = p.questions.find(q => q && q.qId === id);
      if (!matchedQ && p.id === id && p.questions.length > 0) {
        matchedQ = p.questions[0];
      }
      if (matchedQ) {
        const cleanTypeName = (p.typeName || '독해').replace(/\s*\(問題\d+\)\s*/, '').trim();
        const fullTypeName = cleanTypeName.startsWith('독해') ? cleanTypeName : `독해 - ${cleanTypeName}`;
        const mappedOpts = (matchedQ.options || []).map((o, idx) => ({
          marker: o.marker || ['①', '②', '③', '④'][idx] || `(${idx + 1})`,
          copy: o.text || o.copy || '',
          copyNoRuby: o.copyNoRuby || o.text || o.copy || '',
          trans: o.trans || '',
          isCorrect: !!o.isCorrect
        }));
        const corrOpt = mappedOpts.find(o => o.isCorrect);
        const normExpl = normalizeReadingExplObj(matchedQ.expl);
        return {
          id: matchedQ.qId || id,
          level: p.level || 'N1',
          typeCode: `reading_${p.typeCode || 'short'}`,
          typeName: fullTypeName,
          isReadingQuestion: true,
          passageId: p.id,
          passageTitle: p.title || '',
          passageSource: p.source || '',
          passagePlain: p.passagePlain || '',
          passageRuby: p.passageRuby || p.passagePlain || '',
          passageTrans: p.passageTrans || '',
          evidenceText: matchedQ.evidenceText || '',
          instruction: p.typeCode === 'grammar_text'
            ? '다음 글을 읽고 빈칸에 들어갈 가장 알맞은 표현을 고르세요.'
            : '다음 지문을 읽고 물음에 답하세요.',
          qPlain: matchedQ.instruction || '',
          qRuby: matchedQ.instructionRuby || matchedQ.instruction || '',
          qTrans: matchedQ.instructionTrans || '',
          options: mappedOpts,
          ansJa: matchedQ.ansJa || (corrOpt ? `${corrOpt.marker} ${corrOpt.copy}`.trim() : ''),
          ansKo: matchedQ.ansKo || (corrOpt ? (corrOpt.trans || '') : ''),
          expl: normExpl
        };
      }
    }
    return null;
  }

  function renderPassagePanelInView(prefix, q) {
    const panel = document.getElementById(`${prefix}-passage-panel`);
    if (!panel) return;
    if (!isReadingItem(q) || !q.passagePlain) {
      panel.classList.add('hidden');
      return;
    }
    panel.classList.remove('hidden');

    const titleEl = document.getElementById(`${prefix}-passage-title`);
    if (titleEl) titleEl.textContent = q.passageTitle || q.typeName || '독해 지문';

    const sourceEl = document.getElementById(`${prefix}-passage-source`);
    if (sourceEl) {
      sourceEl.textContent = q.passageSource ? `· ${q.passageSource}` : '';
      sourceEl.classList.toggle('hidden', !q.passageSource);
    }

    const blankNum = extractBlankNumberFromPrompt(q.qPlain);
    const bodyEl = document.getElementById(`${prefix}-passage-body`);
    if (bodyEl) {
      bodyEl.classList.toggle('hide-ruby', !state.furigana);
      const rawBody = state.furigana ? (q.passageRuby || q.passagePlain) : q.passagePlain;
      bodyEl.innerHTML = formatReadingPassageHtml(rawBody, state.furigana, blankNum);
      if (blankNum) {
        setTimeout(() => {
          const activeSlot = bodyEl.querySelector('.reading-blank-slot.active-blank');
          if (activeSlot && bodyEl.scrollHeight > bodyEl.clientHeight) {
            const topPos = Math.max(0, activeSlot.offsetTop - Math.round(bodyEl.clientHeight * 0.4));
            bodyEl.scrollTo({ top: topPos, behavior: 'smooth' });
          } else {
            bodyEl.scrollTop = 0;
          }
        }, 30);
      } else {
        bodyEl.scrollTop = 0;
      }
    }

    const transEl = document.getElementById(`${prefix}-passage-trans`);
    const btnTrans = document.getElementById(`btn-${prefix}-passage-trans`);
    if (transEl) {
      transEl.textContent = q.passageTrans || '등록된 한국어 지문 번역이 없습니다.';
      const showByDefault = Boolean(state.showTrans && q.passageTrans);
      transEl.classList.toggle('hidden', !showByDefault);
      if (btnTrans) {
        btnTrans.classList.toggle('hidden', !q.passageTrans);
        btnTrans.textContent = showByDefault ? '🇰🇷 지문 번역 접기' : '🇰🇷 지문 번역 보기';
        btnTrans.onclick = () => {
          const isNowHidden = transEl.classList.toggle('hidden');
          btnTrans.textContent = isNowHidden ? '🇰🇷 지문 번역 보기' : '🇰🇷 지문 번역 접기';
        };
      }
    }

    const btnOpenReading = document.getElementById(`btn-${prefix}-open-reading`);
    if (btnOpenReading) {
      btnOpenReading.classList.toggle('hidden', !q.passageId);
      btnOpenReading.onclick = () => {
        if (window.readingApp && typeof window.readingApp.openPassageById === 'function') {
          window.readingApp.openPassageById(q.passageId, q.id);
        }
      };
    }
  }

  // Helper: Find static question across all loaded datasets (vocab, reading, grammar)
  function findStaticQuestionById(id) {
    if (!id) return null;
    const lvl = id.split('-')[0];
    if (window.JLPT_DATA && window.JLPT_DATA[lvl]) {
      const found = window.JLPT_DATA[lvl].find(q => q.id === id);
      if (found) return found;
    }
    for (const l of ['N1', 'N2', 'N3', 'N4', 'N5']) {
      if (window.JLPT_DATA && window.JLPT_DATA[l]) {
        const found = window.JLPT_DATA[l].find(q => q.id === id);
        if (found) return found;
      }
    }
    const readingFound = findReadingQuestionById(id);
    if (readingFound) return readingFound;

    if (window.JLPT_GRAMMAR_DATA && Array.isArray(window.JLPT_GRAMMAR_DATA)) {
      const found = window.JLPT_GRAMMAR_DATA.find(q => q.id === id);
      if (found) return found;
    }
    return null;
  }

  // Hydrate mistake object with static question text, ruby, reading passage, options & explanation
  function hydrateMistake(m) {
    if (!m) return null;
    const rBase = findReadingQuestionById(m.id);
    if (rBase) {
      return {
        ...m,
        ...rBase,
        options: (rBase.options || []).map(o => ({ ...o })),
        count: m.count || 1,
        firstWrongDate: m.firstWrongDate,
        lastWrongDate: m.lastWrongDate,
        lastModified: m.lastModified,
        isMastered: !!m.isMastered,
        masteredDate: m.masteredDate,
        isBookmarked: !!m.isBookmarked,
        wrongChoice: (m.wrongChoice && rBase.options ? (rBase.options.find(o => o.copy === m.wrongChoice || o.copy.endsWith(m.wrongChoice))?.copy || m.wrongChoice) : (m.wrongChoice || ''))
      };
    }
    if (m.passagePlain) {
      return {
        ...m,
        isReadingQuestion: true,
        typeCode: (m.typeCode && m.typeCode !== 'external') ? m.typeCode : 'reading_short',
        typeName: (m.typeName && m.typeName !== 'Nihonez 오답') ? m.typeName : '독해 - Nihonez 기출'
      };
    }
    if (m.qPlain && m.options && m.options.length > 0) return m;
    const base = findStaticQuestionById(m.id);
    if (base) {
      return {
        ...base,
        ...m,
        options: (base.options || []).map(o => ({ ...o })),
        qPlain: base.qPlain || '',
        qRuby: base.qRuby || base.qPlain || '',
        qTrans: base.qTrans || '',
        ansJa: base.ansJa || '',
        ansKo: base.ansKo || '',
        expl: base.expl || { main: '' }
      };
    }
    return m;
  }

  // Upgrade cached external/truncated reading mistakes in-place while preserving SRS & counts
  function upgradeReadingMistakesInPlace() {
    let upgraded = false;
    for (const id of Object.keys(mistakes || {})) {
      const m = mistakes[id];
      if (!m) continue;
      const rBase = findReadingQuestionById(id);
      if (!rBase) continue;
      const needsUpgrade =
        m.typeCode === 'external' ||
        !m.passageId ||
        (m.qPlain && m.qPlain.startsWith('【지문 요약】')) ||
        /^\d+$/.test(String(m.qPlain || '').trim());
      if (needsUpgrade) {
        mistakes[id] = {
          ...m,
          level: rBase.level,
          typeCode: rBase.typeCode,
          typeName: rBase.typeName,
          isReadingQuestion: true,
          passageId: rBase.passageId,
          passageTitle: rBase.passageTitle,
          instruction: rBase.instruction,
          qPlain: rBase.qPlain,
          qRuby: rBase.qRuby,
          qTrans: rBase.qTrans,
          options: rBase.options.map(o => ({ ...o })), wrongChoice: (m.wrongChoice && rBase.options ? (rBase.options.find(o => o.copy === m.wrongChoice || o.copy.endsWith(m.wrongChoice))?.copy || m.wrongChoice) : (m.wrongChoice || '')),
          ansJa: rBase.ansJa,
          ansKo: rBase.ansKo,
          evidenceText: rBase.evidenceText,
          expl: rBase.expl
        };
        upgraded = true;
      }
    }
    if (upgraded) {
      try {
        localStorage.setItem(STORAGE_KEYS.MISTAKES, JSON.stringify(mistakes));
      } catch (e) {}
    }
    return upgraded;
  }

  // Helper: Find Question by ID across datasets & mistakes
  function getQuestionById(id) {
    if (!id) return null;
    if (mistakes[id]) return hydrateMistake(mistakes[id]);
    const staticQ = findStaticQuestionById(id);
    if (staticQ) return staticQ;
    return null;
  }

  // Helper: Format Due Date for cards
  function getCardDueDateText(card) {
    if (!card || !card.dueDate) return '오늘 복습';
    const now = Date.now();
    const diffDays = Math.ceil((card.dueDate - now) / (1000 * 60 * 60 * 24));
    if (diffDays <= 0) return '🚨 오늘 복습 대기';
    if (diffDays === 1) return '내일 복습';
    return `${diffDays}일 후 복습`;
  }

  // SM-2 Spaced Repetition Algorithm
  function calculateNextSrs(card, grade) {
    let repetitions = card.repetitions || 0;
    let interval = card.interval || 1;
    let easeFactor = card.easeFactor || 2.5;
    let lapses = card.lapses || 0;
    let state = card.state || 'learning';

    if (grade === 'again') {
      repetitions = 0;
      interval = 1;
      easeFactor = Math.max(1.3, easeFactor - 0.2);
      lapses++;
      state = 'learning';
    } else if (grade === 'hard') {
      if (repetitions === 0) interval = 1;
      else if (repetitions === 1) interval = 2;
      else interval = Math.max(interval + 1, Math.round(interval * 1.2));
      easeFactor = Math.max(1.3, easeFactor - 0.15);
      state = interval >= 21 ? 'mastered' : (interval >= 4 ? 'review' : 'learning');
    } else if (grade === 'good') {
      if (repetitions === 0) interval = 1;
      else if (repetitions === 1) interval = 3;
      else interval = Math.max(interval + 1, Math.round(interval * easeFactor));
      repetitions++;
      easeFactor = Math.min(2.8, easeFactor);
      state = interval >= 21 ? 'mastered' : (interval >= 4 ? 'review' : 'learning');
    } else if (grade === 'easy') {
      if (repetitions === 0) interval = 4;
      else if (repetitions === 1) interval = 7;
      else interval = Math.max(interval + 3, Math.round(interval * easeFactor * 1.35));
      repetitions++;
      easeFactor = Math.min(2.8, easeFactor + 0.15);
      state = interval >= 14 ? 'mastered' : 'review';
    }

    const now = Date.now();
    const targetDate = new Date(now + interval * 24 * 60 * 60 * 1000);
    targetDate.setHours(4, 0, 0, 0); // 4 AM reset
    const dueDate = targetDate.getTime();

    return {
      ...card,
      repetitions,
      interval,
      easeFactor: Number(easeFactor.toFixed(2)),
      lapses,
      state,
      lastReviewed: now,
      dueDate
    };
  }

  // Native Speech Synthesis Helper
  function speakJapanese(text) {
    if (!window.speechSynthesis) return;
    try {
      window.speechSynthesis.cancel();
      const clean = text.replace(/<[^>]*>/g, '').replace(/[（()）]/g, '');
      const u = new SpeechSynthesisUtterance(clean);
      u.lang = 'ja-JP';
      u.rate = 0.95;
      window.speechSynthesis.speak(u);
    } catch (e) {
      console.warn('TTS error:', e);
    }
  }

  function toggleBookmarkById(id) {
    if (!id) return;
    if (bookmarks.has(id)) {
      bookmarks.delete(id);
      showToast('북마크가 해제되었습니다.');
    } else {
      bookmarks.add(id);
      showToast('★ 북마크에 추가되었습니다.');
    }
    saveBookmarks();
    if (state.currentTab === 'mistakes' && state.mistakesSubview === 'quiz') {
      renderAnkiCard(ankiState.currentQueue[ankiState.queueIndex]);
    }
  }

  // Mistakes Hero Stats Cards (Always kept in sync across all views and devices!)
  function updateMistakesHeroStats() {
    const allMistakes = Object.values(mistakes || {});
    const masteredCount = allMistakes.filter(m => m.isMastered).length;
    const activeCount = allMistakes.length - masteredCount;
    const recoveryRate = allMistakes.length > 0 ? Math.round((masteredCount / allMistakes.length) * 100) : 0;

    const nbTotal = document.getElementById('nb-total-mistakes');
    const nbMastered = document.getElementById('nb-mastered-count');
    const nbAccuracy = document.getElementById('nb-accuracy-rate');
    const nbTodayDue = document.getElementById('nb-today-due');

    if (nbTotal) nbTotal.textContent = activeCount.toLocaleString();
    if (nbMastered) nbMastered.textContent = masteredCount.toLocaleString();
    if (nbAccuracy) nbAccuracy.textContent = `${recoveryRate}%`;

    const nowDue = Date.now();
    const dueCards = Object.values(srs || {}).filter(c => (c.dueDate || 0) <= nowDue + 60000);
    if (nbTodayDue) {
      nbTodayDue.textContent = dueCards.length.toLocaleString();
    }
  }

  // Anki Badges & Counters
  function updateAnkiBadge() {
    const dueCountBadgeHeader = document.getElementById('header-anki-due-count');
    const dueCountBadgeMobile = document.getElementById('mobile-anki-due-count');

    const now = Date.now();
    const dueCards = Object.values(srs || {}).filter(c => (c.dueDate || 0) <= now + 60000);
    const dueCount = dueCards.length;

    if (dueCountBadgeHeader) {
      dueCountBadgeHeader.textContent = dueCount.toLocaleString();
      dueCountBadgeHeader.style.display = dueCount > 0 ? 'inline-flex' : 'none';
    }
    if (dueCountBadgeMobile) {
      dueCountBadgeMobile.textContent = dueCount.toLocaleString();
      dueCountBadgeMobile.style.display = dueCount > 0 ? 'inline-flex' : 'none';
    }

    updateMistakesHeroStats();
  }

  // Anki Queue Builder
  function buildAnkiQueue(forceEarly = false) {
    const now = Date.now();
    let cardIds = [];

    if (ankiState.source === 'due') {
      cardIds = Object.values(srs)
        .filter(c => {
          if (forceEarly) {
            return (c.dueDate || 0) <= now + 3 * 86400000;
          }
          return (c.dueDate || 0) <= now + 60000;
        })
        .map(c => c.id);
    } else if (ankiState.source === 'frequent') {
      const mistakeList = Object.values(mistakes).filter(m => !m.isMastered || (m.count && m.count > 1));
      mistakeList.sort((a, b) => (b.count || 1) - (a.count || 1));
      const frequentIds = [];
      mistakeList.forEach(m => {
        const repeats = Math.min(3, Math.max(1, m.count || 1));
        for (let r = 0; r < repeats; r++) {
          frequentIds.push(m.id);
        }
      });
      cardIds = interleaveQueue(frequentIds.map(id => ({ id }))).map(x => x.id);
    } else if (ankiState.source === 'mistakes') {
      cardIds = Object.keys(mistakes);
    } else if (ankiState.source === 'all_srs') {
      cardIds = Object.keys(srs);
    } else if (ankiState.source === 'history') {
      cardIds = Object.keys(history);
    } else if (ankiState.source === 'bookmarks') {
      cardIds = Array.from(bookmarks);
    }

    const matchesAnkiFilters = (id) => {
      const q = getQuestionById(id);
      if (!q) return false;
      const qLevel = q.level || id.split('-')[0] || 'N1';
      if (ankiState.level !== 'ALL' && qLevel !== ankiState.level) return false;
      if (ankiState.category === 'reading' && !isReadingItem(q)) return false;
      if (ankiState.category === 'non_reading' && isReadingItem(q)) return false;
      return true;
    };

    // Filter by level & category (reading vs vocab/grammar)
    cardIds = cardIds.filter(matchesAnkiFilters);

    // If still empty and in 'due' mode, automatically offer active mistakes matching filters
    if (cardIds.length === 0 && ankiState.source === 'due' && Object.keys(mistakes).length > 0 && !forceEarly) {
      cardIds = Object.keys(mistakes).filter(id => !mistakes[id].isMastered && matchesAnkiFilters(id));
      if (cardIds.length === 0) {
        cardIds = Object.keys(mistakes).filter(matchesAnkiFilters);
      }
    }

    return cardIds;
  }

  let ankiInitialized = false;

  function initAnkiTab(preserveQueue = false) {
    updateAnkiBadge();

    if (ankiInitialized) {
      const selectCategory = document.getElementById('select-anki-category');
      if (selectCategory) selectCategory.value = ankiState.category || 'ALL';
      const selectLevel = document.getElementById('select-anki-level');
      if (selectLevel) selectLevel.value = ankiState.level || 'ALL';
      const selectSource = document.getElementById('select-anki-source');
      if (selectSource) selectSource.value = ankiState.source || 'due';
      if (!preserveQueue) {
        ankiState.currentQueue = buildAnkiQueue();
        ankiState.queueIndex = 0;
      }
      return;
    }
    ankiInitialized = true;

    // Filter level
    const selectLevel = document.getElementById('select-anki-level');
    if (selectLevel) {
      selectLevel.value = ankiState.level;
      selectLevel.addEventListener('change', (e) => {
        ankiState.level = e.target.value;
        ankiState.currentQueue = buildAnkiQueue();
        ankiState.queueIndex = 0;
        renderAnkiSession();
      });
    }

    // Filter category (All / Reading / Vocab+Grammar)
    const selectCategory = document.getElementById('select-anki-category');
    if (selectCategory) {
      selectCategory.value = ankiState.category || 'ALL';
      selectCategory.addEventListener('change', (e) => {
        ankiState.category = e.target.value;
        ankiState.currentQueue = buildAnkiQueue();
        ankiState.queueIndex = 0;
        renderAnkiSession();
      });
    }

    // Filter source
    const selectSource = document.getElementById('select-anki-source');
    if (selectSource) {
      selectSource.value = ankiState.source;
      selectSource.addEventListener('change', (e) => {
        ankiState.source = e.target.value;
        ankiState.currentQueue = buildAnkiQueue();
        ankiState.queueIndex = 0;
        renderAnkiSession();
      });
    }

    // 4 Evaluation Buttons (Manual SRS fine-tuning)
    ['again', 'hard', 'good', 'easy'].forEach(grade => {
      const btn = document.getElementById(`btn-eval-${grade}`);
      if (btn) {
        btn.addEventListener('click', () => rateAnkiCard(grade, true));
      }
    });

    // Next / Prev Navigation Buttons
    const btnNext = document.getElementById('btn-anki-next');
    if (btnNext) {
      btnNext.addEventListener('click', nextAnkiQuestion);
    }

    const btnPrev = document.getElementById('btn-anki-prev');
    if (btnPrev) {
      btnPrev.addEventListener('click', prevAnkiQuestion);
    }

    // Audio & Bookmark buttons
    const btnAudio = document.getElementById('btn-anki-audio');
    if (btnAudio) {
      btnAudio.addEventListener('click', () => {
        const cardId = ankiState.currentQueue[ankiState.queueIndex];
        const q = getQuestionById(cardId);
        if (q) speakJapanese(q.ansJa || q.qPlain);
      });
    }

    const btnBookmark = document.getElementById('btn-anki-bookmark');
    if (btnBookmark) {
      btnBookmark.addEventListener('click', () => {
        const cardId = ankiState.currentQueue[ankiState.queueIndex];
        if (cardId) toggleBookmarkById(cardId);
      });
    }

    // Early Review Button
    const btnEarly = document.getElementById('btn-anki-early-review');
    if (btnEarly) {
      btnEarly.addEventListener('click', () => {
        ankiState.currentQueue = buildAnkiQueue(true);
        ankiState.queueIndex = 0;
        renderAnkiSession();
        showToast('⚡ 내일 이후 복습 카드를 미리 당겨왔습니다!');
      });
    }

    const btnCompletedEarly = document.getElementById('btn-completed-early');
    if (btnCompletedEarly) {
      btnCompletedEarly.addEventListener('click', () => {
        ankiState.currentQueue = buildAnkiQueue(true);
        ankiState.queueIndex = 0;
        renderAnkiSession();
        showToast('⚡ 내일 이후 복습 카드를 미리 당겨왔습니다!');
      });
    }

    const btnCompletedSwitchList = document.getElementById('btn-completed-switch-list');
    if (btnCompletedSwitchList) {
      btnCompletedSwitchList.addEventListener('click', () => {
        setMistakesSubview('list');
      });
    }

    // Schedule section toggle
    const btnToggleSchedule = document.getElementById('btn-toggle-anki-schedule');
    const scheduleSection = document.getElementById('anki-schedule-section');
    if (btnToggleSchedule && scheduleSection) {
      btnToggleSchedule.addEventListener('click', () => {
        scheduleSection.classList.toggle('hidden');
        if (!scheduleSection.classList.contains('hidden')) {
          renderAnkiSchedule();
          scheduleSection.scrollIntoView({ behavior: 'smooth' });
        }
      });
    }

    const btnCompletedSchedule = document.getElementById('btn-completed-view-schedule');
    if (btnCompletedSchedule && scheduleSection) {
      btnCompletedSchedule.addEventListener('click', () => {
        scheduleSection.classList.remove('hidden');
        renderAnkiSchedule();
        scheduleSection.scrollIntoView({ behavior: 'smooth' });
      });
    }

    // Schedule search
    const inputSearch = document.getElementById('input-anki-search');
    if (inputSearch) {
      inputSearch.addEventListener('input', () => renderAnkiSchedule());
    }

    // Add cards modal triggers
    setupAddAnkiModal();

    // Initial queue build
    if (!preserveQueue) {
      ankiState.currentQueue = buildAnkiQueue();
      ankiState.queueIndex = 0;
    }
  }

  function setupAddAnkiModal() {
    const btnAddDeck = document.getElementById('btn-anki-add-deck');
    const modalAddAnki = document.getElementById('modal-add-anki');
    const btnClose = document.getElementById('btn-close-add-anki');
    const btnCancel = document.getElementById('btn-cancel-add-anki');
    const btnConfirm = document.getElementById('btn-confirm-add-anki');
    let selectedCount = 10;

    if (btnAddDeck && modalAddAnki) {
      btnAddDeck.addEventListener('click', () => {
        modalAddAnki.classList.remove('hidden');
      });
    }

    if (btnClose && modalAddAnki) {
      btnClose.addEventListener('click', () => modalAddAnki.classList.add('hidden'));
    }
    if (btnCancel && modalAddAnki) {
      btnCancel.addEventListener('click', () => modalAddAnki.classList.add('hidden'));
    }

    // Count selector buttons
    document.querySelectorAll('#modal-add-anki-count-group .modal-count-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#modal-add-anki-count-group .modal-count-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        selectedCount = parseInt(btn.dataset.count, 10);
      });
    });

    if (btnConfirm && modalAddAnki) {
      btnConfirm.addEventListener('click', () => {
        const lvl = document.getElementById('modal-add-anki-level').value;
        const type = document.getElementById('modal-add-anki-type').value;
        const pool = document.getElementById('modal-add-anki-pool').value;

        const rawQuestions = (window.JLPT_DATA && window.JLPT_DATA[lvl]) || [];
        let candidates = [];

        if (pool === 'mistakes') {
          candidates = Object.keys(mistakes).map(id => getQuestionById(id)).filter(q => q && q.level === lvl);
        } else if (pool === 'bookmarks') {
          candidates = Array.from(bookmarks).map(id => getQuestionById(id)).filter(q => q && q.level === lvl);
        } else if (pool === 'new') {
          candidates = rawQuestions.filter(q => !history[q.id] && !srs[q.id]);
        } else {
          candidates = rawQuestions.slice();
        }

        if (type !== 'ALL') {
          candidates = candidates.filter(q => q.typeName === type);
        }

        if (candidates.length === 0) {
          showToast('선택한 조건에 해당하는 문제가 없습니다.');
          return;
        }

        // Shuffle candidates and pick selectedCount
        candidates.sort(() => Math.random() - 0.5);
        const picked = candidates.slice(0, selectedCount);

        let addedCount = 0;
        picked.forEach(q => {
          if (!srs[q.id]) {
            srs[q.id] = {
              id: q.id,
              level: q.level,
              repetitions: 0,
              interval: 1,
              easeFactor: 2.5,
              dueDate: Date.now(),
              lastReviewed: Date.now(),
              state: 'learning',
              lapses: 0
            };
            addedCount++;
          }
        });

        saveSrs();
        modalAddAnki.classList.add('hidden');
        showToast(`✅ ${picked.length}문제가 안키 복습 덱에 추가되었습니다!`);

        ankiState.level = lvl;
        ankiState.source = 'due';
        const selectLevel = document.getElementById('select-anki-level');
        if (selectLevel) selectLevel.value = lvl;
        const selectSource = document.getElementById('select-anki-source');
        if (selectSource) selectSource.value = 'due';

        ankiState.currentQueue = buildAnkiQueue();
        ankiState.queueIndex = 0;
        renderAnkiSession();
      });
    }
  }


  function renderAnkiSession() {
    const arena = document.getElementById('anki-arena');
    const cardWrapper = document.getElementById('anki-card-wrapper');
    const sessionHeader = document.getElementById('anki-session-header');
    const completedState = document.getElementById('anki-completed-state');

    if (!arena) return;

    if (!ankiState.currentQueue || ankiState.currentQueue.length === 0 || ankiState.queueIndex >= ankiState.currentQueue.length) {
      // Completed state
      if (cardWrapper) cardWrapper.classList.add('hidden');
      if (sessionHeader) sessionHeader.classList.add('hidden');
      if (completedState) {
        completedState.classList.remove('hidden');

        // Summary pills
        const summaryContainer = document.getElementById('anki-completed-summary');
        if (summaryContainer) {
          const totalSrs = Object.keys(srs).length;
          const masteredCount = Object.values(srs).filter(c => c.state === 'mastered').length;
          summaryContainer.innerHTML = `
            <div class="completed-stat-item">
              <span class="completed-stat-num color-indigo">${ankiState.sessionSolvedCount}</span>
              <span class="completed-stat-lbl">이번 세션 복습 완료</span>
            </div>
            <div class="completed-stat-item">
              <span class="completed-stat-num color-amber">${totalSrs}</span>
              <span class="completed-stat-lbl">현재 보존 덱 총 카드</span>
            </div>
            <div class="completed-stat-item">
              <span class="completed-stat-num color-emerald">${masteredCount}</span>
              <span class="completed-stat-lbl">망각곡선 정복 완료</span>
            </div>
          `;
        }
      }
      return;
    }

    // Active session
    if (completedState) completedState.classList.add('hidden');
    if (cardWrapper) cardWrapper.classList.remove('hidden');
    if (sessionHeader) sessionHeader.classList.remove('hidden');

    const total = ankiState.currentQueue.length;
    const current = ankiState.queueIndex + 1;
    const progressPercent = Math.round((current / total) * 100);

    const counterEl = document.getElementById('anki-session-counter');
    if (counterEl) counterEl.textContent = `복습 진행: ${current} / ${total} (${progressPercent}%)`;

    const fillEl = document.getElementById('anki-progress-fill');
    if (fillEl) fillEl.style.width = `${progressPercent}%`;

    ankiState.answered = false;
    ankiState.selectedOption = null;

    const cardId = ankiState.currentQueue[ankiState.queueIndex];
    renderAnkiCard(cardId);
  }

  function renderAnkiCard(cardId) {
    const q = getQuestionById(cardId);
    if (!q) {
      ankiState.queueIndex++;
      renderAnkiSession();
      return;
    }

    const card = srs[cardId] || {
      id: cardId,
      level: q.level || 'N1',
      repetitions: 0,
      interval: 1,
      easeFactor: 2.5,
      state: 'learning'
    };

    // Header Badges
    const badgeLevel = document.getElementById('anki-card-level');
    if (badgeLevel) badgeLevel.textContent = q.level;

    const badgeType = document.getElementById('anki-card-type');
    if (badgeType) badgeType.textContent = q.typeName || '문제';

    const badgeSrs = document.getElementById('anki-card-srs-status');
    if (badgeSrs) {
      const stateName = card.state === 'mastered' ? '✨ 마스터' : (card.state === 'review' ? '복습 안정권' : '학습 중');
      badgeSrs.textContent = `${stateName} · 간격: ${card.interval || 1}일 (${card.repetitions || 0}회 연속 정답)`;
    }

    const btnBookmark = document.getElementById('btn-anki-bookmark');
    if (btnBookmark) {
      btnBookmark.classList.toggle('active', bookmarks.has(cardId));
    }

    const readingFlag = isReadingItem(q);
    const ankiCardEl = document.getElementById('anki-card');
    if (ankiCardEl) {
      ankiCardEl.classList.toggle('has-reading-passage', Boolean(readingFlag && q.passagePlain));
    }

    // Render Reading Passage Panel (hidden automatically for non-reading items)
    renderPassagePanelInView('anki', q);

    // Instruction & Question
    const instEl = document.getElementById('anki-instruction');
    if (instEl) {
      instEl.textContent = q.instruction || (readingFlag ? '다음 지문을 읽고 물음에 답하세요.' : '빈칸에 들어갈 가장 알맞은 표현을 고르세요.');
    }

    const qTextEl = document.getElementById('anki-question-text');
    if (qTextEl) {
      const rawQ = state.furigana ? (q.qRuby || q.qPlain) : q.qPlain;
      qTextEl.innerHTML = readingFlag
        ? formatReadingPassageHtml(rawQ, state.furigana, extractBlankNumberFromPrompt(q.qPlain))
        : rawQ;
    }

    const qTransEl = document.getElementById('anki-question-trans');
    if (qTransEl) {
      qTransEl.textContent = q.qTrans || '';
      qTransEl.classList.toggle('hidden', !state.showTrans || !q.qTrans);
    }

    // Reset explanation drawer
    const explBox = document.getElementById('anki-explanation-box');
    if (explBox) explBox.classList.add('hidden');

    // Render options (direct quiz items)
    const optionsGrid = document.getElementById('anki-options-grid');
    if (optionsGrid) {
      optionsGrid.innerHTML = '';
      (q.options || []).forEach((opt, idx) => {
        const item = document.createElement('div');
        item.className = 'anki-option-item';
        item.dataset.index = idx;

        const copyText = state.furigana ? (opt.copy || '') : (opt.copyNoRuby || opt.copy || '');
        const escapedTrans = opt.trans ? escapeHtml(opt.trans) : '';
        item.innerHTML = `
          <span class="anki-option-marker">${opt.marker || `(${idx + 1})`}</span>
          <div style="display:flex; flex-direction:column; gap:0.2rem; flex:1; min-width:0;">
            <span class="anki-option-copy">${readingFlag ? escapeHtml(copyText) : copyText}</span>
            ${escapedTrans ? `<span class="anki-opt-trans ${state.showTrans ? '' : 'hidden'}" style="font-size:0.84rem; color:var(--text-muted);">${escapedTrans}</span>` : ''}
          </div>
        `;

        item.addEventListener('click', () => {
          handleAnkiOptionSelect(idx);
        });

        optionsGrid.appendChild(item);
      });
    }

    // Explanation Content
    const csJa = document.getElementById('anki-cs-ja');
    if (csJa) csJa.textContent = q.ansJa || q.qPlain;

    const csKo = document.getElementById('anki-cs-ko');
    if (csKo) csKo.textContent = q.ansKo || q.qTrans || '';

    const evBox = document.getElementById('anki-evidence-box');
    const evText = document.getElementById('anki-evidence-text');
    if (evBox && evText) {
      if (q.evidenceText) {
        evBox.classList.remove('hidden');
        evText.textContent = `“${q.evidenceText}”`;
      } else {
        evBox.classList.add('hidden');
        evText.textContent = '';
      }
    }

    const explMain = document.getElementById('anki-expl-main');
    if (explMain) explMain.innerHTML = formatExplanation(q.expl?.main || '정답과 해설을 확인하세요.');

    const choiceNotes = document.getElementById('anki-choice-notes');
    if (choiceNotes) {
      if (q.expl && q.expl.choices && q.expl.choices.length > 0) {
        choiceNotes.innerHTML = q.expl.choices.map(c => `
          <div class="choice-note-item">
            <span class="choice-note-marker">${c.marker}</span>
            <span>${escapeHtml(c.note)}</span>
          </div>
        `).join('');
        choiceNotes.classList.remove('hidden');
      } else {
        choiceNotes.innerHTML = '';
        choiceNotes.classList.add('hidden');
      }
    }

    // Preview intervals for the 4 manual override buttons
    const prevAgain = calculateNextSrs(card, 'again');
    const prevHard = calculateNextSrs(card, 'hard');
    const prevGood = calculateNextSrs(card, 'good');
    const prevEasy = calculateNextSrs(card, 'easy');

    const intAgain = document.getElementById('eval-interval-again');
    if (intAgain) intAgain.textContent = `${prevAgain.interval}일`;

    const intHard = document.getElementById('eval-interval-hard');
    if (intHard) intHard.textContent = `${prevHard.interval}일`;

    const intGood = document.getElementById('eval-interval-good');
    if (intGood) intGood.textContent = `${prevGood.interval}일`;

    const intEasy = document.getElementById('eval-interval-easy');
    if (intEasy) intEasy.textContent = `${prevEasy.interval}일`;
  }

  function handleAnkiOptionSelect(optIdx) {
    if (ankiState.answered) return;

    const cardId = ankiState.currentQueue[ankiState.queueIndex];
    const q = getQuestionById(cardId);
    if (!q || !q.options) return;

    ankiState.answered = true;
    ankiState.selectedOption = optIdx;

    const selectedOpt = q.options[optIdx];
    const isCorrect = selectedOpt && selectedOpt.isCorrect;

    // Visual highlights on options
    const items = document.querySelectorAll('#anki-options-grid .anki-option-item');
    items.forEach((item, idx) => {
      if (q.options[idx].isCorrect) {
        item.classList.add('selected-correct');
      }
      if (idx === optIdx && !isCorrect) {
        item.classList.add('selected-wrong');
      }
    });

    if (isCorrect) {
      sound.playCorrect();
    } else {
      sound.playWrong();
    }

    // Automatically apply Anki SRS Spaced Repetition Curve!
    const autoGrade = isCorrect ? 'good' : 'again';
    const nextSrs = applySrsGrading(cardId, autoGrade);

    // Update Result & SRS Feedback Banner
    const banner = document.getElementById('anki-result-banner');
    const statusText = document.getElementById('anki-result-text');
    const statusIcon = document.getElementById('anki-result-icon');
    const srsFeedback = document.getElementById('anki-srs-feedback-tag');

    if (banner) {
      banner.className = `anki-result-banner ${isCorrect ? 'correct' : 'wrong'}`;
    }
    if (statusIcon) statusIcon.textContent = isCorrect ? '✓' : '✗';
    if (statusText) statusText.textContent = isCorrect ? '정답입니다!' : '오답입니다.';
    if (srsFeedback) {
      if (isCorrect) {
        srsFeedback.innerHTML = `<span>망각곡선 간격: <b>+${nextSrs.interval}일</b> 연장 (${nextSrs.state === 'mastered' ? '✨ 마스터 완료' : nextSrs.repetitions + '회 연속 정답'})</span>`;
      } else {
        srsFeedback.innerHTML = `<span>복습 간격이 <b>1일(내일)</b>로 재설정되며, 3문제 뒤에 다시 출제됩니다.</span>`;
      }
    }

    // Reveal Explanation Box
    const explBox = document.getElementById('anki-explanation-box');
    if (explBox) {
      explBox.classList.remove('hidden');
      explBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    // Update mistake mastery state when solved in Anki review
    if (mistakes[cardId]) {
      const now = Date.now();
      if (isCorrect && nextSrs.repetitions >= 2 && !mistakes[cardId].isMastered) {
        mistakes[cardId].isMastered = true;
        mistakes[cardId].masteredDate = now;
        mistakes[cardId].lastModified = now;
        saveMistakes();
      } else if (!isCorrect) {
        mistakes[cardId].count = (mistakes[cardId].count || 1) + 1;
        mistakes[cardId].lastWrongDate = now;
        mistakes[cardId].lastModified = now;
        mistakes[cardId].isMastered = false;
        if (selectedOpt) mistakes[cardId].wrongChoice = selectedOpt.copy || '';
        saveMistakes();
      }
    }

    // Always reveal question & option translations when answered
    const qTransEl = document.getElementById('anki-question-trans');
    if (qTransEl && q.qTrans) qTransEl.classList.remove('hidden');
    document.querySelectorAll('#anki-options-grid .anki-opt-trans').forEach(el => el.classList.remove('hidden'));
  }

  function applySrsGrading(cardId, grade) {
    const q = getQuestionById(cardId);
    const existing = srs[cardId] || {
      id: cardId,
      level: q ? q.level : 'N1',
      repetitions: 0,
      interval: 1,
      easeFactor: 2.5,
      state: 'learning',
      lapses: 0
    };

    const next = calculateNextSrs(existing, grade);
    srs[cardId] = next;
    saveSrs();
    recordDailyActivity({ category: 'anki', isCorrect: grade !== 'again', count: 1 });

    if (grade === 'again') {
      // Re-queue card 3~4 positions ahead for immediate retention loop!
      const targetPos = Math.min(ankiState.currentQueue.length, ankiState.queueIndex + 4);
      ankiState.currentQueue.splice(targetPos, 0, cardId);
    }

    // Update badge on card
    const badgeSrs = document.getElementById('anki-card-srs-status');
    if (badgeSrs) {
      const stateName = next.state === 'mastered' ? '✨ 마스터' : (next.state === 'review' ? '복습 안정권' : '학습 중');
      badgeSrs.textContent = `${stateName} · 간격: ${next.interval || 1}일 (${next.repetitions || 0}회 연속 정답)`;
    }

    return next;
  }

  function rateAnkiCard(grade, advance = true) {
    const cardId = ankiState.currentQueue[ankiState.queueIndex];
    if (!cardId) return;

    const next = applySrsGrading(cardId, grade);

    if (grade === 'again') {
      showToast('🔴 [다시] 3문제 뒤에 다시 출제됩니다.');
    } else if (grade === 'hard') {
      showToast(`🟠 [어려움] ${next.interval}일 후 복습으로 예약되었습니다.`);
    } else if (grade === 'good') {
      showToast(`🟢 [알맞음] ${next.interval}일 후 복습으로 예약되었습니다.`);
    } else if (grade === 'easy') {
      showToast(`🔵 [쉬움] ${next.interval}일 후 복습으로 예약되었습니다.`);
    }

    if (advance) {
      nextAnkiQuestion();
    }
  }

  function nextAnkiQuestion() {
    ankiState.sessionSolvedCount++;
    ankiState.queueIndex++;
    renderAnkiSession();
  }

  function prevAnkiQuestion() {
    if (ankiState.queueIndex > 0) {
      ankiState.queueIndex--;
      renderAnkiSession();
    }
  }

  function renderAnkiSchedule() {
    const container = document.getElementById('anki-schedule-list');
    const totalCountEl = document.getElementById('anki-total-deck-count');
    const searchInput = document.getElementById('input-anki-search');
    if (!container) return;

    const query = searchInput ? searchInput.value.trim().toLowerCase() : '';
    const now = Date.now();
    const allCards = Object.values(srs);

    if (totalCountEl) totalCountEl.textContent = allCards.length.toLocaleString();

    let filtered = allCards.filter(c => {
      if (!query) return true;
      const q = getQuestionById(c.id);
      if (!q) return c.id.toLowerCase().includes(query);
      return c.id.toLowerCase().includes(query) ||
             (q.qPlain && q.qPlain.toLowerCase().includes(query)) ||
             (q.ansJa && q.ansJa.toLowerCase().includes(query)) ||
             (q.ansKo && q.ansKo.toLowerCase().includes(query));
    });

    // Sort: due cards first, then by next due date
    filtered.sort((a, b) => (a.dueDate || 0) - (b.dueDate || 0));

    if (filtered.length === 0) {
      container.innerHTML = '<div style="color:var(--text-muted); text-align:center; padding:1.5rem;">검색된 카드가 없습니다.</div>';
      return;
    }

    let html = '';
    filtered.forEach(c => {
      const q = getQuestionById(c.id);
      const isDue = (c.dueDate || 0) <= now + 60000;
      const dueText = getCardDueDateText(c);
      const questionSnippet = q ? q.qPlain : c.id;

      html += `
        <div class="schedule-card-row">
          <div class="sched-left">
            <span class="badge badge-level" style="font-size:0.72rem;">${c.level || (q ? q.level : 'N1')}</span>
            <span class="sched-text" title="${escapeHtml(questionSnippet)}">${escapeHtml(questionSnippet)}</span>
          </div>
          <div class="sched-right">
            <span class="sched-due-pill ${isDue ? 'is-due' : 'is-future'}">${dueText}</span>
            <span style="font-size:0.75rem; color:var(--text-muted);">간격 ${c.interval || 1}일</span>
            <button class="btn btn-secondary btn-sm" onclick="window.app.startAnkiSingleCard('${c.id}')" style="padding:0.25rem 0.5rem; font-size:0.75rem;">복습</button>
            <button class="btn btn-ghost btn-sm" onclick="window.app.resetAnkiCard('${c.id}')" title="간격 1일로 초기화" style="padding:0.25rem 0.4rem; font-size:0.75rem;">↺</button>
          </div>
        </div>
      `;
    });

    container.innerHTML = html;
  }

  // --- Tab Navigation ---
  function setMistakesSubview(subview, preserveQueue = false) {
    state.mistakesSubview = subview;
    const btnQuiz = document.getElementById('btn-subview-quiz');
    const btnList = document.getElementById('btn-subview-list');
    const panelQuiz = document.getElementById('panel-mistakes-quiz');
    const panelList = document.getElementById('panel-mistakes-list');

    if (btnQuiz && btnList) {
      btnQuiz.classList.toggle('active', subview === 'quiz');
      btnList.classList.toggle('active', subview === 'list');
    }

    if (panelQuiz && panelList) {
      if (subview === 'quiz') {
        panelQuiz.classList.remove('hidden');
        panelList.classList.add('hidden');
        initAnkiTab(preserveQueue);
        renderAnkiSession();
      } else {
        panelQuiz.classList.add('hidden');
        panelList.classList.remove('hidden');
        renderMistakesList();
      }
    }
  }

  function switchTab(tabName) {
    if (tabName === 'anki') {
      tabName = 'mistakes';
      state.mistakesSubview = 'quiz';
    }
    state.currentTab = tabName;
    document.querySelectorAll('.nav-tab').forEach(tab => {
      tab.classList.toggle('active', tab.dataset.tab === tabName);
      tab.setAttribute('aria-selected', tab.dataset.tab === tabName);
    });

    document.querySelectorAll('.tab-view').forEach(view => {
      view.classList.toggle('active', view.id === `view-${tabName}`);
    });

    if (tabName === 'mistakes') {
      updateAnkiBadge();
      updateMistakeBadge();
      setMistakesSubview(state.mistakesSubview || 'quiz');
    } else if (tabName === 'stats') {
      renderStats();
    } else if (tabName === 'reading') {
      if (window.readingApp && window.readingApp.render) {
        window.readingApp.render();
      }
    } else if (tabName === 'grammar') {
      if (window.grammarApp && window.grammarApp.render) {
        window.grammarApp.render();
      }
    } else if (tabName === 'mock') {
      if (window.mockApp && window.mockApp.render) {
        window.mockApp.render();
      }
    }
  }

  // --- UI Helpers & Event Listeners ---
  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    document.getElementById('icon-moon').classList.toggle('hidden', theme === 'light');
    document.getElementById('icon-sun').classList.toggle('hidden', theme === 'dark');
    saveState();
  }

  function updateMistakeBadge() {
    const allMistakes = Object.values(mistakes || {});
    const activeCount = allMistakes.filter(m => !m.isMastered).length;

    const badges = document.querySelectorAll('.mistake-count-badge');
    if (badges && badges.length > 0) {
      badges.forEach(badge => {
        badge.textContent = activeCount.toLocaleString();
        badge.style.display = activeCount > 0 ? 'inline-flex' : 'none';
      });
    }

    updateMistakesHeroStats();
  }

  function showToast(msg) {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = msg;
    container.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(15px)';
      toast.style.transition = 'all 0.3s ease';
      setTimeout(() => toast.remove(), 300);
    }, 2500);
  }

  function renderMarkdownSafe(str) {
    if (!str) return '';
    let s = escapeHtml(str);
    s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/__(.+?)__/g, '<strong><u>$1</u></strong>');
    s = s.replace(/\*([^\*\n]+?)\*/g, '<em>$1</em>');
    s = s.replace(/`([^`]+)`/g, '<code style="background:rgba(255,255,255,0.1); padding:2px 5px; border-radius:3px;">$1</code>');
    return s;
  }

  function formatWrongChoicesSection(text) {
    const normalized = String(text || '')
      .replace(/\s+(?=[①②③④⑤])/g, '\n')
      .replace(/\s+(?=[1-4]\.\s)/g, '\n');
    const rawItems = normalized
      .split(/(?=(?:^|\n)\s*(?:[1-4][\.\)]\s*|[①②③④⑤]\s*))/g)
      .map(s => s.trim())
      .filter(Boolean);

    if (rawItems.length > 1) {
      let out = '<div class="expl-wrong-list">';
      rawItems.forEach(item => {
        let formatted = renderMarkdownSafe(item);
        formatted = formatted
          .replace(/\s*❌\s*Incorrect Usage\s*/gi, '<br><span class="expl-x-mark">❌ 오답 이유:</span> ')
          .replace(/\s*❌\s*(?:-&gt;|→)?\s*/g, ' <span class="expl-x-mark">❌</span> ')
          .replace(/\s*→\s*/g, '<br><span class="expl-arrow">→</span> ')
          .replace(/\n/g, '<br>');
        out += `<div class="expl-wrong-item">${formatted}</div>`;
      });
      out += '</div>';
      return out;
    }
    return renderMarkdownSafe(normalized)
      .replace(/\s*❌\s*Incorrect Usage\s*/gi, '<br><span class="expl-x-mark">❌ 오답 이유:</span> ')
      .replace(/\s*→\s*/g, '<br><span class="expl-arrow">→</span> ')
      .replace(/\n/g, '<br>');
  }

  function normalizeExplanationText(rawText) {
    let t = String(rawText || '').trim();
    // Convert unbolded standalone section headers at line starts into **Header**
    t = t.replace(
      /(?:^|\n)\s*(Correct Answer|Answer\s*\(★\s*Position\)|Word Translation|Question Translation|Correct Sentence Translation|Reconstructed Sentence|Correct Order|Chunk-by-Chunk Breakdown|Explanation|Why This Order Works|Why Other Options Are Incorrect|Other Options|💡?\s*Test-Taking Tip|Grammar\/Vocabulary Note|Usage Note|정답(?:\s*\(★\s*위치\))?|핵심\s*어휘(?:\s*노트)?|문제\s*(?:해석|번역)|문장\s*해석|올바른\s*배열\s*순서|선택지별\s*(?:의미\s*)?분석|상세\s*해설|핵심\s*문법\s*포인트|오답\s*분석|(?:💡\s*)?출제\s*팁)\s*(?=\n)/gi,
      '\n**$1**\n'
    );
    // Translate common English boilerplate if present in newly imported items
    t = t.replace(/\bAnswer\s*(\d+)\s*is\s*correct\.?/gi, '정답은 $1번입니다.');
    t = t.replace(/\bAnswer\s*(\d+)\s*:/gi, '정답 $1번:');
    return t;
  }

  window.formatExplanation = formatExplanation;
  function formatExplanation(rawText) {
    if (!rawText) return '정답과 해설을 확인하고 복습하세요.';
    const text = normalizeExplanationText(rawText);

    const sectionConfigs = [
      { key: 'correct answer', label: '🎯 정답 및 핵심 의미', type: 'correct' },
      { key: 'answer (★ position)', label: '🎯 정답 (★ 위치)', type: 'correct' },
      { key: 'word translation', label: '📘 핵심 어휘 뜻', type: 'correct' },
      { key: 'question translation', label: '📖 문장 해석', type: 'trans' },
      { key: 'correct sentence translation', label: '📖 정답 문장 해석', type: 'trans' },
      { key: 'reconstructed sentence', label: '📖 완성 문장 및 해석', type: 'trans' },
      { key: 'correct order', label: '🔢 올바른 배열 순서', type: 'correct' },
      { key: 'chunk-by-chunk breakdown', label: '🧩 선택지별 분석', type: 'expl' },
      { key: 'explanation', label: '💡 핵심 문법 및 상세 해설', type: 'expl' },
      { key: 'why this order works', label: '💡 배열 원리 및 해설', type: 'expl' },
      { key: 'why other options are incorrect', label: '🔍 오답 선지 상세 분석', type: 'wrong-choices' },
      { key: 'other options', label: '🔍 오답 선지 상세 분석', type: 'wrong-choices' },
      { key: 'test-taking tip', label: '⚡ 실전 출제 팁', type: 'tip' },
      { key: 'grammar/vocabulary note', label: '📝 핵심 문법 · 어휘 노트', type: 'note' },
      { key: 'usage note', label: '📝 용법 노트', type: 'note' },
      { key: '정답', label: '🎯 정답 및 핵심 의미', type: 'correct' },
      { key: '정답 (★ 위치)', label: '🎯 정답 (★ 위치)', type: 'correct' },
      { key: '핵심 어휘', label: '📘 핵심 어휘 뜻', type: 'correct' },
      { key: '문제 해석', label: '📖 문장 해석', type: 'trans' },
      { key: '문제 번역', label: '📖 문장 해석', type: 'trans' },
      { key: '문장 해석', label: '📖 문장 해석', type: 'trans' },
      { key: '올바른 배열 순서', label: '🔢 올바른 배열 순서', type: 'correct' },
      { key: '선택지별 분석', label: '🧩 선택지별 분석', type: 'expl' },
      { key: '선택지별 의미 분석', label: '🧩 선택지별 분석', type: 'expl' },
      { key: '상세 해설', label: '💡 핵심 문법 및 상세 해설', type: 'expl' },
      { key: '핵심 문법 포인트', label: '💡 핵심 문법 포인트', type: 'tip' },
      { key: '오답 분석', label: '🔍 오답 선지 상세 분석', type: 'wrong-choices' },
      { key: '출제 팁', label: '⚡ 실전 출제 팁', type: 'tip' },
      { key: '핵심 어휘 노트', label: '📝 핵심 어휘 노트', type: 'note' }
    ];

    const sectionRegex = /\*\*(Correct Answer|Answer\s*\(★\s*Position\)|Word Translation|Question Translation|Correct Sentence Translation|Reconstructed Sentence|Correct Order|Chunk-by-Chunk Breakdown|Explanation|Why This Order Works|Why Other Options Are Incorrect|Other Options|💡?\s*Test-Taking Tip|Grammar\/Vocabulary Note|Usage Note|정답(?:\s*\(★\s*위치\))?|(?:📝\s*)?핵심\s*어휘(?:\s*노트)?|문제\s*(?:해석|번역)|문장\s*해석|올바른\s*배열\s*순서|선택지별\s*(?:의미\s*)?분석|상세\s*해설|(?:💡\s*)?핵심\s*문법\s*포인트|오답\s*분석|(?:💡\s*)?출제\s*팁)\*\*/gi;

    if (sectionRegex.test(text)) {
      sectionRegex.lastIndex = 0;
      const parts = text.split(sectionRegex);
      if (parts.length > 1) {
        let html = '<div class="formatted-expl-container">';
        if (parts[0] && parts[0].trim()) {
          html += `<div class="expl-block expl-block-intro"><div class="expl-block-body">${renderMarkdownSafe(parts[0].trim()).replace(/\n/g, '<br>')}</div></div>`;
        }

        for (let i = 1; i < parts.length; i += 2) {
          const rawKey = (parts[i] || '').trim();
          let body = (parts[i + 1] || '').trim();
          const cleanKey = rawKey.replace(/^[💡📝]\s*/, '').replace(/\s+/g, ' ').toLowerCase();
          const conf = sectionConfigs.find(c => c.key === cleanKey) || {
            label: rawKey,
            type: 'expl'
          };

          let bodyHtml = '';
          if (conf.type === 'wrong-choices') {
            bodyHtml = formatWrongChoicesSection(body);
          } else if (conf.type === 'expl') {
            let s = renderMarkdownSafe(body);
            s = s.replace(/(^|\n)\s*([1-4][\.\)]|[①②③④⑤]|•|-)\s*/g, '$1<strong>$2</strong> ');
            bodyHtml = s.replace(/\n/g, '<br>');
          } else {
            bodyHtml = renderMarkdownSafe(body).replace(/\n/g, '<br>');
          }

          html += `
            <div class="expl-block expl-block-${conf.type}">
              <div class="expl-block-header">${conf.label}</div>
              <div class="expl-block-body">${bodyHtml}</div>
            </div>
          `;
        }
        html += '</div>';
        return html;
      }
    }

    const simpleFormatted = renderMarkdownSafe(text)
      .replace(/\s+(?=[①②③④⑤]\s)/g, '<br>')
      .replace(/\s*→\s*/g, '<br><span class="expl-arrow">→</span> ')
      .replace(/\n/g, '<br>');
    return `<div class="formatted-expl-simple">${simpleFormatted}</div>`;
  }


  function escapeHtml(str) {
    if (!str) return '';
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function setupEventListeners() {
    // Nav tabs
    document.querySelectorAll('.nav-tab').forEach(btn => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Level buttons (Quiz view)
    document.querySelectorAll('#level-tabs-container .level-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        loadLevelQuestions(btn.dataset.level);
        renderCurrentQuestion();
      });
    });

    // Quiz Mode buttons (#mode-segmented)
    document.querySelectorAll('#mode-segmented .seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#mode-segmented .seg-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.mode = btn.dataset.mode;
        saveState();
        if (state.mode === 'exam') {
          showToast('⏱️ 모의고사 모드가 켜졌습니다. 문제를 풀고 "시험 종료 및 채점"을 누르세요.');
          document.getElementById('btn-finish-exam').classList.remove('hidden');
          document.getElementById('exam-status-bar').classList.remove('hidden');
        } else if (state.mode === 'new-drill' || state.mode === 'srs-drill') {
          document.getElementById('btn-finish-exam').classList.add('hidden');
          document.getElementById('exam-status-bar').classList.add('hidden');
          loadLevelQuestions(state.level, false);
          renderCurrentQuestion();
          if (currentQuestions.length > 0) {
            showToast(`✨ [새로운 문제 풀기] 아직 풀지 않은 ${currentQuestions.length.toLocaleString()}개의 새로운 문제를 시작합니다!`);
          } else {
            showToast('🎉 [새로운 문제 풀기] 해당 조건의 모든 문제를 이미 풀었습니다!');
          }
        } else {
          document.getElementById('btn-finish-exam').classList.add('hidden');
          document.getElementById('exam-status-bar').classList.add('hidden');
          loadLevelQuestions(state.level, false);
          renderCurrentQuestion();
          showToast('⚡ 즉시 풀기 모드로 전환되었습니다.');
        }
      });
    });

    // Shuffle button
    document.getElementById('btn-shuffle').addEventListener('click', () => {
      state.isShuffled = !state.isShuffled;
      document.getElementById('btn-shuffle').classList.toggle('btn-primary', state.isShuffled);
      loadLevelQuestions(state.level);
      renderCurrentQuestion();
      showToast(state.isShuffled ? '🔀 문제 순서를 무작위로 섞었습니다.' : '정렬 순서를 원래대로 복원했습니다.');
    });

    // Next / Prev buttons
    document.getElementById('btn-next-question').addEventListener('click', nextQuestion);
    document.getElementById('btn-prev-question').addEventListener('click', prevQuestion);

    // Bookmark button
    document.getElementById('btn-bookmark').addEventListener('click', () => {
      const q = currentQuestions[state.currentIndex];
      if (!q) return;

      if (bookmarks.has(q.id)) {
        bookmarks.delete(q.id);
        document.getElementById('btn-bookmark').classList.remove('active');
        showToast('북마크가 해제되었습니다.');
      } else {
        bookmarks.add(q.id);
        document.getElementById('btn-bookmark').classList.add('active');
        showToast('★ 북마크에 추가되었습니다.');
      }
      saveBookmarks();
    });

    // Furigana toggle (Header toggle & Quick button)
    const toggleFurigana = document.getElementById('toggle-furigana');
    if (toggleFurigana) {
      toggleFurigana.checked = state.furigana;
      toggleFurigana.addEventListener('change', (e) => {
        state.furigana = e.target.checked;
        saveState();
        updateFuriganaDisplay();
      });
    }

    function updateFuriganaDisplay() {
      renderCurrentQuestion();
      if (state.currentTab === 'mistakes' && state.mistakesSubview === 'quiz' && !ankiState.answered) {
        const cardId = ankiState.currentQueue && ankiState.currentQueue[ankiState.queueIndex];
        if (cardId) renderAnkiCard(cardId);
      } else if (state.currentTab === 'mistakes' && state.mistakesSubview === 'list') {
        renderMistakesList();
      }
    }

    function updateTransDisplay() {
      const qTransEl = document.getElementById('q-translation');
      if (qTransEl) {
        if (state.showTrans || state.answered) {
          qTransEl.classList.remove('hidden');
        } else {
          qTransEl.classList.add('hidden');
        }
      }
      const quizPassTrans = document.getElementById('quiz-passage-trans');
      if (quizPassTrans) quizPassTrans.classList.toggle('hidden', !state.showTrans);
      const ankiPassTrans = document.getElementById('anki-passage-trans');
      if (ankiPassTrans) ankiPassTrans.classList.toggle('hidden', !state.showTrans);
      const ankiQTrans = document.getElementById('anki-question-trans');
      if (ankiQTrans) ankiQTrans.classList.toggle('hidden', !(state.showTrans || ankiState.answered));
      const btn = document.getElementById('btn-quick-trans');
      if (btn) {
        btn.classList.toggle('active', state.showTrans);
        const dot = btn.querySelector('.pill-dot');
        if (dot) dot.classList.toggle('active', state.showTrans);
      }
    }

    const btnQuickFurigana = document.getElementById('btn-quick-furigana');
    if (btnQuickFurigana) {
      btnQuickFurigana.addEventListener('click', () => {
        state.furigana = !state.furigana;
        if (toggleFurigana) toggleFurigana.checked = state.furigana;
        saveState();
        updateFuriganaDisplay();
        showToast(state.furigana ? 'あ 요미가나(후리가나) 표시 ON' : 'あ 요미가나(후리가나) 숨김');
      });
    }

    // Translation toggle (Header toggle & Quick button)
    const toggleTrans = document.getElementById('toggle-trans');
    if (toggleTrans) {
      toggleTrans.checked = state.showTrans;
      toggleTrans.addEventListener('change', (e) => {
        state.showTrans = e.target.checked;
        saveState();
        updateTransDisplay();
        showToast(state.showTrans ? '👁️ 한글 뜻 항상 표시 ON' : '🙈 한글 뜻 숨김 모드 (글 길게 눌러 확인)');
      });
    }

    const btnQuickTrans = document.getElementById('btn-quick-trans');
    if (btnQuickTrans) {
      btnQuickTrans.addEventListener('click', () => {
        state.showTrans = !state.showTrans;
        if (toggleTrans) toggleTrans.checked = state.showTrans;
        saveState();
        updateTransDisplay();
        showToast(state.showTrans ? '👁️ 한글 뜻 항상 표시 ON' : '🙈 한글 뜻 숨김 모드 (글 길게 눌러 확인)');
      });
    }

    // Sound toggle
    const btnSound = document.getElementById('btn-sound-toggle');
    btnSound.addEventListener('click', () => {
      state.sound = !state.sound;
      document.getElementById('icon-sound-on').classList.toggle('hidden', !state.sound);
      document.getElementById('icon-sound-off').classList.toggle('hidden', state.sound);
      saveState();
      showToast(state.sound ? '🔔 효과음이 켜졌습니다.' : '🔕 효과음이 꺼졌습니다.');
    });

    // Theme toggle
    document.getElementById('btn-theme-toggle').addEventListener('click', () => {
      applyTheme(state.theme === 'dark' ? 'light' : 'dark');
    });

    // Shortcuts modal
    
    // Mobile Connect Modal
    const btnMobileModal = document.getElementById('btn-mobile-modal');
    const modalMobile = document.getElementById('modal-mobile');
    const btnCloseMobile = document.getElementById('btn-close-mobile');
    const qrImg = document.getElementById('mobile-qr-img');
    const inputMobileUrl = document.getElementById('input-mobile-url');
    const btnCopyMobileUrl = document.getElementById('btn-copy-mobile-url');

    if (btnMobileModal) {
      btnMobileModal.addEventListener('click', async () => {
        let mobileUrl = 'http://192.168.8.152:3000';
        try {
          const res = await fetch('/api/network-info');
          if (res.ok) {
            const data = await res.json();
            if (data.mobileUrl) mobileUrl = data.mobileUrl;
          }
        } catch (e) {
          if (window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
            mobileUrl = window.location.origin;
          }
        }

        if (inputMobileUrl) inputMobileUrl.value = mobileUrl;
        if (qrImg) {
          qrImg.src = 'https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=' + encodeURIComponent(mobileUrl);
        }
        if (modalMobile) modalMobile.classList.remove('hidden');
      });
    }

    if (btnCloseMobile) {
      btnCloseMobile.addEventListener('click', () => {
        if (modalMobile) modalMobile.classList.add('hidden');
      });
    }

    if (btnCopyMobileUrl) {
      btnCopyMobileUrl.addEventListener('click', () => {
        if (inputMobileUrl) {
          navigator.clipboard.writeText(inputMobileUrl.value).then(() => {
            showToast('📋 모바일 접속 주소가 복사되었습니다.');
          });
        }
      });
    }

    document.getElementById('btn-shortcuts').addEventListener('click', () => {
      document.getElementById('modal-shortcuts').classList.remove('hidden');
    });
    document.getElementById('btn-close-shortcuts').addEventListener('click', () => {
      document.getElementById('modal-shortcuts').classList.add('hidden');
    });

    // Mistakes toolbar
    document.getElementById('input-mistake-search').addEventListener('input', renderMistakesList);
    document.getElementById('select-mistake-level').addEventListener('change', renderMistakesList);
    document.getElementById('select-mistake-type').addEventListener('change', renderMistakesList);
    document.getElementById('select-mistake-status').addEventListener('change', renderMistakesList);

    document.getElementById('btn-export-markdown').addEventListener('click', exportMistakesToMarkdown);
    const btnCsv = document.getElementById('btn-export-csv');
    if (btnCsv) {
      btnCsv.addEventListener('click', exportMistakesToCsv);
    }
    const btnPdf = document.getElementById('btn-export-pdf');
    if (btnPdf) {
      btnPdf.addEventListener('click', exportMistakesToPdf);
    }
    // Mistakes subview buttons
    const btnSubQuiz = document.getElementById('btn-subview-quiz');
    if (btnSubQuiz) {
      btnSubQuiz.addEventListener('click', () => setMistakesSubview('quiz'));
    }
    const btnSubList = document.getElementById('btn-subview-list');
    if (btnSubList) {
      btnSubList.addEventListener('click', () => setMistakesSubview('list'));
    }

    const btnQuizMistakes = document.getElementById('btn-quiz-mistakes');
    if (btnQuizMistakes) {
      btnQuizMistakes.addEventListener('click', () => {
        const selLvl = document.getElementById('select-mistake-level')?.value || 'ALL';
        const selType = document.getElementById('select-mistake-type')?.value || 'ALL';
        ankiState.level = selLvl;
        if (selType === 'READING_ALL' || selType.startsWith('독해')) {
          ankiState.category = 'reading';
        } else if (selType !== 'ALL') {
          ankiState.category = 'non_reading';
        }
        setMistakesSubview('quiz');
      });
    }

    document.getElementById('btn-clear-mastered').addEventListener('click', () => {
      if (confirm('정복 완료(마스터)된 오답들을 오답노트에서 모두 삭제하시겠습니까?')) {
        for (const [id, m] of Object.entries(mistakes)) {
          if (m.isMastered) {
            recordMistakeDeletion(id);
            delete mistakes[id];
            if (srs[id]) delete srs[id];
          }
        }
        saveMistakes();
        saveSrs();
        renderMistakesList();
        showToast('정복 완료된 오답들이 정리되었습니다.');
      }
    });

    // Daily Stats Range Selector
    document.querySelectorAll('#daily-range-selector .daily-range-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#daily-range-selector .daily-range-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        dailyChartRange = parseInt(btn.dataset.days, 10) || 7;
        renderDailyBarChart(dailyChartRange);
      });
    });

    // Backup & Restore
    document.getElementById('btn-export-backup').addEventListener('click', () => {
      const backupData = {
        version: '1.1',
        timestamp: Date.now(),
        history,
        mistakes,
        bookmarks: Array.from(bookmarks),
        srs,
        dailyStats
      };
      const blob = new Blob([JSON.stringify(backupData, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `JLPT_학습데이터_백업_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    });

    document.getElementById('input-import-backup').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = (event) => {
        try {
          const parsed = JSON.parse(event.target.result);
          if (parsed.mistakes) mistakes = parsed.mistakes;
          if (parsed.history) history = parsed.history;
          if (parsed.bookmarks) bookmarks = new Set(parsed.bookmarks);
          if (parsed.srs) srs = parsed.srs;
          if (parsed.dailyStats) dailyStats = parsed.dailyStats;

          saveMistakes();
          saveHistory();
          saveBookmarks();
          saveSrs();
          saveDailyStats();
          renderStats();
          showToast('✅ 백업 데이터가 성공적으로 복원되었습니다.');
        } catch (err) {
          alert('올바른 백업 JSON 파일이 아닙니다.');
        }
      };
      reader.readAsText(file);
    });

    document.getElementById('btn-reset-data').addEventListener('click', () => {
      if (confirm('모든 풀이 이력, 일별 학습 기록, 정답률, 오답노트, 안키 복습 기록이 완전히 초기화됩니다. 계속하시겠습니까?')) {
        mistakes = {};
        history = {};
        bookmarks = new Set();
        srs = {};
        dailyStats = {};
        saveMistakes();
        saveHistory();
        saveBookmarks();
        saveSrs();
        saveDailyStats();
        renderStats();
        renderCurrentQuestion();
        showToast('데이터가 초기화되었습니다.');
      }
    });

    
    // --- Google Drive Sync Modal & Data Merge ---
    function mergeSyncPayload(payload) {
      let updated = false;

      if (payload.history) {
        for (const [id, h] of Object.entries(payload.history)) {
          if (!history[id]) {
            history[id] = h;
            updated = true;
          } else {
            history[id].solved = Math.max(history[id].solved || 0, h.solved || 0);
            history[id].correct = Math.max(history[id].correct || 0, h.correct || 0);
            if ((h.lastDate || 0) > (history[id].lastDate || 0)) {
              history[id].lastResult = h.lastResult;
              history[id].lastDate = h.lastDate;
            }
            updated = true;
          }
        }
      }

      if (payload.mistakes) {
        for (const [id, m] of Object.entries(payload.mistakes)) {
          if (!mistakes[id]) {
            mistakes[id] = m;
            updated = true;
          } else {
            mistakes[id].count = Math.max(mistakes[id].count || 1, m.count || 1);
            if (m.isMastered && !mistakes[id].isMastered) mistakes[id].isMastered = true;
            if ((m.lastWrongDate || 0) > (mistakes[id].lastWrongDate || 0)) {
              mistakes[id].wrongChoice = m.wrongChoice;
              mistakes[id].lastWrongDate = m.lastWrongDate;
            }
            updated = true;
          }
        }
      }

      if (payload.bookmarks && Array.isArray(payload.bookmarks)) {
        payload.bookmarks.forEach(b => bookmarks.add(b));
        updated = true;
      }

      if (payload.srs) {
        for (const [id, s] of Object.entries(payload.srs)) {
          if (!srs[id] || (s.repetitions || 0) > (srs[id].repetitions || 0) || (s.dueDate || 0) > (srs[id].dueDate || 0) || (s.lastReviewed || 0) > (srs[id].lastReviewed || 0) || ((srs[id].dueDate || 0) <= Date.now() && (s.dueDate || 0) > Date.now())) {
            srs[id] = { ...s };
            updated = true;
          }
        }
      }

      if (payload.dailyStats) {
        for (const [dt, ds] of Object.entries(payload.dailyStats)) {
          if (!dailyStats[dt]) {
            dailyStats[dt] = { ...ds };
            updated = true;
          } else {
            const localSolved = dailyStats[dt].solved || 0;
            const remoteSolved = ds.solved || 0;
            if (remoteSolved > localSolved || (ds.lastUpdated || 0) > (dailyStats[dt].lastUpdated || 0)) {
              dailyStats[dt] = {
                date: dt,
                solved: Math.max(localSolved, remoteSolved),
                correct: Math.max(dailyStats[dt].correct || 0, ds.correct || 0),
                quizSolved: Math.max(dailyStats[dt].quizSolved || 0, ds.quizSolved || 0),
                grammarSolved: Math.max(dailyStats[dt].grammarSolved || 0, ds.grammarSolved || 0),
                readingSolved: Math.max(dailyStats[dt].readingSolved || 0, ds.readingSolved || 0),
                ankiSolved: Math.max(dailyStats[dt].ankiSolved || 0, ds.ankiSolved || 0),
                lastUpdated: Math.max(dailyStats[dt].lastUpdated || 0, ds.lastUpdated || 0)
              };
              updated = true;
            }
          }
        }
      }
      if (payload.grammarHistory && window.grammarApp && typeof window.grammarApp.mergeGrammarData === 'function') {
        window.grammarApp.mergeGrammarData(payload);
        updated = true;
      }

      if (updated) {
        saveState();
        saveHistory();
        saveMistakes();
        saveBookmarks();
        saveSrs();
        saveDailyStats();
        renderStats();
        updateMistakeBadge();
        updateAnkiBadge();
        if (!state.answered) {
          renderCurrentQuestion();
        }
        const totalSolved = Object.keys(history).length;
        showToast(`✅ 구글 드라이브 동기화 완료! (총 ${totalSolved}문제 푼 기록 반영됨)`);
      }
    }

    function updateSyncModalStats() {
      const statSolvedEl = document.getElementById('sync-stat-solved');
      const statMistakesEl = document.getElementById('sync-stat-mistakes');
      if (statSolvedEl) statSolvedEl.textContent = Object.keys(history).length + '문제';
      if (statMistakesEl) statMistakesEl.textContent = Object.keys(mistakes).length + '문항';
    }

    const badgeSync = document.getElementById('sync-status-badge');
    const modalDriveSync = document.getElementById('modal-drive-sync');
    const btnCloseSyncModal = document.getElementById('btn-close-sync-modal');
    const inputDriveImport = document.getElementById('input-drive-import');
    const btnDriveExport = document.getElementById('btn-drive-export');
    const btnForceInitialSync = document.getElementById('btn-force-initial-sync');

    if (badgeSync && modalDriveSync) {
      badgeSync.addEventListener('click', () => {
        updateSyncModalStats();
        modalDriveSync.classList.remove('hidden');
      });
    }

    if (btnCloseSyncModal && modalDriveSync) {
      btnCloseSyncModal.addEventListener('click', () => {
        modalDriveSync.classList.add('hidden');
      });
    }

    if (btnForceInitialSync) {
      btnForceInitialSync.addEventListener('click', () => {
        if (window.JLPT_INITIAL_SYNC) {
          mergeSyncPayload(window.JLPT_INITIAL_SYNC);
          updateSyncModalStats();
          renderStats();
          if (window.JLPT_FIREBASE && window.JLPT_FIREBASE.scheduleCloudUpload) {
            window.JLPT_FIREBASE.scheduleCloudUpload();
          }
          const count = window.JLPT_INITIAL_SYNC.history ? Object.keys(window.JLPT_INITIAL_SYNC.history).length : 4;
          showToast(`⚡ PC 학습 기록 (${count}문제 풀이)이 성공적으로 반영되었습니다!`);
        } else {
          showToast('초기 동기화 데이터가 없습니다.');
        }
      });
    }

    if (inputDriveImport) {
      inputDriveImport.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (event) => {
          try {
            const parsed = JSON.parse(event.target.result);
            mergeSyncPayload(parsed);
            updateSyncModalStats();
            if (modalDriveSync) modalDriveSync.classList.add('hidden');
          } catch (err) {
            alert('올바른 jlpt_sync_data.json 파일이 아닙니다.');
          }
        };
        reader.readAsText(file);
      });
    }

    if (btnDriveExport) {
      btnDriveExport.addEventListener('click', () => {
        let grammarHistory = {};
        let grammarBookmarks = [];
        if (window.grammarApp && typeof window.grammarApp.getGrammarData === 'function') {
          const gData = window.grammarApp.getGrammarData();
          grammarHistory = gData.grammarHistory;
          grammarBookmarks = gData.grammarBookmarks;
        } else {
          try {
            grammarHistory = JSON.parse(localStorage.getItem('jlpt_grammar_history_v1') || '{}');
            grammarBookmarks = JSON.parse(localStorage.getItem('jlpt_grammar_bookmarks_v1') || '[]');
          } catch (e) {}
        }
        const payload = {
          lastSyncTime: Date.now(),
          lastSyncDate: new Date().toISOString(),
          history,
          mistakes,
          bookmarks: Array.from(bookmarks),
          srs,
          dailyStats,
          grammarHistory,
          grammarBookmarks
        };
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'jlpt_sync_data.json';
        a.click();
        URL.revokeObjectURL(url);
        showToast('💾 jlpt_sync_data.json 저장 완료! 구글 드라이브에 넣어주세요.');
      });
    }

    // Global Keyboard Shortcuts
    window.addEventListener('keydown', (e) => {
      // Don't trigger shortcuts if user is typing in search input
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA') {
        return;
      }

      // Escape key closes Question Picker if open
      if (e.key === 'Escape') {
        const pickerModal = document.getElementById('modal-question-picker');
        if (pickerModal && !pickerModal.classList.contains('hidden')) {
          closeQuestionPicker();
          return;
        }
      }

      if (state.currentTab === 'quiz') {
        if (e.key === 'g' || e.key === 'G') {
          openQuestionPicker();
          return;
        } else if (e.key === '1' || e.key === '2' || e.key === '3' || e.key === '4') {
          const optIdx = parseInt(e.key, 10) - 1;
          handleOptionSelect(optIdx);
        } else if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          if (state.answered) {
            nextQuestion();
          } else {
            // reveal or skip
            nextQuestion();
          }
        } else if (e.key === 'p' || e.key === 'P' || e.key === 'ArrowLeft') {
          prevQuestion();
        } else if (e.key === 'n' || e.key === 'N' || e.key === 'ArrowRight') {
          nextQuestion();
        } else if (e.key === 'f' || e.key === 'F') {
          const toggle = document.getElementById('toggle-furigana');
          toggle.checked = !toggle.checked;
          toggle.dispatchEvent(new Event('change'));
        } else if (e.key === 't' || e.key === 'T') {
          const toggle = document.getElementById('toggle-trans');
          if (toggle) {
            toggle.checked = !toggle.checked;
            toggle.dispatchEvent(new Event('change'));
          }
        } else if (e.key === 'b' || e.key === 'B') {
          document.getElementById('btn-bookmark').click();
        }
      } else if (state.currentTab === 'mistakes' && state.mistakesSubview === 'quiz') {
        if (!ankiState.answered) {
          // Choosing option 1, 2, 3, 4
          if (e.key === '1' || e.key === '2' || e.key === '3' || e.key === '4') {
            const optIdx = parseInt(e.key, 10) - 1;
            handleAnkiOptionSelect(optIdx);
          }
        } else {
          // Answered: Space or Enter moves to next review question
          if (e.key === ' ' || e.key === 'Enter') {
            e.preventDefault();
            nextAnkiQuestion();
          } else if (e.key === '1') {
            rateAnkiCard('again', true);
          } else if (e.key === '2') {
            rateAnkiCard('hard', true);
          } else if (e.key === '3') {
            rateAnkiCard('good', true);
          } else if (e.key === '4') {
            rateAnkiCard('easy', true);
          } else if (e.key === 'p' || e.key === 'P' || e.key === 'ArrowLeft') {
            prevAnkiQuestion();
          } else if (e.key === 'n' || e.key === 'N' || e.key === 'ArrowRight') {
            nextAnkiQuestion();
          }
        }

        if (e.key === 'f' || e.key === 'F') {
          state.furigana = !state.furigana;
          saveState();
          renderAnkiSession();
          showToast(state.furigana ? 'あ 요미가나 ON' : 'あ 요미가나 숨김');
        } else if (e.key === 't' || e.key === 'T') {
          const transEl = document.getElementById('anki-question-trans');
          if (transEl) transEl.classList.toggle('hidden');
        } else if (e.key === 'b' || e.key === 'B') {
          const cardId = ankiState.currentQueue[ankiState.queueIndex];
          if (cardId) toggleBookmarkById(cardId);
        }
      }
    });

    // Initialize Question Picker Events
    setupQuestionPickerEvents();
  }

  // --- Question Picker (문제 바로가기 및 선택 창) Logic ---
  const pickerState = {
    statusFilter: 'all', // 'all' | 'unsolved' | 'correct' | 'wrong' | 'bookmarked'
    searchQuery: '',
    rangeIndex: 0,
    viewMode: 'grid', // 'grid' | 'list'
    chunkSize: 50
  };

  function openQuestionPicker() {
    if (!currentQuestions || currentQuestions.length === 0) {
      showToast('⚠️ 선택할 수 있는 문제가 없습니다.');
      return;
    }

    const modal = document.getElementById('modal-question-picker');
    if (!modal) return;

    // Set level badge
    const badge = document.getElementById('picker-level-badge');
    if (badge) {
      badge.textContent = `${state.level} (${state.type === 'ALL' ? '전체' : state.type}) 총 ${currentQuestions.length.toLocaleString()}문항`;
    }

    // Determine current range
    pickerState.rangeIndex = Math.floor(state.currentIndex / pickerState.chunkSize);
    pickerState.searchQuery = '';
    pickerState.statusFilter = 'all';

    const searchInput = document.getElementById('picker-search-input');
    if (searchInput) searchInput.value = '';

    const jumpInput = document.getElementById('picker-jump-input');
    if (jumpInput) {
      jumpInput.value = state.currentIndex + 1;
      jumpInput.max = currentQuestions.length;
    }

    // Populate Range Select Dropdown
    updatePickerRangeSelect();

    // Update Counts on Filter Chips
    updatePickerFilterCounts();

    // Reset status filter chips active UI
    document.querySelectorAll('#picker-status-chips .chip-sm').forEach(c => {
      c.classList.toggle('active', c.dataset.filter === 'all');
    });

    renderPickerItems();

    modal.classList.remove('hidden');

    // Focus jump input for instant typing
    setTimeout(() => {
      if (jumpInput) {
        jumpInput.focus();
        jumpInput.select();
      }
    }, 100);
  }

  function closeQuestionPicker() {
    const modal = document.getElementById('modal-question-picker');
    if (modal) modal.classList.add('hidden');
  }

  function updatePickerRangeSelect() {
    const select = document.getElementById('picker-range-select');
    if (!select) return;

    const total = currentQuestions.length;
    const chunk = pickerState.chunkSize;
    const numChunks = Math.ceil(total / chunk);

    let html = '';
    for (let i = 0; i < numChunks; i++) {
      const start = i * chunk + 1;
      const end = Math.min((i + 1) * chunk, total);
      html += `<option value="${i}">#${start} ~ #${end}번 (${end - start + 1}문항)</option>`;
    }
    select.innerHTML = html;
    select.value = pickerState.rangeIndex;
  }

  function updatePickerFilterCounts() {
    let countUnsolved = 0;
    let countCorrect = 0;
    let countWrong = 0;
    let countBookmarked = 0;

    currentQuestions.forEach(q => {
      const h = history[q.id];
      const m = mistakes[q.id];
      const isSolved = h && (h.solved || 0) > 0;
      if (!isSolved) countUnsolved++;
      if (h && (h.correct || 0) > 0) countCorrect++;
      if ((m && !m.isMastered) || (h && (h.wrong || 0) > 0)) countWrong++;
      if (bookmarks.has(q.id)) countBookmarked++;
    });

    const elAll = document.getElementById('cnt-picker-all');
    const elUnsolved = document.getElementById('cnt-picker-unsolved');
    const elCorrect = document.getElementById('cnt-picker-correct');
    const elWrong = document.getElementById('cnt-picker-wrong');
    const elBm = document.getElementById('cnt-picker-bookmarked');

    if (elAll) elAll.textContent = currentQuestions.length.toLocaleString();
    if (elUnsolved) elUnsolved.textContent = countUnsolved.toLocaleString();
    if (elCorrect) elCorrect.textContent = countCorrect.toLocaleString();
    if (elWrong) elWrong.textContent = countWrong.toLocaleString();
    if (elBm) elBm.textContent = countBookmarked.toLocaleString();
  }

  function renderPickerItems() {
    const gridContainer = document.getElementById('picker-grid');
    const listContainer = document.getElementById('picker-list');
    const emptyState = document.getElementById('picker-empty-state');
    if (!gridContainer || !listContainer) return;

    const query = pickerState.searchQuery.trim().toLowerCase();
    const filter = pickerState.statusFilter;
    const chunk = pickerState.chunkSize;
    const rangeStart = pickerState.rangeIndex * chunk;
    const rangeEnd = (pickerState.rangeIndex + 1) * chunk;

    // Filter questions
    const filtered = [];
    currentQuestions.forEach((q, idx) => {
      // 1. Status Filter Check
      const h = history[q.id];
      const m = mistakes[q.id];
      const isSolved = h && (h.solved || 0) > 0;
      const isCorrect = h && (h.correct || 0) > 0;
      const isWrong = (m && !m.isMastered) || (h && (h.wrong || 0) > 0);
      const isBm = bookmarks.has(q.id);

      if (filter === 'unsolved' && isSolved) return;
      if (filter === 'correct' && !isCorrect) return;
      if (filter === 'wrong' && !isWrong) return;
      if (filter === 'bookmarked' && !isBm) return;

      // 2. Search Query Check
      if (query) {
        const plain = (q.qPlain || '').toLowerCase();
        const type = (q.typeName || '').toLowerCase();
        const trans = (q.qTrans || '').toLowerCase();
        const numMatch = (idx + 1).toString() === query || ('#' + (idx + 1)) === query;
        if (!plain.includes(query) && !type.includes(query) && !trans.includes(query) && !numMatch) {
          return;
        }
      } else {
        // If no search query and status is 'all', restrict to selected range chunk
        if (filter === 'all' && (idx < rangeStart || idx >= rangeEnd)) {
          return;
        }
      }

      filtered.push({
        q,
        originalIndex: idx,
        isCurrent: idx === state.currentIndex,
        isCorrect,
        isWrong,
        isBm
      });
    });

    if (filtered.length === 0) {
      gridContainer.innerHTML = '';
      listContainer.innerHTML = '';
      gridContainer.classList.add('hidden');
      listContainer.classList.add('hidden');
      if (emptyState) emptyState.classList.remove('hidden');
      return;
    }

    if (emptyState) emptyState.classList.add('hidden');

    if (pickerState.viewMode === 'grid') {
      gridContainer.classList.remove('hidden');
      listContainer.classList.add('hidden');

      let gridHtml = '';
      filtered.forEach(item => {
        let cls = 'picker-num-btn';
        if (item.isCurrent) cls += ' current';
        else if (item.isWrong) cls += ' wrong';
        else if (item.isCorrect) cls += ' correct';

        const star = item.isBm ? '<span class="star-mark">★</span>' : '';
        gridHtml += `
          <button class="${cls}" data-idx="${item.originalIndex}" title="#${item.originalIndex + 1}번 문제로 이동">
            ${star}
            <span>${item.originalIndex + 1}</span>
          </button>
        `;
      });
      gridContainer.innerHTML = gridHtml;

      gridContainer.querySelectorAll('.picker-num-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          const idx = parseInt(btn.dataset.idx, 10);
          selectQuestionFromPicker(idx);
        });
      });
    } else {
      gridContainer.classList.add('hidden');
      listContainer.classList.remove('hidden');

      let listHtml = '';
      filtered.forEach(item => {
        let statusTag = '';
        if (item.isCurrent) statusTag = '<span style="color:#2563eb; font-weight:800;">현재 문제</span>';
        else if (item.isWrong) statusTag = '<span style="color:#dc2626; font-weight:700;">오답</span>';
        else if (item.isCorrect) statusTag = '<span style="color:#059669; font-weight:700;">정답 ✓</span>';
        else statusTag = '<span style="color:var(--text-muted);">미풀이</span>';

        const star = item.isBm ? '<span style="color:#f59e0b; margin-right:4px;">★</span>' : '';
        const preview = (item.q.qPlain || '').replace(/[\r\n]+/g, ' ');

        listHtml += `
          <div class="picker-list-item ${item.isCurrent ? 'current' : ''}" data-idx="${item.originalIndex}">
            <div class="picker-list-left">
              <span class="picker-list-num">#${item.originalIndex + 1}</span>
              <span class="picker-list-type">${item.q.typeName || '문제'}</span>
              <span class="picker-list-text">${star}${preview}</span>
            </div>
            <div class="picker-list-status">
              ${statusTag}
            </div>
          </div>
        `;
      });
      listContainer.innerHTML = listHtml;

      listContainer.querySelectorAll('.picker-list-item').forEach(item => {
        item.addEventListener('click', () => {
          const idx = parseInt(item.dataset.idx, 10);
          selectQuestionFromPicker(idx);
        });
      });
    }
  }

  function selectQuestionFromPicker(index) {
    if (index < 0 || index >= currentQuestions.length) return;

    state.currentIndex = index;
    state.levelIndices[state.level] = index;
    state.answered = false;
    state.selectedOption = null;

    saveState();
    renderCurrentQuestion();
    closeQuestionPicker();

    showToast(`📌 #${index + 1}번 문제로 이동했습니다.`);
  }

  function setupQuestionPickerEvents() {
    // Open Trigger 1: #btn-open-picker
    const btnOpen = document.getElementById('btn-open-picker');
    if (btnOpen) {
      btnOpen.addEventListener('click', openQuestionPicker);
    }

    // Open Trigger 2: #q-index-indicator click
    const indicator = document.getElementById('q-index-indicator');
    if (indicator) {
      indicator.addEventListener('click', openQuestionPicker);
    }

    // Close buttons
    const btnClose = document.getElementById('btn-close-picker');
    if (btnClose) btnClose.addEventListener('click', closeQuestionPicker);

    const btnCloseFooter = document.getElementById('btn-close-picker-footer');
    if (btnCloseFooter) btnCloseFooter.addEventListener('click', closeQuestionPicker);

    // Overlay click to close
    const modal = document.getElementById('modal-question-picker');
    if (modal) {
      modal.addEventListener('click', (e) => {
        if (e.target === modal) closeQuestionPicker();
      });
    }

    // Jump by number form
    const jumpInput = document.getElementById('picker-jump-input');
    const btnJump = document.getElementById('btn-picker-jump');
    const handleJump = () => {
      const val = parseInt(jumpInput.value, 10);
      if (isNaN(val) || val < 1 || val > currentQuestions.length) {
        showToast(`⚠️ 1부터 ${currentQuestions.length.toLocaleString()} 사이의 번호를 입력해주세요.`);
        if (jumpInput) jumpInput.focus();
        return;
      }
      selectQuestionFromPicker(val - 1);
    };

    if (btnJump) btnJump.addEventListener('click', handleJump);
    if (jumpInput) {
      jumpInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          handleJump();
        }
      });
    }

    // Search input
    const searchInput = document.getElementById('picker-search-input');
    if (searchInput) {
      let debounceTimer = null;
      searchInput.addEventListener('input', (e) => {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          pickerState.searchQuery = e.target.value;
          renderPickerItems();
        }, 150);
      });
    }

    // Status filter chips
    document.querySelectorAll('#picker-status-chips .chip-sm').forEach(chip => {
      chip.addEventListener('click', () => {
        document.querySelectorAll('#picker-status-chips .chip-sm').forEach(c => c.classList.remove('active'));
        chip.classList.add('active');
        pickerState.statusFilter = chip.dataset.filter;
        renderPickerItems();
      });
    });

    // Range selector change
    const rangeSelect = document.getElementById('picker-range-select');
    if (rangeSelect) {
      rangeSelect.addEventListener('change', (e) => {
        pickerState.rangeIndex = parseInt(e.target.value, 10);
        renderPickerItems();
      });
    }

    // View toggle buttons (Grid / List)
    const btnGrid = document.getElementById('btn-picker-view-grid');
    const btnList = document.getElementById('btn-picker-view-list');
    if (btnGrid && btnList) {
      btnGrid.addEventListener('click', () => {
        pickerState.viewMode = 'grid';
        btnGrid.classList.add('active');
        btnList.classList.remove('active');
        renderPickerItems();
      });
      btnList.addEventListener('click', () => {
        pickerState.viewMode = 'list';
        btnList.classList.add('active');
        btnGrid.classList.remove('active');
        renderPickerItems();
      });
    }
  }

  function mergeExternalData(cloudData) {
    if (!cloudData) return;
    let changed = false;

    // Load local deleted mistakes (tombstones)
    let deletedMistakes = getDeletedMistakes();

    // 1. Process cloud deleted mistakes (tombstones)
    if (cloudData.deletedMistakes && typeof cloudData.deletedMistakes === 'object') {
      for (const [delId, delTime] of Object.entries(cloudData.deletedMistakes)) {
        if (!deletedMistakes[delId] || delTime > deletedMistakes[delId]) {
          deletedMistakes[delId] = delTime;
        }
        if (mistakes[delId]) {
          const modTime = mistakes[delId].lastModified || mistakes[delId].masteredDate || mistakes[delId].lastWrongDate || 0;
          if (delTime >= modTime) {
            delete mistakes[delId];
            if (srs[delId]) delete srs[delId];
            changed = true;
          }
        }
      }
      try {
        localStorage.setItem(STORAGE_KEYS.DELETED_MISTAKES, JSON.stringify(deletedMistakes));
      } catch (e) {}
    }

    if (cloudData.history) {
      for (const [id, h] of Object.entries(cloudData.history)) {
        if (!history[id]) {
          history[id] = { ...h };
          changed = true;
        } else {
          const cloudSolved = h.solved || 0;
          const localSolved = history[id].solved || 0;
          const cloudCorrect = h.correct || 0;
          const localCorrect = history[id].correct || 0;
          if (cloudSolved > localSolved || cloudCorrect > localCorrect || (h.lastDate || 0) > (history[id].lastDate || 0)) {
            history[id] = {
              solved: Math.max(localSolved, cloudSolved),
              correct: Math.max(localCorrect, cloudCorrect),
              lastResult: (h.lastDate || 0) >= (history[id].lastDate || 0) ? h.lastResult : history[id].lastResult,
              lastDate: Math.max(h.lastDate || 0, history[id].lastDate || 0)
            };
            changed = true;
          }
        }
      }
    }

    if (window.readingApp && typeof window.readingApp.mergeReadingData === 'function') {
      window.readingApp.mergeReadingData(cloudData);
    } else if (Array.isArray(cloudData.customReadings) && cloudData.customReadings.length > 0) {
      try {
        const curCustoms = JSON.parse(localStorage.getItem('jlpt_custom_readings_v1') || '[]');
        const byId = new Map(curCustoms.map(p => [p.id, p]));
        cloudData.customReadings.forEach(p => {
          if (p && p.id && !byId.has(p.id)) byId.set(p.id, p);
        });
        localStorage.setItem('jlpt_custom_readings_v1', JSON.stringify(Array.from(byId.values())));
      } catch (e) {}
    }

    if (cloudData.mistakes) {
      for (const [id, m] of Object.entries(cloudData.mistakes)) {
        // Skip if deleted locally more recently than cloud modification
        const delTime = deletedMistakes[id] || 0;
        const cloudModTime = m.lastModified || m.masteredDate || m.lastWrongDate || 0;
        if (delTime > cloudModTime) continue;

        const hydrated = hydrateMistake(m); if (hydrated && hydrated.passageId && Array.isArray(window.JLPT_READING_DATA) && window.JLPT_READING_DATA.some(p => p && p.id === hydrated.passageId)) { delete hydrated.passagePlain; delete hydrated.passageRuby; delete hydrated.passageTrans; }
        if (!mistakes[id]) {
          mistakes[id] = hydrated;
          changed = true;
        } else {
          const cloudCount = hydrated.count || 1;
          const localCount = mistakes[id].count || 1;
          const localModTime = mistakes[id].lastModified || mistakes[id].masteredDate || mistakes[id].lastWrongDate || 0;

          // If cloud has newer modification (new wrong answer, mastered, unmastered) or higher count
          if (cloudModTime > localModTime || cloudCount > localCount || (hydrated.isMastered && !mistakes[id].isMastered)) {
            const keepExpl = (mistakes[id].explVersion || 0) > (hydrated.explVersion || 0);
            mistakes[id] = {
              ...mistakes[id],
              ...hydrated,
              ...(keepExpl ? {
                qPlain: mistakes[id].qPlain,
                qRuby: mistakes[id].qRuby,
                qTrans: mistakes[id].qTrans,
                options: mistakes[id].options,
                ansJa: mistakes[id].ansJa,
                ansKo: mistakes[id].ansKo,
                expl: mistakes[id].expl,
                explVersion: mistakes[id].explVersion
              } : {})
            };
            changed = true;
          } else if ((hydrated.explVersion || 0) > (mistakes[id].explVersion || 0)) {
            mistakes[id] = {
              ...mistakes[id],
              qPlain: hydrated.qPlain || mistakes[id].qPlain,
              qRuby: hydrated.qRuby || mistakes[id].qRuby,
              qTrans: hydrated.qTrans !== undefined ? hydrated.qTrans : mistakes[id].qTrans,
              options: hydrated.options || mistakes[id].options,
              ansJa: hydrated.ansJa || mistakes[id].ansJa,
              ansKo: hydrated.ansKo !== undefined ? hydrated.ansKo : mistakes[id].ansKo,
              expl: hydrated.expl || mistakes[id].expl,
              explVersion: hydrated.explVersion
            };
            changed = true;
          }
        }
      }
    }

    if (cloudData.bookmarks && Array.isArray(cloudData.bookmarks)) {
      cloudData.bookmarks.forEach(b => {
        if (!bookmarks.has(b)) {
          bookmarks.add(b);
          changed = true;
        }
      });
    }

    if (cloudData.srs) {
      for (const [id, s] of Object.entries(cloudData.srs)) {
        if (!srs[id] || (s.repetitions || 0) > (srs[id].repetitions || 0) || (s.dueDate || 0) > (srs[id].dueDate || 0) || (s.lastReviewed || 0) > (srs[id].lastReviewed || 0) || ((srs[id].dueDate || 0) <= Date.now() && (s.dueDate || 0) > Date.now())) {
          srs[id] = { ...s };
          changed = true;
        }
      }
    }

    if (cloudData.dailyStats) {
      for (const [dt, ds] of Object.entries(cloudData.dailyStats)) {
        if (!dailyStats[dt]) {
          dailyStats[dt] = { ...ds };
          changed = true;
        } else {
          const localSolved = dailyStats[dt].solved || 0;
          const remoteSolved = ds.solved || 0;
          if (remoteSolved > localSolved || (ds.lastUpdated || 0) > (dailyStats[dt].lastUpdated || 0)) {
            dailyStats[dt] = {
              date: dt,
              solved: Math.max(localSolved, remoteSolved),
              correct: Math.max(dailyStats[dt].correct || 0, ds.correct || 0),
              quizSolved: Math.max(dailyStats[dt].quizSolved || 0, ds.quizSolved || 0),
              grammarSolved: Math.max(dailyStats[dt].grammarSolved || 0, ds.grammarSolved || 0),
              readingSolved: Math.max(dailyStats[dt].readingSolved || 0, ds.readingSolved || 0),
              ankiSolved: Math.max(dailyStats[dt].ankiSolved || 0, ds.ankiSolved || 0),
              lastUpdated: Math.max(dailyStats[dt].lastUpdated || 0, ds.lastUpdated || 0)
            };
            changed = true;
          }
        }
      }
    }

    if (window.grammarApp && typeof window.grammarApp.mergeGrammarData === 'function') {
      window.grammarApp.mergeGrammarData(cloudData);
    }

    if (changed) {
      localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(history));
      localStorage.setItem(STORAGE_KEYS.MISTAKES, JSON.stringify(mistakes));
      localStorage.setItem(STORAGE_KEYS.BOOKMARKS, JSON.stringify(Array.from(bookmarks)));
      localStorage.setItem(STORAGE_KEYS.SRS, JSON.stringify(srs));
      localStorage.setItem(STORAGE_KEYS.DAILY_STATS, JSON.stringify(dailyStats));
      updateMistakeBadge();
      updateAnkiBadge();
      if (state.currentTab === 'mistakes') {
        if (state.mistakesSubview === 'quiz') {
          // Do not interrupt user while answering or reading explanation
          if (!ankiState.answered && (!ankiState.currentQueue || ankiState.currentQueue.length === 0)) {
            ankiState.currentQueue = buildAnkiQueue();
            renderAnkiSession();
          }
        } else {
          renderMistakesList();
        }
      }
      // CRITICAL FIX: Do NOT call renderCurrentQuestion() here!
      // Background sync must NEVER reset the active question or wipe the explanation while the user is reading it.
    }
    renderStats();

    // Check if local has mistakes that are completely missing in cloud
    const cloudMistakes = (cloudData && cloudData.mistakes) ? cloudData.mistakes : {};
    const localKeys = Object.keys(mistakes || {});
    const hasUnsyncedMistakes = localKeys.some(id => !cloudMistakes[id] && !deletedMistakes[id]);
    if (hasUnsyncedMistakes && window.JLPT_FIREBASE && typeof window.JLPT_FIREBASE.scheduleCloudUpload === 'function') {
      console.log('[App] Local has mistakes missing in cloud after merge. Triggering upload...');
      window.JLPT_FIREBASE.scheduleCloudUpload(600);
    }
  }

  function recordGrammarMistake(mistakeObj) {
    if (!mistakeObj || !mistakeObj.id) return;
    mistakeObj.lastModified = Date.now();
    mistakes[mistakeObj.id] = mistakeObj;
    saveMistakes();
    updateMistakeBadge();
    syncManager.scheduleSync();
    if (window.JLPT_FIREBASE && window.JLPT_FIREBASE.scheduleCloudUpload) {
      window.JLPT_FIREBASE.scheduleCloudUpload();
    }
  }

  function recordMockMistakes(wrongQuestions) {
    if (!Array.isArray(wrongQuestions) || wrongQuestions.length === 0) return 0;
    let addedCount = 0;
    const now = Date.now();

    wrongQuestions.forEach(q => {
      const userChoiceText = (q.userSelected !== null && q.userSelected !== undefined && q.options && q.options[q.userSelected]) 
        ? (q.options[q.userSelected].text || q.options[q.userSelected].copy || '') 
        : '미응답';

      if (!mistakes[q.id]) {
        mistakes[q.id] = {
          id: q.id,
          level: q.level || 'N1',
          typeCode: q.section || 'grammar',
          typeName: q.sectionName || '모의시험',
          instruction: q.instruction || '',
          qPlain: q.qPlain || '',
          qRuby: q.qRuby || q.qPlain || '',
          qTrans: q.qTrans || '',
          options: (q.options || []).map(o => ({
            marker: o.marker || '',
            copy: o.text || o.copy || '',
            copyNoRuby: o.text || o.copy || '',
            trans: o.trans || '',
            isCorrect: !!o.isCorrect
          })),
          ansJa: q.ansJa || '',
          ansKo: q.ansKo || '',
          expl: q.expl || { main: '' },
          count: 1,
          firstWrongDate: now,
          lastWrongDate: now,
          lastModified: now,
          wrongChoice: userChoiceText,
          isMastered: false,
          isBookmarked: bookmarks.has(q.id),
          source: '모의고사'
        };
        addedCount++;
      } else {
        mistakes[q.id].count = (mistakes[q.id].count || 1) + 1;
        mistakes[q.id].lastWrongDate = now;
        mistakes[q.id].lastModified = now;
        mistakes[q.id].wrongChoice = userChoiceText;
        mistakes[q.id].isMastered = false;
      }

      // SRS enrollment
      if (!srs[q.id]) {
        srs[q.id] = {
          id: q.id,
          level: q.level || 'N1',
          repetitions: 0,
          interval: 1,
          easeFactor: 2.5,
          dueDate: now + 86400000,
          lastReviewed: now,
          state: 'learning',
          lapses: 1
        };
      } else {
        srs[q.id].repetitions = 0;
        srs[q.id].interval = 1;
        srs[q.id].dueDate = now + 86400000;
        srs[q.id].lastReviewed = now;
        srs[q.id].lapses = (srs[q.id].lapses || 0) + 1;
      }
    });

    saveMistakes();
    saveSrs();
    updateMistakeBadge();
    updateAnkiBadge();
    return addedCount;
  }


  // --- External Mistakes Import (Nihonez / Bookmarklet / Clipboard / File) ---
  function importExternalMistakes(rawInput, sourceName = '외부 연동') {
    let items = [];
    if (typeof rawInput === 'string') {
      try {
        const parsed = JSON.parse(rawInput.trim());
        if (Array.isArray(parsed)) items = parsed;
        else if (parsed.items && Array.isArray(parsed.items)) items = parsed.items;
        else if (parsed.mistakes && typeof parsed.mistakes === 'object') items = Object.values(parsed.mistakes);
        else items = [parsed];
      } catch (e) {
        showToast('⚠️ JSON 형식이 올바르지 않습니다. 데이터를 확인해 주세요.');
        return 0;
      }
    } else if (Array.isArray(rawInput)) {
      items = rawInput;
    } else if (rawInput && typeof rawInput === 'object') {
      if (rawInput.items && Array.isArray(rawInput.items)) items = rawInput.items;
      else if (rawInput.mistakes && typeof rawInput.mistakes === 'object') items = Object.values(rawInput.mistakes);
      else items = [rawInput];
    }

    if (!items || items.length === 0) {
      showToast('⚠️ 가져올 오답 문제가 없습니다.');
      return 0;
    }

    // Expand any full-passage objects ({ passagePlain, questions: [...] }) dropped into Mistake Import
    const expandedItems = [];
    items.forEach((rawIt) => {
      if (rawIt && rawIt.passagePlain && Array.isArray(rawIt.questions) && rawIt.questions.length > 0 && !rawIt.qPlain) {
        rawIt.questions.forEach((subQ, sIdx) => {
          expandedItems.push({
            id: subQ.qId || `${rawIt.id || 'NH-READ'}-Q${sIdx + 1}`,
            level: rawIt.level || 'N1',
            typeCode: rawIt.typeCode ? `reading_${String(rawIt.typeCode).replace(/^reading_/, '')}` : 'reading_short',
            typeName: rawIt.typeName ? (String(rawIt.typeName).startsWith('독해') ? rawIt.typeName : `독해 - ${rawIt.typeName}`) : '독해 - 단문 독해',
            isReadingQuestion: true,
            passageId: rawIt.id || '',
            passageTitle: rawIt.title || rawIt.passageTitle || '',
            passagePlain: rawIt.passagePlain,
            passageRuby: rawIt.passageRuby || rawIt.passagePlain,
            passageTrans: rawIt.passageTrans || '',
            qPlain: subQ.instruction || subQ.qPlain || `問${sIdx + 1}`,
            qTrans: subQ.instructionTrans || subQ.qTrans || '',
            options: (subQ.options || []).map((o, oi) => ({
              marker: o.marker || ['①', '②', '③', '④'][oi] || `(${oi + 1})`,
              copy: o.text || o.copy || '',
              copyNoRuby: o.copyNoRuby || o.text || o.copy || '',
              trans: o.trans || '',
              isCorrect: !!o.isCorrect
            })),
            evidenceText: subQ.evidenceText || '',
            expl: subQ.expl || { main: '독해 오답 복습' },
            source: rawIt.source || sourceName
          });
        });
      } else if (rawIt) {
        expandedItems.push(rawIt);
      }
    });
    items = expandedItems;

    const classifyImportedReading = (passageTxt, qTxt, rawItem) => {
      const explicitCode = String(rawItem.typeCode || '').replace(/^reading_/, '');
      if (['grammar_text', 'short', 'medium', 'long', 'integrated', 'argument', 'info_retrieval'].includes(explicitCode) && !(explicitCode === 'short' && rawItem.typeName === '독해 - Nihonez 기출')) {
        const mapNames = { grammar_text: '글의 문법', short: '단문 독해', medium: '중문 독해', long: '장문 독해', integrated: '통합 이해', argument: '주장 이해', info_retrieval: '정보 검색' };
        return { code: explicitCode, name: mapNames[explicitCode] };
      }
      const isMondai7 = /^\[?\s*\d{2}\s*\]?$/.test(qTxt) || /\[\s*\d{2}\s*\]|（\s*\d{2}\s*）/.test(passageTxt);
      if (isMondai7) return { code: 'grammar_text', name: '글의 문법' };
      if ((/\[A\]|【A】|^A\s*\n/m.test(passageTxt) && /\[B\]|【B】|\nB\s*\n/m.test(passageTxt)) || /AとB|ＡとＢ/.test(qTxt)) {
        return { code: 'integrated', name: '통합 이해' };
      }
      const infoHits = ['日時', '会場', '料金', '応募', '申込', '受付', '対象', '定員', '問い合わせ', '無料'].filter(kw => passageTxt.includes(kw)).length;
      if (passageTxt.includes(' | ') || infoHits >= 3) return { code: 'info_retrieval', name: '정보 검색' };
      if (passageTxt.length >= 650 && /最も言いたい|主張/.test(qTxt)) return { code: 'argument', name: '주장 이해' };
      if (passageTxt.length >= 750) return { code: 'long', name: '장문 독해' };
      if (passageTxt.length >= 380) return { code: 'medium', name: '중문 독해' };
      return { code: 'short', name: '단문 독해' };
    };

    const now = Date.now();
    let addedCount = 0;
    let newReadingPassagesCount = 0;

    items.forEach((item, idx) => {
      if (!item.qPlain && !item.questionText && !item.content) return;
      let qPlain = (item.qPlain || item.questionText || item.content || '').trim();
      const level = (item.level || 'N1').toUpperCase();
      const id = item.id || `NH-${level}-${now}-${idx + 1}`;

      const prev = mistakes[id];
      const prevCount = prev ? (prev.count || 1) : 0;

      let options = item.options || [];
      if (Array.isArray(item.choices) && options.length === 0) {
        options = item.choices.map((c, cIdx) => ({
          marker: ['①','②','③','④'][cIdx] || `(${cIdx+1})`,
          copy: typeof c === 'string' ? c : (c.text || c.copy || ''),
          copyNoRuby: typeof c === 'string' ? c : (c.text || c.copy || ''),
          trans: c.translation || '',
          isCorrect: !!c.isCorrect
        }));
      }

      const staticReading = findReadingQuestionById(id);
      let customPassageId = item.passageId || (staticReading ? staticReading.passageId : '');
      let rawPassagePlain = String(item.passagePlain || item.passage || item.passageText || item.reading_passage || item.readingPassage || item.group_passage || item.context || item.article || '').trim();

      // Auto-split if passage + trailing question were pasted together inside qPlain
      if (!staticReading && !rawPassagePlain && qPlain.length >= 150 && qPlain.includes('\n')) {
        const paras = qPlain.split(/\n\s*\n/).map(s => s.trim()).filter(Boolean);
        if (paras.length >= 2) {
          const lastPara = paras[paras.length - 1];
          if (lastPara.length <= 120 && (/か。|か$|どれか|選びなさい|選んでください|^問\s*\d+|^\d{2}\s/.test(lastPara))) {
            rawPassagePlain = paras.slice(0, -1).join('\n\n');
            qPlain = lastPara;
          }
        }
      }

      // Clean Nihonez leading question number prefix like '46\nこの文章...' while keeping Mondai 7 bare '41'
      if (/^\d{2}\s*\n+[\s\S]+/.test(qPlain)) {
        qPlain = qPlain.replace(/^(\d{2})\s*\n+/, '問$1 ');
      }

      // Skip audio-only listening questions that have no passage/script or only a bare question number
      const isBareListeningNum = /^(\d+|\d+番|\d*質問\d+)$/.test(qPlain);
      const hasBlankOptions = options.length > 0 && options.every(o => !String(o.copy || o.text || '').trim());
      if (!staticReading && !rawPassagePlain && (item.isListening || /청해|聴解/i.test(item.typeName || '') || isBareListeningNum || hasBlankOptions)) {
        return;
      }

      const correctOpt = options.find(o => o.isCorrect);
      const ansJa = item.ansJa || (correctOpt ? correctOpt.copy : '') || qPlain;
      const ansKo = item.ansKo || item.qTrans || item.translation || '';

      if (!staticReading && rawPassagePlain.length >= 45) {
        let existingCustoms = [];
        try {
          existingCustoms = JSON.parse(localStorage.getItem('jlpt_custom_readings_v1') || '[]');
        } catch (e) {}
        const allKnown = getAllReadingPassagesForApp();
        let matchedPassage = allKnown.find(p => p && p.passagePlain && p.passagePlain.trim() === rawPassagePlain);
        const rType = classifyImportedReading(rawPassagePlain, qPlain, item);
        const formattedInst = rType.code === 'grammar_text' && /^\d{2}$/.test(qPlain)
          ? `[ ${qPlain} ] に入る最もよいものを一つ選んでください。`
          : qPlain;
        const subQObj = {
          qId: id,
          qNum: 1,
          instruction: formattedInst,
          instructionTrans: item.qTrans || item.translation || '',
          options: (options.length > 0 ? options : [
            { marker: '①', copy: ansJa, isCorrect: true },
            { marker: '②', copy: item.wrongChoice || '오답 선택지', isCorrect: false }
          ]).map((o, oi) => ({
            marker: o.marker || ['①', '②', '③', '④'][oi] || `(${oi + 1})`,
            text: o.copy || o.text || '',
            trans: o.trans || '',
            isCorrect: !!o.isCorrect
          })),
          ansJa,
          ansKo,
          evidenceText: item.evidenceText || '',
          expl: item.expl && item.expl.main ? item.expl : { main: (typeof item.expl === 'string' ? item.expl : (item.explanation || '독해 오답 복습')) }
        };
        if (!matchedPassage) {
          customPassageId = customPassageId || `NH-CUSTOM-${now}-${idx + 1}`;
          const snippetTitle = rawPassagePlain.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').slice(0, 24);
          const newPassage = {
            id: customPassageId,
            level,
            typeCode: rType.code,
            typeName: rType.name,
            title: item.passageTitle || `[기출 오답] ${snippetTitle}…`,
            source: item.source && item.source !== 'nihonez' ? item.source : `${sourceName} (${new Date(now).toLocaleDateString('ko-KR')})`,
            wordCount: rawPassagePlain.length,
            estimatedMinutes: Math.max(2, Math.round(rawPassagePlain.length / 110)),
            passagePlain: rawPassagePlain,
            passageRuby: item.passageRuby || rawPassagePlain,
            passageTrans: item.passageTrans || '',
            vocabList: Array.isArray(item.vocabList) ? item.vocabList : [],
            grammarNotes: Array.isArray(item.grammarNotes) ? item.grammarNotes : [],
            questions: [subQObj]
          };
          if (window.readingApp && typeof window.readingApp.addNewPassages === 'function') {
            window.readingApp.addNewPassages([newPassage]);
          } else {
            existingCustoms.push(newPassage);
            localStorage.setItem('jlpt_custom_readings_v1', JSON.stringify(existingCustoms));
          }
          newReadingPassagesCount++;
        } else {
          customPassageId = matchedPassage.id;
          if (!matchedPassage.questions.some(q => q.qId === id) && !window.JLPT_READING_DATA?.some(sp => sp.id === matchedPassage.id)) {
            subQObj.qNum = matchedPassage.questions.length + 1;
            matchedPassage.questions.push(subQObj);
            if (window.readingApp && typeof window.readingApp.addNewPassages === 'function') {
              window.readingApp.addNewPassages([matchedPassage]);
            } else {
              const updatedCustoms = existingCustoms.map(cp => cp.id === matchedPassage.id ? matchedPassage : cp);
              localStorage.setItem('jlpt_custom_readings_v1', JSON.stringify(updatedCustoms));
            }
          }
        }
      }

      const resolvedReading = findReadingQuestionById(id);
      const mistakeObj = resolvedReading ? {
        ...resolvedReading,
        id,
        wrongChoice: item.wrongChoice || (prev ? prev.wrongChoice : ''),
        count: prevCount + 1,
        firstWrongDate: prev ? (prev.firstWrongDate || now) : now,
        lastWrongDate: now,
        lastModified: now,
        isMastered: false,
        isBookmarked: prev ? !!prev.isBookmarked : false,
        source: item.source || sourceName
      } : {
        id,
        level,
        typeCode: item.typeCode || 'external',
        typeName: item.typeName || (sourceName === 'nihonez' ? 'Nihonez 오답' : '외부 오답'),
        instruction: item.instruction || '빈칸에 들어갈 가장 알맞은 표현을 고르세요.',
        qPlain,
        qRuby: item.qRuby || qPlain,
        qTrans: item.qTrans || item.translation || '',
        options: options.length > 0 ? options : [
          { marker: '①', copy: ansJa, isCorrect: true },
          { marker: '②', copy: item.wrongChoice || '오답 선택지', isCorrect: false }
        ],
        wrongChoice: item.wrongChoice || (prev ? prev.wrongChoice : ''),
        ansJa,
        ansKo,
        expl: item.expl && item.expl.main ? item.expl : { main: (typeof item.expl === 'string' ? item.expl : (item.explanation || '외부 오답 복습 문제')) },
        count: prevCount + 1,
        firstWrongDate: prev ? (prev.firstWrongDate || now) : now,
        lastWrongDate: now,
        lastModified: now,
        isMastered: false,
        isBookmarked: prev ? !!prev.isBookmarked : false,
        source: item.source || sourceName
      };

      mistakes[id] = mistakeObj;

      // Enroll into SRS
      const curSrs = srs[id] || {
        id,
        level,
        repetitions: 0,
        interval: 1,
        easeFactor: 2.5,
        state: 'learning',
        lapses: 0
      };
      srs[id] = calculateNextSrs(curSrs, 'again');

      // Record in history
      const curHist = history[id] || { solved: 0, correct: 0 };
      history[id] = {
        solved: (curHist.solved || 0) + 1,
        correct: curHist.correct || 0,
        lastResult: false,
        lastDate: now
      };

      addedCount++;
    });

    if (addedCount > 0) {
      window.__HAS_UNSAVED_LOCAL_CHANGES__ = true;
      saveMistakes();
      saveSrs();
      saveHistory();
      recordDailyActivity({ category: 'quiz', isCorrect: false, count: addedCount });
      updateMistakeBadge();
      updateAnkiBadge();
      renderStats();

      if (state.currentTab === 'mistakes') {
        if (state.mistakesSubview === 'quiz') {
          ankiState.currentQueue = buildAnkiQueue();
          renderAnkiSession();
        } else {
          renderMistakesList();
        }
      }

      showToast(newReadingPassagesCount > 0 ? `🎉 [${sourceName}] 오답 ${addedCount}개 등록 완료! (📖 독해 지문 ${newReadingPassagesCount}개 독해 리스트 자동 추가)` : `🎉 [${sourceName}] ${addedCount}개의 오답 문제가 오답노트 & 안키 덱에 등록되었습니다!`);

      // Immediately trigger Firebase upload if logged in, or prompt login
      if (window.JLPT_FIREBASE) {
        if (window.JLPT_FIREBASE.getCurrentUser && window.JLPT_FIREBASE.getCurrentUser()) {
          console.log('[Import] User is logged in. Uploading imported mistakes to cloud...');
          window.JLPT_FIREBASE.scheduleCloudUpload(150);
        } else {
          setTimeout(() => {
            if (window.JLPT_FIREBASE && (!window.JLPT_FIREBASE.getCurrentUser || !window.JLPT_FIREBASE.getCurrentUser())) {
              showToast('ℹ️ 모바일 기기와 동기화하려면 우측 상단의 [구글 로그인] 버튼을 눌러주세요.', 4500);
            }
          }, 1500);
        }
      }
    }

    return addedCount;
  }

  
  // URL Hash Auto-Import Handler (for GitHub Pages & cross-tab bookmarklet sync)
  function checkUrlHashImport() {
    if (!window.location.hash || !window.location.hash.includes('import-mistakes=')) return;
    try {
      const raw = window.location.hash.split('import-mistakes=')[1];
      if (raw) {
        const decoded = decodeURIComponent(raw);
        const parsed = JSON.parse(decoded);
        setTimeout(() => {
          importExternalMistakes(parsed, 'Nihonez 원클릭 연동');
          try {
            window.history.replaceState(null, document.title, window.location.pathname + window.location.search);
          } catch (e) {}
        }, 300);
      }
    } catch (e) {
      console.warn('[Hash Import] Failed to parse URL hash data:', e);
    }
  }

    const NIHONEZ_BOOKMARKLET_CODE = "javascript:(function(){try { var l = []; var n = Date.now(); var dL = 'N1'; var bT = document.body ? document.body.innerText : ''; var u = window.location.href; var m = u.match(/n([1-5])/i) || bT.match(/JLPT\\s*N([1-5])/i) || document.title.match(/N([1-5])/i); if (m) dL = 'N' + m[1].toUpperCase(); var cleanOpt = function(s){ return String(s || '').replace(/^(?:[①②③④⑤]|[\\(\\[]?[1-4][\\)\\]\\.\\:\\s])\\s*/, '').trim(); }; var isQuestNode = function(el){ if (!el || !el.tagName) return false; if (el.id && /^(question-|q-)/i.test(el.id)) return true; var cls = String(el.className || ''); return /(question-container|question-card|test-question|question-item|quiz-question)/i.test(cls); }; var extractNodeText = function(el){ if (!el) return ''; var clone = el.cloneNode(true); Array.from(clone.querySelectorAll('.explanation, .explanation-content, .answer-choice, .choice-item, .question-container, [id^=\"question-\"], script, style, button, audio')).forEach(function(x){ x.remove(); }); Array.from(clone.querySelectorAll('u')).forEach(function(uEl){ uEl.textContent = '<u>' + uEl.textContent + '</u>'; }); Array.from(clone.querySelectorAll('tr')).forEach(function(tr){ var cells = Array.from(tr.querySelectorAll('th, td')).map(function(c){ return c.innerText.trim(); }).filter(Boolean); if (cells.length > 1) tr.textContent = cells.join(' | ') + '\\n'; }); return (clone.innerText || '').replace(/\\n{3,}/g, '\\n\\n').trim(); }; var isValidPassageText = function(txt, qTxt){ if (!txt || txt.length < 50) return false; if (txt === qTxt) return false; if (/^問題\\s*\\d+[^\\n]*$/.test(txt)) return false; return /[\\u3040-\\u30FF\\u4E00-\\u9FAF]/.test(txt); }; var findPass = function(qEl, r, qTxt){ var pTxt = ''; var pTit = ''; if (r) { var candR = r.passage || r.reading_passage || r.group_passage || r.context_text || r.context || r.parent_content || r.mondai_text || ''; if (candR) pTxt = String(candR).replace(/<[^>]+>/g, function(tag){ return /^<\\/?u>$/i.test(tag) ? tag : ' '; }).trim(); var candT = r.passage_title || r.mondai_title || r.section_title || ''; if (candT) pTit = String(candT).trim(); } if (!isValidPassageText(pTxt, qTxt)) pTxt = ''; if (!pTxt && qEl) { var prev = qEl.previousElementSibling; var steps = 0; while (prev && steps < 15) { if (!isQuestNode(prev)) { var subP = prev.querySelector ? prev.querySelector('.reading-passage, .passage-content, .passage-box, .mondai-passage, .group-passage, [class*=\"passage\"]:not([class*=\"title\"]), [class*=\"reading-text\"]') : null; var cand = extractNodeText(subP || prev); if (isValidPassageText(cand, qTxt)) { pTxt = cand; break; } } prev = prev.previousElementSibling; steps++; } var anc = qEl.parentElement; var depth = 0; while (!pTxt && anc && anc !== document.body && depth < 5) { var qCountInAnc = anc.querySelectorAll('.question-container, [id^=\"question-\"]').length; if (qCountInAnc > 15) break; var explicitEls = Array.from(anc.querySelectorAll('.reading-passage, .passage-content, .passage-box, .mondai-passage, .question-passage, .group-passage, .passage, [class*=\"passage-text\"], [class*=\"reading-text\"], [class*=\"context\"]')).filter(function(x){ return !x.closest('.question-container, [id^=\"question-\"]'); }); for (var ei = 0; ei < explicitEls.length; ei++) { var eTxt = extractNodeText(explicitEls[ei]); if (isValidPassageText(eTxt, qTxt)) { pTxt = eTxt; break; } } if (!pTxt) { var kids = Array.from(anc.children || []); for (var ki = 0; ki < kids.length; ki++) { var kid = kids[ki]; if (kid === qEl || kid.contains(qEl)) break; if (isQuestNode(kid)) continue; var kTxt = extractNodeText(kid); if (isValidPassageText(kTxt, qTxt)) { pTxt = kTxt; break; } } } if (!pTit) { var gtEl = anc.querySelector('.mondai-title, .passage-title, .section-title, h2, h3'); if (gtEl && !gtEl.closest('.question-container, [id^=\"question-\"]') && gtEl.innerText.trim().length < 80) { pTit = gtEl.innerText.trim(); } } anc = anc.parentElement; depth++; } } return { text: pTxt, title: pTit }; }; if (window.testResults && typeof window.testResults === 'object') { var tR = window.testResults; for (var qId in tR) { if (!tR.hasOwnProperty(qId)) continue; var r = tR[qId]; if (r && !r.is_correct) { var qEl = document.getElementById('question-' + qId) || document.getElementById('q-' + qId); var qText = ''; var opts = []; var wC = ''; var cC = ''; if (qEl) { var qCEl = qEl.querySelector('.question-content, .question-text, .passage-text, .question, h3, h4'); qText = qCEl ? qCEl.innerText.trim() : ''; var cEls = Array.from(qEl.querySelectorAll('.answer-choice, .choice-item, li')); cEls.forEach(function (cEl, ci) { var cTxt = cleanOpt(cEl.innerText); var isCorr = (r.correct_answer && parseInt(r.correct_answer, 10) === (ci + 1)) || cEl.classList.contains('correct-answer'); var isUser = (r.user_answer && parseInt(r.user_answer, 10) === (ci + 1)) || cEl.classList.contains('checked-answer'); if (isCorr) cC = cTxt; if (isUser && !isCorr) wC = cTxt; opts.push({ marker: ['①', '②', '③', '④'][ci] || ('(' + (ci + 1) + ')'), copy: cTxt, copyNoRuby: cTxt, trans: '', isCorrect: isCorr }); }); } if (!qText) qText = 'Nihonez 문제 #' + qId; var passInfo = findPass(qEl, r, qText); var isListening = Boolean((r && (r.audio || r.audio_url || r.listening_script)) || (qEl && qEl.querySelector('audio'))); if (isListening && !passInfo.text && !(r && r.listening_script)) continue; var exTxt = r.explaination || (r.explanation ? (r.explanation.main || r.explanation) : '') || ''; var trTxt = r.listening_script_translation || ''; l.push({ id: 'NH-' + dL + '-' + qId, level: dL, typeCode: passInfo.text ? 'reading_short' : 'external', typeName: passInfo.text ? '독해 - Nihonez 기출' : (isListening ? 'Nihonez 청해 오답' : 'Nihonez 오답'), isReadingQuestion: Boolean(passInfo.text), passagePlain: passInfo.text || '', passageTitle: passInfo.title || '', instruction: passInfo.text ? '다음 지문을 읽고 물음에 답하세요.' : '빈칸에 들어갈 가장 알맞은 표현을 고르세요.', qPlain: qText, qRuby: qText, qTrans: trTxt, options: opts.length > 0 ? opts : [ { marker: '①', copy: cC || '정답', isCorrect: true }, { marker: '②', copy: wC || '오답', isCorrect: false } ], wrongChoice: wC, ansJa: cC || qText, ansKo: trTxt, expl: { main: exTxt || 'Nihonez 오답 복습' }, source: 'nihonez' }); } } } if (l.length === 0) { var wrongEls = Array.from(document.querySelectorAll('.question-container.answer-wrong, .question-container.incorrect, .answer-wrong, .test-question.wrong, .question-card.wrong')); if (wrongEls.length === 0) { var allC = Array.from(document.querySelectorAll('.question-container, .test-question, [id^=question-]')); wrongEls = allC.filter(function (el) { return el.querySelector('.checked-answer:not(.correct-answer), .answer-choice.wrong, .wrong-answer, .user-answer-wrong, .text-danger'); }); } wrongEls.forEach(function (el, idx) { var qTE = el.querySelector('.question-content, .question-text, .passage-text, .question, h3, h4'); var qP = qTE ? qTE.innerText.trim() : (el.innerText.split('\\n')[0] || ('문제 ' + (idx + 1))); if (!qP || qP.length < 1) return; var oEls = Array.from(el.querySelectorAll('.answer-choice, .choice-item, .option, li')); var opts = []; var wC = ''; var cC = ''; oEls.forEach(function (optEl, oi) { var mk = ['①', '②', '③', '④'][oi] || ('(' + (oi + 1) + ')'); var oTxt = cleanOpt(optEl.innerText); var isCorr = optEl.classList.contains('correct') || optEl.classList.contains('correct-answer') || optEl.classList.contains('is-correct'); var isChk = optEl.classList.contains('checked') || optEl.classList.contains('checked-answer') || optEl.classList.contains('selected') || !!optEl.querySelector('input:checked'); if (isCorr) cC = oTxt; if (isChk && !isCorr) wC = oTxt; opts.push({ marker: mk, copy: oTxt, copyNoRuby: oTxt, trans: '', isCorrect: isCorr }); }); var passInfo = findPass(el, null, qP); var isListening = Boolean(el.querySelector('audio')); if (isListening && !passInfo.text) return; var exEl = el.querySelector('.explanation, .explanation-content, .expl-text, .solution'); var exT = exEl ? exEl.innerText.trim() : ''; var trEl = el.querySelector('.passage-translation, .question-translation, .translation, .trans-ko'); var trT = trEl ? trEl.innerText.trim() : ''; var qId = el.id ? el.id.replace('question-', '') : (n + '-' + (idx + 1)); l.push({ id: 'NH-' + dL + '-' + qId, level: dL, typeCode: passInfo.text ? 'reading_short' : 'external', typeName: passInfo.text ? '독해 - Nihonez 기출' : (isListening ? 'Nihonez 청해 오답' : 'Nihonez 오답'), isReadingQuestion: Boolean(passInfo.text), passagePlain: passInfo.text || '', passageTitle: passInfo.title || '', instruction: passInfo.text ? '다음 지문을 읽고 물음에 답하세요.' : '빈칸에 들어갈 가장 알맞은 표현을 고르세요.', qPlain: qP, qRuby: qP, qTrans: trT, options: opts.length > 0 ? opts : [ { marker: '①', copy: cC || '정답', isCorrect: true }, { marker: '②', copy: wC || '오답', isCorrect: false } ], wrongChoice: wC, ansJa: cC || qP, ansKo: trT, expl: { main: exT || 'Nihonez 오답 복습' }, source: 'nihonez' }); }); } if (l.length === 0 && document.querySelector('.attempt-card, [data-review-category]')) { alert('📌 현재 페이지는 오답 목록 요약 대시보드입니다.\\n\\n각 시험 카드의 [Review wrong answers] 또는 [View full results]를 눌러 오답 상세 화면이 열리면 이 북마크를 다시 클릭해 주세요!'); return; } if (l.length === 0) { alert('⚠️ 현재 화면에서 틀린 문제를 찾지 못했습니다.\\n\\n시험 제출 후 결과 화면(채점 결과/오답 풀이)에서 클릭해 주세요.'); return; } var jS = JSON.stringify(l); if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(jS); } try { fetch('http://localhost:3000/api/import-mistakes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: l }) }).catch(function () {}); } catch (e) {} var tU = 'https://chanchan9741-hash.github.io/JLPT/index.html#import-mistakes=' + encodeURIComponent(jS); var win = window.open(tU, 'jlpt_master_tab'); if (win) { win.focus(); } else { alert('🎉 ' + l.length + '개의 오답을 추출하여 클립보드에 복사했습니다!\\n\\nJLPT Master 탭으로 이동하세요.'); } } catch (err) { alert('북마클릿 실행 오류: ' + err.message); }})();";
  function setupExternalImportModal() {
    const modal = document.getElementById('modal-external-import');
    const btnOpen = document.getElementById('btn-import-external');
    const btnClose = document.getElementById('btn-close-external-import');
    const btnCloseFooter = document.getElementById('btn-close-external-import-footer');
    if (!modal) return;

    if (btnOpen) {
      btnOpen.addEventListener('click', () => {
        modal.classList.remove('hidden');
      });
    }

    const closeModal = () => modal.classList.add('hidden');
    if (btnClose) btnClose.addEventListener('click', closeModal);
    if (btnCloseFooter) btnCloseFooter.addEventListener('click', closeModal);

    // Tab buttons
    modal.querySelectorAll('.import-tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        modal.querySelectorAll('.import-tab-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        const targetTab = btn.dataset.importTab;
        modal.querySelectorAll('.import-tab-content').forEach(c => c.classList.add('hidden'));
        const targetEl = document.getElementById(`import-tab-${targetTab}`);
        if (targetEl) targetEl.classList.remove('hidden');
      });
    });

    // Copy Bookmarklet code button
        const btnCopyBookmarklet = document.getElementById('btn-copy-bookmarklet-code');
    const linkBookmarklet = document.getElementById('link-bookmarklet');
    if (linkBookmarklet) {
      linkBookmarklet.setAttribute('href', NIHONEZ_BOOKMARKLET_CODE);
    }
    const textareaBookmarklet = document.getElementById('textarea-bookmarklet-code');
    if (textareaBookmarklet) {
      textareaBookmarklet.value = NIHONEZ_BOOKMARKLET_CODE;
    }
    if (btnCopyBookmarklet) {
      btnCopyBookmarklet.addEventListener('click', () => {
        if (textareaBookmarklet) {
          textareaBookmarklet.select();
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(NIHONEZ_BOOKMARKLET_CODE).then(() => {
            showToast('📋 북마클릿 코드가 클립보드에 복사되었습니다! 브라우저 북마크에 등록하세요.');
          });
        } else {
          prompt('아래 북마클릿 코드를 복사하세요:', NIHONEZ_BOOKMARKLET_CODE);
        }
      });
    }

    // Read Clipboard button
    const btnReadClipboard = document.getElementById('btn-read-clipboard-mistakes');
    if (btnReadClipboard) {
      btnReadClipboard.addEventListener('click', async () => {
        try {
          if (!navigator.clipboard || !navigator.clipboard.readText) {
            showToast('⚠️ 브라우저 보안으로 클립보드 자동 읽기가 제한되었습니다. 아래 텍스트 창에 직접 붙여넣어 주세요.');
            return;
          }
          const text = await navigator.clipboard.readText();
          if (!text || !text.trim()) {
            showToast('⚠️ 클립보드가 비어있습니다. Nihonez에서 북마클릿을 먼저 실행해 주세요.');
            return;
          }
          const count = importExternalMistakes(text, '클립보드');
          if (count > 0) {
            closeModal();
          }
        } catch (err) {
          console.warn('Clipboard read error:', err);
          showToast('⚠️ 클립보드 접근 권한이 없습니다. 아래 텍스트 상자에 Ctrl+V로 붙여넣어 주세요.');
        }
      });
    }

    // Submit Pasted JSON Textarea
    const btnSubmitPasted = document.getElementById('btn-submit-pasted-mistakes');
    const textareaJson = document.getElementById('textarea-external-json');
    if (btnSubmitPasted && textareaJson) {
      btnSubmitPasted.addEventListener('click', () => {
        const val = textareaJson.value.trim();
        if (!val) {
          showToast('⚠️ 붙여넣은 텍스트가 없습니다.');
          return;
        }
        const count = importExternalMistakes(val, '직접 입력');
        if (count > 0) {
          textareaJson.value = '';
          closeModal();
        }
      });
    }

    // Dropzone for files
    const dropzone = document.getElementById('dropzone-mistakes');
    const fileInput = document.getElementById('input-external-mistakes-file');

    if (dropzone && fileInput) {
      dropzone.addEventListener('click', () => fileInput.click());

      dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.classList.add('dragover');
      });

      dropzone.addEventListener('dragleave', () => {
        dropzone.classList.remove('dragover');
      });

      dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropzone.classList.remove('dragover');
        const files = e.dataTransfer.files;
        if (files && files.length > 0) {
          handleFileImport(files[0]);
        }
      });

      fileInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files.length > 0) {
          handleFileImport(e.target.files[0]);
        }
      });

      function handleFileImport(file) {
        const reader = new FileReader();
        reader.onload = (event) => {
          try {
            const count = importExternalMistakes(event.target.result, file.name);
            if (count > 0) closeModal();
          } catch (err) {
            showToast('⚠️ 파일 내용을 읽는 중 오류가 발생했습니다.');
          }
        };
        reader.readAsText(file);
      }
    }
  }

  // Expose global app object for inline handlers
  window.app = {
    init,
    switchTab,
    nextQuestion,
    prevQuestion,
    handleOptionSelect,
    mergeExternalData,
    recordGrammarMistake,
    importExternalMistakes,
    setMistakesSubview,
    startAnkiSingleCard: (id) => {
      ankiState.currentQueue = [id];
      ankiState.queueIndex = 0;
      state.mistakesSubview = 'quiz';
      state.currentTab = 'mistakes';
      document.querySelectorAll('.nav-tab').forEach(tab => {
        tab.classList.toggle('active', tab.dataset.tab === 'mistakes');
        tab.setAttribute('aria-selected', tab.dataset.tab === 'mistakes');
      });
      document.querySelectorAll('.tab-view').forEach(view => {
        view.classList.toggle('active', view.id === 'view-mistakes');
      });
      updateAnkiBadge();
      updateMistakeBadge();
      setMistakesSubview('quiz', true);
    },
    resetAnkiCard: (id) => {
      if (srs[id]) {
        srs[id].repetitions = 0;
        srs[id].interval = 1;
        srs[id].dueDate = Date.now();
        srs[id].state = 'learning';
        saveSrs();
        renderAnkiSchedule();
        showToast('간격이 1일(내일 복습)로 초기화되었습니다.');
      }
    },
    getAppData: () => {
      let grammarHistory = {};
      let grammarBookmarks = [];
      let customReadings = [];
      let readingAnswers = {};
      if (window.grammarApp && typeof window.grammarApp.getGrammarData === 'function') {
        const gData = window.grammarApp.getGrammarData();
        grammarHistory = gData.grammarHistory;
        grammarBookmarks = gData.grammarBookmarks;
      } else {
        try {
          grammarHistory = JSON.parse(localStorage.getItem('jlpt_grammar_history_v1') || '{}');
          grammarBookmarks = JSON.parse(localStorage.getItem('jlpt_grammar_bookmarks_v1') || '[]');
        } catch (e) {}
      }
      if (window.readingApp && typeof window.readingApp.getReadingSyncData === 'function') {
        const rData = window.readingApp.getReadingSyncData();
        customReadings = rData.customReadings || [];
        readingAnswers = rData.readingAnswers || {};
      } else {
        try {
          customReadings = JSON.parse(localStorage.getItem('jlpt_custom_readings_v1') || '[]');
          readingAnswers = JSON.parse(localStorage.getItem('jlpt_reading_answers_v1') || '{}');
        } catch (e) {}
      }
      return {
        mistakes,
        history,
        bookmarks: Array.from(bookmarks),
        srs,
        dailyStats,
        grammarHistory,
        grammarBookmarks,
        customReadings,
        readingAnswers,
        clientTimestamp: Date.now()
      };
    },
    renderStats,
    playCorrectSound: () => sound.playCorrect(),
    playWrongSound: () => sound.playWrong(),
    showToast,
    recordMockMistakes,
    recordMistakeDeletion,
    getDeletedMistakes,
    recordReadingMistake: (item) => {
      const now = Date.now();
      if (!mistakes[item.id]) {
        mistakes[item.id] = {
          ...item,
          count: 1,
          firstWrongDate: now,
          lastWrongDate: now,
          lastModified: now,
          isMastered: false,
          isBookmarked: false
        };
      } else {
        mistakes[item.id].count++;
        mistakes[item.id].lastWrongDate = now;
        mistakes[item.id].lastModified = now;
        mistakes[item.id].isMastered = false;
      }
      saveMistakes();

      const curSrs = srs[item.id] || {
        id: item.id,
        level: item.level || 'N1',
        repetitions: 0,
        interval: 1,
        easeFactor: 2.5,
        state: 'learning',
        lapses: 0
      };
      srs[item.id] = calculateNextSrs(curSrs, 'again');
      saveSrs();
      updateMistakeBadge();
      updateAnkiBadge();
      syncManager.scheduleSync();
      if (window.JLPT_FIREBASE && window.JLPT_FIREBASE.scheduleCloudUpload) {
        window.JLPT_FIREBASE.scheduleCloudUpload();
      }

      showToast('⚠️ 독해 오답노트 & 안키 복습 덱에 자동 등록되었습니다.');
    }
  };

  // Launch when DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
