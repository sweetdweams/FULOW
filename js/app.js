/* Webseite version = 1.2.16.1-b */
import { FIREBASE_CONFIG, isFirebaseConfigured } from './firebase-config.js';

const { page } = document.body.dataset;
const ROOT = page === 'home' ? '' : '../';
const DATA = {
  predictions: `${ROOT}data/predictions.json`,
  comparisons: `${ROOT}data/comparisons.json`,
  teams: `${ROOT}data/teams.json`,
  ratings: `${ROOT}data/ratings.json`,
  performance: `${ROOT}data/performance.json`,
  performanceHistory: `${ROOT}data/performance_history.json`,
  ratingHistory: `${ROOT}data/rating_history.json`,
  predictionHistory: `${ROOT}data/prediction_history.json`,
  teamSustainability: `${ROOT}data/team_sustainability.json`
};

const cache = {};
let matchDateOverrides = {};
let matchDateLoadPromise = null;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const GERMAN_DATE_RE = /^(\d{2})\.(\d{2})\.(\d{4})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const MATCH_ID_RE = /^[A-Za-z0-9_-]{1,32}$/;

function isValidTime(value) {
  return typeof value === 'string' && TIME_RE.test(value.trim());
}

function normalizeSeasonKey(value) {
  return String(value || '')
    .trim()
    .replace(/^(?:(?:season|saison)(?:\s+|$))+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function sameSeason(a, b) {
  return normalizeSeasonKey(a).toLowerCase() === normalizeSeasonKey(b).toLowerCase();
}

function formatSeasonLabel(value, prefix = 'Saison') {
  const core = normalizeSeasonKey(value);
  if (!core) return prefix || '';
  return prefix ? `${prefix} ${core}` : core;
}

function isValidIsoDate(value) {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

function stripDateTime(value) {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/(?:\s+|T)\d{1,2}:\d{2}(?::\d{2})?.*$/, '').trim();
}

function toIsoDate(value) {
  const cleaned = stripDateTime(value);
  if (!cleaned) return '';
  if (isValidIsoDate(cleaned)) return cleaned;
  const match = cleaned.match(GERMAN_DATE_RE);
  if (match) {
    const iso = `${match[3]}-${match[2]}-${match[1]}`;
    return isValidIsoDate(iso) ? iso : '';
  }
  return '';
}

function isoWeekKey(isoDate) {
  if (!isValidIsoDate(isoDate)) return '';
  const [year, month, day] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day));
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const isoYear = dt.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const weekNo = Math.ceil((((dt - yearStart) / 86400000) + 1) / 7);
  return `${isoYear}-W${String(weekNo).padStart(2, '0')}`;
}

function formatGermanDate(value) {
  const iso = toIsoDate(value);
  if (iso) {
    const [year, month, day] = iso.split('-');
    return `${day}.${month}.${year}`;
  }
  return dateLabel(value);
}

function firestoreCollectionUrl() {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FIREBASE_CONFIG.projectId)}/databases/(default)/documents/match_dates`;
}

async function loadMatchDateOverrides(force = false) {
  if (!isFirebaseConfigured()) {
    matchDateOverrides = {};
    return matchDateOverrides;
  }
  if (matchDateLoadPromise && !force) return matchDateLoadPromise;

  matchDateLoadPromise = (async () => {
    try {
      const url = `${firestoreCollectionUrl()}?pageSize=500&key=${encodeURIComponent(FIREBASE_CONFIG.apiKey)}`;
      const response = await fetch(url, { cache: 'no-store' });
      if (!response.ok) throw new Error(`Firestore HTTP ${response.status}`);
      const payload = await response.json();
      const next = {};
      for (const doc of payload.documents || []) {
        const matchId = typeof doc.name === 'string' ? doc.name.split('/').pop() : '';
        const dateVal = doc.fields?.date?.stringValue;
        const timeVal = doc.fields?.time?.stringValue;
        if (MATCH_ID_RE.test(matchId) && isValidIsoDate(dateVal)) {
          next[matchId] = {
            date: dateVal,
            time: isValidTime(timeVal) ? timeVal.trim() : '',
            confirmed: true
          };
        }
      }
      matchDateOverrides = next;
    } catch (error) {
      console.warn('Match-Daten aus Firestore konnten nicht geladen werden:', error);
    }
    return matchDateOverrides;
  })();

  return matchDateLoadPromise;
}

async function saveMatchDateOverride(matchId, isoDate, timeStr = '') {
  if (!isFirebaseConfigured()) {
    throw new Error('Firebase ist noch nicht konfiguriert (js/firebase-config.js).');
  }
  if (!MATCH_ID_RE.test(String(matchId || ''))) {
    throw new Error('Ungültige Match-ID.');
  }
  if (!isValidIsoDate(isoDate)) {
    throw new Error('Bitte ein gültiges Datum wählen.');
  }
  const normalizedTime = typeof timeStr === 'string' ? timeStr.trim() : '';
  if (normalizedTime && !isValidTime(normalizedTime)) {
    throw new Error('Bitte eine gültige Uhrzeit wählen.');
  }

  const fields = {
    date: { stringValue: isoDate },
    updated_at: { stringValue: new Date().toISOString() }
  };
  if (normalizedTime) {
    fields.time = { stringValue: normalizedTime };
  }

  const url = `${firestoreCollectionUrl()}/${encodeURIComponent(matchId)}?key=${encodeURIComponent(FIREBASE_CONFIG.apiKey)}`;
  const response = await fetch(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields })
  });
  if (!response.ok) {
    throw new Error(`Speichern fehlgeschlagen (HTTP ${response.status}).`);
  }
  matchDateOverrides = {
    ...matchDateOverrides,
    [matchId]: { date: isoDate, time: normalizedTime, confirmed: true }
  };
  document.dispatchEvent(new CustomEvent('fulow:match-dates-updated', { detail: { matchId } }));
}

async function deleteMatchDateOverride(matchId) {
  if (!isFirebaseConfigured()) {
    throw new Error('Firebase ist noch nicht konfiguriert (js/firebase-config.js).');
  }
  if (!MATCH_ID_RE.test(String(matchId || ''))) {
    throw new Error('Ungültige Match-ID.');
  }

  const url = `${firestoreCollectionUrl()}/${encodeURIComponent(matchId)}?key=${encodeURIComponent(FIREBASE_CONFIG.apiKey)}`;
  const response = await fetch(url, { method: 'DELETE' });
  if (!response.ok && response.status !== 404) {
    throw new Error(`Zurücksetzen fehlgeschlagen (HTTP ${response.status}).`);
  }
  const next = { ...matchDateOverrides };
  delete next[matchId];
  matchDateOverrides = next;
  document.dispatchEvent(new CustomEvent('fulow:match-dates-updated', { detail: { matchId } }));
}

function extractMatchTime(rawDate) {
  if (typeof rawDate !== 'string') return { hour: 20, minute: 0, label: '20:00', hasTime: false };
  const match = rawDate.trim().match(/(?:\s+|T)(\d{1,2}):(\d{2})/);
  if (!match) return { hour: 20, minute: 0, label: '20:00', hasTime: false };
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return { hour: 20, minute: 0, label: '20:00', hasTime: false };
  }
  return {
    hour,
    minute,
    label: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    hasTime: true
  };
}

function resolveMatchDateInfo(match) {
  const matchId = match?.match_id ? String(match.match_id) : '';
  const override = matchId ? matchDateOverrides[matchId] : null;
  const rawDate = typeof match?.date === 'string' ? match.date.trim() : '';
  const rawTime = extractMatchTime(rawDate);

  if (override && isValidIsoDate(override.date)) {
    const time = isValidTime(override.time)
      ? override.time
      : (rawTime.hasTime ? rawTime.label : '');
    return {
      isoDate: override.date,
      time,
      displayDate: formatGermanDate(override.date),
      status: 'confirmed',
      label: 'Bestätigt',
      hasOverride: true
    };
  }
  if (rawDate) {
    const time = rawTime.hasTime ? rawTime.label : '';
    return {
      isoDate: toIsoDate(rawDate),
      time,
      displayDate: formatGermanDate(rawDate),
      status: 'general',
      label: 'Standard',
      hasOverride: false
    };
  }
  return {
    isoDate: '',
    time: '',
    displayDate: 'Kein Datum hinterlegt',
    status: 'none',
    label: '',
    hasOverride: false
  };
}

const matchStatusMap = new WeakMap();
let matchStatusTimerStarted = false;

function resolveMatchStartInfo(match, nowMs = Date.now()) {
  const { isoDate, time } = resolveMatchDateInfo(match);
  if (!isoDate) {
    return { state: 'no-date', label: 'Datum ausstehend' };
  }
  const [year, month, day] = isoDate.split('-').map(Number);
  const timeLabel = isValidTime(time) ? time : '20:00';
  const [hour, minute] = timeLabel.split(':').map(Number);
  const startMs = new Date(year, month - 1, day, hour, minute, 0, 0).getTime();
  const soonMs = startMs - 60 * 60 * 1000;
  const endMs = startMs + 2 * 60 * 60 * 1000;
  const now = new Date(nowMs);
  const isSameDay = now.getFullYear() === year && (now.getMonth() + 1) === month && now.getDate() === day;

  if (nowMs < startMs) {
    if (nowMs >= soonMs) {
      return { state: 'starting-soon', label: `Startet in Kürze (${timeLabel} Uhr)` };
    }
    if (isSameDay) {
      return { state: 'matchday-pending', label: `Heute · Start um ${timeLabel} Uhr` };
    }
    return { state: 'upcoming', label: `Anstehend · Start um ${timeLabel} Uhr` };
  }
  if (nowMs < endMs) {
    return { state: 'live', label: `Läuft gerade (seit ${timeLabel} Uhr)` };
  }
  return { state: 'finished', label: 'Match sollte beendet sein · Ergebnis ausstehend' };
}

function applyMatchStatusState(el, match, nowMs = Date.now()) {
  const { state, label } = resolveMatchStartInfo(match, nowMs);
  el.className = `match-status-indicator is-${state}`;
  el.setAttribute('title', label);
  el.setAttribute('aria-label', label);
}

function refreshMatchStatusIndicators() {
  const nowMs = Date.now();
  document.querySelectorAll('.match-status-indicator').forEach(el => {
    const match = matchStatusMap.get(el);
    if (match) applyMatchStatusState(el, match, nowMs);
  });
}

function ensureMatchStatusListeners() {
  if (matchStatusTimerStarted) return;
  matchStatusTimerStarted = true;
  document.addEventListener('fulow:match-dates-updated', refreshMatchStatusIndicators);
  window.setInterval(refreshMatchStatusIndicators, 30000);
}

function matchStatusIndicator(match) {
  ensureMatchStatusListeners();
  const indicator = element('span', {
    className: 'match-status-indicator',
    attributes: { role: 'status' }
  }, [
    element('i', { className: 'match-status-dot', attributes: { 'aria-hidden': 'true' } }),
    element('i', { className: 'match-status-dot', attributes: { 'aria-hidden': 'true' } })
  ]);
  matchStatusMap.set(indicator, match);
  applyMatchStatusState(indicator, match);
  return indicator;
}

function pencilIconSvg() {
  return svgElement('svg', {
    className: 'match-date-pencil-icon',
    attributes: {
      viewBox: '0 0 16 16',
      width: '13',
      height: '13',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.6',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true'
    }
  }, [
    svgElement('path', { attributes: { d: 'M11.5 2.5a1.4 1.4 0 0 1 2 2L5 13l-3 .75L2.75 10.75Z' } }),
    svgElement('path', { attributes: { d: 'M9.75 4.25l2 2' } })
  ]);
}

function editableMatchDate(match) {
  const matchId = match?.match_id ? String(match.match_id) : '';
  if (!MATCH_ID_RE.test(matchId)) {
    return element('span', { text: dateLabel(match?.date) });
  }

  const container = element('div', { className: 'match-date-control' });
  let isEditing = false;
  let isSaving = false;
  let feedbackMsg = '';

  const renderControl = () => {
    const info = resolveMatchDateInfo(match);
    if (!isEditing) {
      const editBtn = element('button', {
        className: 'match-date-edit-btn',
        attributes: {
          type: 'button',
          'aria-label': 'Match-Datum bearbeiten',
          title: 'Match-Datum bearbeiten'
        },
        events: {
          click: () => {
            isEditing = true;
            feedbackMsg = '';
            renderControl();
          }
        }
      }, [pencilIconSvg()]);

      const dateSpan = element('span', {
        className: `match-date-text${info.status === 'none' ? ' is-empty' : ''}`,
        text: info.displayDate
      });

      const badge = info.status !== 'none'
        ? element('span', {
          className: `date-status-badge ${info.status}`,
          text: info.label,
          attributes: {
            title: info.status === 'confirmed'
              ? 'Bestätigtes Datum'
              : 'Unbestätigtes Datum (Standard-Spieltag)'
          }
        })
        : null;

      replaceChildren(container, [editBtn, dateSpan, badge].filter(Boolean));
      return;
    }

    const input = element('input', {
      className: 'match-date-input',
      attributes: {
        type: 'date',
        value: info.isoDate,
        'aria-label': 'Neues Match-Datum wählen'
      }
    });

    const timeInput = element('input', {
      className: 'match-time-input',
      attributes: {
        type: 'time',
        value: info.time || '20:00',
        'aria-label': 'Neue Match-Uhrzeit wählen'
      }
    });

    const saveBtn = element('button', {
      className: 'match-date-action-btn is-primary',
      text: isSaving ? 'Speichert...' : 'Speichern',
      attributes: { type: 'button', ...(isSaving ? { disabled: 'true' } : {}) },
      events: {
        click: async () => {
          if (isSaving) return;
          const nextIso = input.value;
          const nextTime = timeInput.value;
          if (!isValidIsoDate(nextIso)) {
            feedbackMsg = 'Bitte ein gültiges Datum wählen.';
            renderControl();
            return;
          }
          if (!isValidTime(nextTime)) {
            feedbackMsg = 'Bitte eine gültige Uhrzeit wählen.';
            renderControl();
            return;
          }
          isSaving = true;
          feedbackMsg = '';
          renderControl();
          try {
            await saveMatchDateOverride(matchId, nextIso, nextTime);
            isEditing = false;
          } catch (error) {
            feedbackMsg = error.message || 'Fehler beim Speichern.';
          } finally {
            isSaving = false;
            renderControl();
          }
        }
      }
    });

    const cancelBtn = element('button', {
      className: 'match-date-action-btn',
      text: 'Abbrechen',
      attributes: { type: 'button', ...(isSaving ? { disabled: 'true' } : {}) },
      events: {
        click: () => {
          isEditing = false;
          feedbackMsg = '';
          renderControl();
        }
      }
    });

    const resetBtn = info.hasOverride
      ? element('button', {
        className: 'match-date-action-btn is-danger',
        text: 'Zurücksetzen',
        attributes: { type: 'button', ...(isSaving ? { disabled: 'true' } : {}) },
        events: {
          click: async () => {
            if (isSaving) return;
            isSaving = true;
            feedbackMsg = '';
            renderControl();
            try {
              await deleteMatchDateOverride(matchId);
              isEditing = false;
            } catch (error) {
              feedbackMsg = error.message || 'Fehler beim Zurücksetzen.';
            } finally {
              isSaving = false;
              renderControl();
            }
          }
        }
      })
      : null;

    const feedback = feedbackMsg
      ? element('span', { className: 'match-date-feedback', text: feedbackMsg })
      : null;

    const editor = element('div', { className: 'match-date-editor' }, [
      element('div', { className: 'match-date-inputs' }, [input, timeInput]),
      element('div', { className: 'match-date-editor-actions' }, [saveBtn, cancelBtn, resetBtn].filter(Boolean)),
      feedback
    ].filter(Boolean));

    replaceChildren(container, [editor]);
    input.focus();
  };

  const onExternalUpdate = event => {
    if (!container.isConnected) {
      document.removeEventListener('fulow:match-dates-updated', onExternalUpdate);
      return;
    }
    if (event.detail?.matchId === matchId && !isEditing) {
      renderControl();
    }
  };
  document.addEventListener('fulow:match-dates-updated', onExternalUpdate);

  renderControl();
  return container;
}

async function load(name) {
  if (!cache[name]) {
    const response = await fetch(`${DATA[name]}?v=${Date.now()}`);
    if (!response.ok) throw new Error(`${name}.json konnte nicht geladen werden`);
    cache[name] = await response.json();
  }
  return cache[name];
}

const percent = value => `${(Number(value) * 100).toFixed(1)}%`;
const formatPercentage = value => {
  const percentage = Number(value) * 100;
  if (percentage < 0.01) return '<0.01%';
  if (percentage > 99.99) return '>99.99%';
  return `${percentage.toFixed(2)}%`;
};
const probabilityPercent = formatPercentage;
const dateLabel = value => stripDateTime(value) || 'Kein Datum hinterlegt';
const periodDateLabel = value => {
  if (typeof value !== 'string') return dateLabel(value);
  const trimmed = value.trim();
  if (!trimmed) return dateLabel(value);
  const withoutTime = trimmed.replace(/(?:\s+|T)\d{1,2}:\d{2}(?::\d{2})?.*$/, '').trim();
  return withoutTime || dateLabel(value);
};
const technicalDateLabel = value => {
  if (typeof value !== 'string') return dateLabel(value);
  const timestamp = new Date(value);
  if (Number.isNaN(timestamp.getTime())) return dateLabel(value);
  return new Intl.DateTimeFormat('de-DE', {
    dateStyle: 'short',
    timeStyle: 'short'
  }).format(timestamp);
};
const phaseLabel = value => {
  if (!value) return 'Phase nicht veröffentlicht';
  return String(value)
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, character => character.toUpperCase());
};
const matchContextLabel = match => {
  const matchday = match.matchday ? `Matchday ${match.matchday}` : 'Matchday -';
  return `${phaseLabel(match.phase)} · ${matchday}`;
};
const element = (tag, { className, text, attributes = {}, style = {}, events = {} } = {}, children = []) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = String(text);
  Object.entries(attributes).forEach(([name, value]) => node.setAttribute(name, String(value)));
  Object.entries(events).forEach(([name, handler]) => {
    if (typeof handler === 'function') node.addEventListener(name, handler);
  });
  Object.assign(node.style, style);
  node.append(...children.filter(Boolean));
  return node;
};
const svgElement = (tag, options = {}, children = []) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  const { className, text, attributes = {}, style = {}, events = {} } = options;
  if (className) node.setAttribute('class', className);
  if (text !== undefined) node.textContent = String(text);
  Object.entries(attributes).forEach(([name, value]) => node.setAttribute(name, String(value)));
  Object.entries(events).forEach(([name, handler]) => {
    if (typeof handler === 'function') node.addEventListener(name, handler);
  });
  Object.assign(node.style, style);
  node.append(...children.filter(Boolean));
  return node;
};
const replaceChildren = (target, children) => target.replaceChildren(...children);
const emptyState = text => element('p', { className: 'empty-state', text });
const boundedPercent = value => `${Math.max(0, Math.min(100, Number(value) * 100 || 0))}%`;
const teamAbbreviation = team => team?.abbreviation || '-';

function currentLeagueThresholds(teamsData, performanceHistory) {
  const fallback = teamsData?.league_thresholds || {};
  const thresholds = currentCrosszoneEntry(teamsData, performanceHistory)?.crossover_zones;

  return {
    '1_2': Number.isFinite(Number(thresholds?.['1_2']?.rating)) ? Number(thresholds['1_2'].rating) : Number(fallback['1_2']),
    '2_3': Number.isFinite(Number(thresholds?.['2_3']?.rating)) ? Number(thresholds['2_3'].rating) : Number(fallback['2_3']),
    '3_4': Number.isFinite(Number(thresholds?.['3_4']?.rating)) ? Number(thresholds['3_4'].rating) : Number(fallback['3_4'])
  };
}

function currentCrosszoneEntry(teamsData, performanceHistory) {
  const currentSeason = teamsData?.season;
  const historyEntries = performanceHistory?.history || [];
  const currentEntries = historyEntries.filter(entry => sameSeason(entry.season, currentSeason));
  return currentEntries.length ? currentEntries[currentEntries.length - 1] : null;
}

function currentLeagueSigmas(teamsData, performanceHistory) {
  const zones = currentCrosszoneEntry(teamsData, performanceHistory)?.crossover_zones || {};
  return {
    '1_2': Number.isFinite(Number(zones['1_2']?.sigma)) ? Number(zones['1_2'].sigma) : 200,
    '2_3': Number.isFinite(Number(zones['2_3']?.sigma)) ? Number(zones['2_3'].sigma) : 200,
    '3_4': Number.isFinite(Number(zones['3_4']?.sigma)) ? Number(zones['3_4'].sigma) : 200
  };
}

function predictedSustainableLevel(team) {
  return team?.predicted_league || '—';
}

const SUN_SVG = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>`;
const MOON_SVG = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;

const TEAM_BACK_TARGETS = {
  predictions: {
    href: '../predictions/predictions.html',
    text: '← Zurück zu den Vorhersagen',
    navHref: '../predictions/predictions.html'
  },
  home: {
    href: '../index.html',
    text: '← Zurück zur Startseite',
    navHref: '../index.html'
  },
  compare: {
    href: '../compare/compare.html',
    text: '← Zurück zum Teamvergleich',
    navHref: '../compare/compare.html'
  },
  teams: {
    href: 'team_ranking.html',
    text: '← Back to performance ranking',
    navHref: '../teams/team_ranking.html'
  }
};

function currentTeamOrigin() {
  if (page === 'team-detail') {
    return new URLSearchParams(window.location.search).get('from') || '';
  }
  return page || '';
}

function teamDetailHref(id) {
  const params = new URLSearchParams({ id });
  const origin = currentTeamOrigin();
  if (origin) params.set('from', origin);
  return `${ROOT}teams/team_detail.html?${params.toString()}`;
}

function resolveTeamBackOrigin() {
  const fromParam = new URLSearchParams(window.location.search).get('from');
  if (fromParam && TEAM_BACK_TARGETS[fromParam]) return fromParam;

  if (document.referrer) {
    try {
      const refPath = new URL(document.referrer).pathname;
      if (refPath.endsWith('/predictions.html')) return 'predictions';
      if (refPath.endsWith('/compare.html')) return 'compare';
      if (refPath.endsWith('/index.html') || refPath === '/' || refPath.endsWith('/FULOW/')) return 'home';
    } catch (e) {
      // ignore invalid referrer
    }
  }
  return 'teams';
}

function applyTeamBackNavigation() {
  const origin = resolveTeamBackOrigin();
  const target = TEAM_BACK_TARGETS[origin] || TEAM_BACK_TARGETS.teams;
  const backLink = document.querySelector('#team-back-link');
  if (backLink) {
    backLink.setAttribute('href', target.href);
    backLink.textContent = target.text;
  }
  const navLinks = document.querySelectorAll('#site-nav a');
  navLinks.forEach(link => {
    const isActive = link.getAttribute('href') === target.navHref;
    link.classList.toggle('active', isActive);
  });
}

function teamLink(id, name, className = 'team-link') {
  if (!id) return element('span', { className, text: name });
  return element('a', { className, text: name, attributes: { href: teamDetailHref(id) } });
}
function teamfLink(id, name, className = 'teamf-link') {
  if (!id) return element('span', { className, text: name });
  return element('a', { className, text: name, attributes: { href: teamDetailHref(id) } });
}

function computeTeamTrends(teams, ratingHistory) {
  const activeSeason = teams.find(t => t.season)?.season || (ratingHistory?.history?.[ratingHistory.history.length - 1]?.season);
  let seasonHistory = (ratingHistory?.history || []).filter(entry => sameSeason(entry.season, activeSeason));

  // Bestimme den aktuell publizierten Spieltag über alle Teams
  const publishedMd = Math.max(...teams.map(t => Number(t.matchday) || 0), 0);
  if (publishedMd > 0) {
    seasonHistory = seasonHistory.filter(entry => {
      const md = entry.matchday !== undefined && entry.matchday !== null ? Number(entry.matchday) : null;
      return md === null || isNaN(md) || md <= publishedMd;
    });
  }

  // Extract matchdays in chronological order
  const matchdays = [];
  seasonHistory.forEach(entry => {
    const md = entry.matchday !== undefined && entry.matchday !== null ? String(entry.matchday) : '';
    if (md && !matchdays.includes(md)) {
      matchdays.push(md);
    }
  });

  if (matchdays.length && matchdays.every(md => /^\d+$/.test(md))) {
    matchdays.sort((a, b) => Number(a) - Number(b));
  }

  const currMd = matchdays.length > 0 ? matchdays[matchdays.length - 1] : null;
  const prevMd = matchdays.length > 1 ? matchdays[matchdays.length - 2] : null;
  const prevMdIndex = prevMd !== null ? matchdays.indexOf(prevMd) : -1;

  const teamStats = {};
  teams.forEach(t => {
    teamStats[t.id] = {
      team: t,
      ratingCurr: Number(t.rating) || 0,
      powerRatingCurr: Number(t.power_rating ?? t.rating) || 0,
      matchesCurr: Number(t.matches_played) || 0,
      ratingPrev: Number(t.initial_rating || t.rating) || 0,
      matchesPrev: 0
    };
  });

  seasonHistory.forEach(entry => {
    const tid = entry.team_id;
    if (!teamStats[tid]) return;
    const md = String(entry.matchday ?? '');
    const mdIndex = matchdays.indexOf(md);
    if (prevMdIndex >= 0 && mdIndex >= 0 && mdIndex <= prevMdIndex) {
      teamStats[tid].ratingPrev = Number(entry.rating) || teamStats[tid].ratingPrev;
      teamStats[tid].matchesPrev += 1;
    }
  });

  // Overall ranks at end of prev matchday (only placed teams with matchesPrev > 0)
  const placedPrev = Object.values(teamStats)
    .filter(s => s.matchesPrev > 0)
    .sort((a, b) => b.ratingPrev - a.ratingPrev || (a.team.rating_deviation - b.team.rating_deviation) || a.team.name.localeCompare(b.team.name));
  const prevRankMap = {};
  placedPrev.forEach((s, idx) => {
    prevRankMap[s.team.id] = idx + 1;
  });

  // Base ranks at end of curr matchday using pure base rating (counterfactual)
  const placedCurrBase = Object.values(teamStats)
    .filter(s => s.matchesCurr > 0)
    .sort((a, b) => b.ratingCurr - a.ratingCurr || (a.team.rating_deviation - b.team.rating_deviation) || a.team.name.localeCompare(b.team.name));
  const currBaseRankMap = {};
  placedCurrBase.forEach((s, idx) => {
    currBaseRankMap[s.team.id] = idx + 1;
  });

  // Actual ranks at end of curr matchday using power rating (form-modified)
  const placedCurr = Object.values(teamStats)
    .filter(s => s.matchesCurr > 0)
    .sort((a, b) => b.powerRatingCurr - a.powerRatingCurr || (a.team.rating_deviation - b.team.rating_deviation) || a.team.name.localeCompare(b.team.name));
  const currRankMap = {};
  placedCurr.forEach((s, idx) => {
    currRankMap[s.team.id] = idx + 1;
  });

  const trends = {};
  teams.forEach(t => {
    const stats = teamStats[t.id];
    const cRank = currRankMap[t.id] ?? null;
    const cBaseRank = currBaseRankMap[t.id] ?? null;
    const pRank = prevRankMap[t.id] ?? null;
    const isUnranked = cRank === null;
    const isNewlyPlaced = cRank !== null && pRank === null;
    const rankDiff = (cRank !== null && pRank !== null) ? (pRank - cRank) : null;
    const ratingDiff = Math.round(stats.powerRatingCurr - stats.ratingPrev);

    // Form-Effekt: Differenz zwischen Rang ohne Form (cBaseRank) und Rang mit Form (cRank)
    const formRankDiff = (cRank !== null && cBaseRank !== null) ? (cBaseRank - cRank) : 0;
    const isFormDriven = !isNewlyPlaced && (cRank !== null) && (cRank !== cBaseRank) && (cRank !== pRank);

    trends[t.id] = {
      cRank,
      cBaseRank,
      pRank,
      rankDiff,
      ratingDiff,
      formRankDiff,
      isUnranked,
      isNewlyPlaced,
      isFormDriven
    };
  });

  return trends;
}

function renderTrendBadge(trend) {
  if (!trend || trend.isUnranked) {
    return element('div', { className: 'trend-badge-wrap' }, [
      element('span', { className: 'trend-same', text: '-' })
    ]);
  }

  let badgeNode;
  let isSame = false;
  if (trend.isNewlyPlaced) {
    const sign = trend.ratingDiff > 0 ? '+' : '';
    const ratingText = trend.ratingDiff !== 0 ? ` Rating-Änderung: ${sign}${trend.ratingDiff}` : '';
    badgeNode = element('span', {
      className: 'trend-new',
      text: 'newly placed',
      attributes: { title: `Neu im Ranking.${ratingText}` }
    });
  } else {
    const { rankDiff, ratingDiff } = trend;
    if (rankDiff > 0) {
      badgeNode = element('span', {
        className: 'trend-up',
        text: `↑ +${rankDiff}`,
        attributes: { title: `Rating-Zuwachs: +${ratingDiff}` }
      });
    } else if (rankDiff < 0) {
      badgeNode = element('span', {
        className: 'trend-down',
        text: `↓ ${rankDiff}`,
        attributes: { title: `Rating-Änderung: ${rankDiff}` }
      });
    } else {
      isSame = true;
      const sign = ratingDiff > 0 ? '+' : '';
      badgeNode = element('span', {
        className: 'trend-same',
        text: '=',
        attributes: { title: `Rating-Änderung: ${sign}${ratingDiff}` }
      });
    }
  }

  const formDiff = trend.formRankDiff || 0;
  if (formDiff === 0 || isSame) {
    return element('div', { className: 'trend-badge-wrap' }, [badgeNode]);
  }

  const formSign = formDiff > 0 ? '+' : '';
  const perfNode = element('small', {
    className: 'trend-performance',
    text: `durch performance: ${formSign}${formDiff}`,
    attributes: {
      title: `Form-Einfluss: ${formSign}${formDiff} Plätze (Rang ${trend.cRank} statt Basis-Rang ${trend.cBaseRank})`
    }
  });

  return element('div', { className: 'trend-badge-wrap' }, [badgeNode, perfNode]);
}

function parseChangelog(text) {
  const releases = [];
  let release;
  let activeChanges;
  text.split(/\r?\n/).forEach(line => {
    const releaseMatch = line.match(/^\s*(?:#{1,6}\s+)?(\S+)\s+--\s+(.+)$/);
    if (releaseMatch) {
      release = { version: releaseMatch[1], date: releaseMatch[2], changes: [], subreleases: [] };
      releases.push(release);
      activeChanges = release.changes;
      return;
    }

    const subreleaseMatch = line.match(
      /^\s*(?:#{2,6}\s+(.+?)|(\d+(?:\.\d+)+(?:-[A-Za-z0-9._-]+)?))\s*$/
    );
    if (release && subreleaseMatch) {
      const version = (subreleaseMatch[1] || subreleaseMatch[2]).trim();
      const subrelease = { version, changes: [] };
      release.subreleases.push(subrelease);
      activeChanges = subrelease.changes;
      return;
    }

    const changeMatch = line.match(/^(\s*)-\s+(.+)$/);
    if (release && changeMatch && activeChanges) {
      activeChanges.push({ indent: changeMatch[1].length, text: changeMatch[2] });
    }
  });
  return releases;
}

function changelogChangesList(changes) {
  const list = element('ul', { className: 'changelog-changes' });
  const listStack = [{ indent: -1, list }];
  changes.forEach((change, changeIndex) => {
    while (listStack.length > 1 && change.indent <= listStack[listStack.length - 1].indent) {
      listStack.pop();
    }

    const item = element('li', {}, changelogInlineMarkdown(change.text));
    listStack[listStack.length - 1].list.append(item);
    const nextChange = changes[changeIndex + 1];
    if (nextChange && nextChange.indent > change.indent) {
      const nestedList = element('ul', { className: 'changelog-changes' });
      item.append(nestedList);
      listStack.push({ indent: change.indent, list: nestedList });
    }
  });
  return list;
}

function changelogInlineMarkdown(text) {
  const nodes = [];
  const markdownPattern = /(\*\*[^*]+\*\*|__[^_]+__|\*[^*]+\*|_[^_]+_)/g;
  let lastIndex = 0;
  let match;

  while ((match = markdownPattern.exec(text))) {
    if (match.index > lastIndex) {
      nodes.push(document.createTextNode(text.slice(lastIndex, match.index)));
    }

    const token = match[0];
    const isBold = token.startsWith('**') || token.startsWith('__');
    const content = token.slice(isBold ? 2 : 1, isBold ? -2 : -1);
    nodes.push(element(isBold ? 'strong' : 'em', { text: content }));
    lastIndex = markdownPattern.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(document.createTextNode(text.slice(lastIndex)));
  }
  return nodes;
}

async function changelogPage() {
  const target = document.querySelector('#changelog-list');
  if (!target) return;

  const response = await fetch(`${ROOT}resources/change.md?v=${Date.now()}`);
  if (!response.ok) throw new Error('change.md konnte nicht geladen werden');

  const releases = parseChangelog(await response.text());
  if (!releases.length) {
    target.replaceChildren(emptyState('Noch keine Änderungen veröffentlicht.'));
    return;
  }

  target.replaceChildren(...releases.map((release, index) => {
    const content = [];
    if (release.changes.length) content.push(changelogChangesList(release.changes));
    release.subreleases.forEach(subrelease => {
      content.push(element('section', { className: 'changelog-subrelease' }, [
        element('small', {
          className: 'changelog-subrelease-version',
          text: `${subrelease.version}`,
          style: {
            display: 'block',
            fontSize: '1.125rem',
            fontWeight: '700',
            lineHeight: '1.2',
            textTransform: 'none'
          }
        }),
        changelogChangesList(subrelease.changes)
      ]));
    });

    return element('article', {
      className: `changelog-release${index === 0 ? ' is-latest' : ''}`,
      attributes: { 'aria-labelledby': `release-${index}` }
    }, [
      element('header', { className: 'changelog-release-header' }, [
        element('div', {}, [
          element('p', { className: 'eyebrow', text: index === 0 ? 'LATEST RELEASE' : 'RELEASE' }),
          element('h2', { attributes: { id: `release-${index}` }, text: release.version })
        ]),
        element('time', { className: 'changelog-release-date', text: release.date })
      ]),
      ...content
    ]);
  }));
}

function getConfidenceInfo(confVal) {
  const val = Number(confVal);
  const pct = formatPercentage(val);
  let level = 'Niedrig';
  let className = 'low';
  if (val >= 0.7) { level = 'Hoch'; className = 'high'; }
  else if (val >= 0.4) { level = 'Mittel'; className = 'medium'; }
  return { label: `${level} (${pct})`, level, pct, className };
}

function heroMatchCard(match) {
  if (!match) return emptyState('Keine Vorhersagen für kommende Spiele veröffentlicht.');

  const probA = probabilityPercent(match.probability_a);
  const probB = probabilityPercent(match.probability_b);
  const isWinnerA = Number(match.probability_a) >= Number(match.probability_b);
  const winnerObj = isWinnerA ? match.team_a : match.team_b;
  const winnerClass = isWinnerA ? 'teamf-link team-link-a' : 'teamf-link team-link-b';
  const conf = getConfidenceInfo(match.confidence);

  return element('article', { className: 'featured-match-card' }, [
    element('div', { className: 'featured-card-top-title', text: 'HERVORGEHOBENES SPIEL' }),
    element('div', { className: 'featured-match-header' }, [
      editableMatchDate(match),
      element('span', { className: 'prediction-meta-right' }, [
        element('span', { text: `${match.league || 'Liga'} · Matchday ${match.id || match.matchday || '-'} · ${match.phase || 'Phase'}` }),
        matchStatusIndicator(match)
      ])
    ]),
    element('div', { className: 'featured-match-teams' }, [
      element('div', { className: 'hero-team hero-team-a' }, [
        teamLink(match.team_a.id, match.team_a.name, 'hero-team-name team-link team-link-a'),
        element('span', { className: 'hero-team-prob team-a-prob', text: probA })
      ]),
      element('span', { className: 'hero-vs', text: 'vs' }),
      element('div', { className: 'hero-team hero-team-b' }, [
        teamLink(match.team_b.id, match.team_b.name, 'hero-team-name team-link team-link-b'),
        element('span', { className: 'hero-team-prob team-b-prob', text: probB })
      ])
    ]),
    element('div', { className: 'prob-bar-track', attributes: { 'aria-label': `Siegwahrscheinlichkeiten: ${match.team_a.name} ${probA}, ${match.team_b.name} ${probB}` } }, [
      element('i', { className: 'prob-bar-fill-a', style: { width: boundedPercent(match.probability_a) } })
    ]),
    element('div', { className: 'featured-footer-single-line' }, [
      element('span', {}, [
        element('span', { className: 'muted', text: 'Prognostizierter Sieger: ' }),
        teamfLink(winnerObj.id, winnerObj.name, winnerClass)
      ]),
      element('span', { className: 'confidence-text', text: `Confidence: ${conf.label}` })
    ])
  ]);
}

function performanceChart(periods) {
  if (!periods?.length) return emptyState('Keine Accuracy-Daten verfügbar.');

  const width = 760;
  const height = 250;
  const padding = { top: 20, right: 24, bottom: 48, left: 46 };
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  const labels = { all_time: 'Gesamt', last_20: '20 zuletzt', last_50: '50 zuletzt' };
  const points = periods.map((period, index) => {
    const value = Math.max(0, Math.min(1, Number(period.accuracy) || 0));
    return {
      value,
      x: padding.left + (index / Math.max(periods.length - 1, 1)) * plotWidth,
      y: padding.top + (1 - value) * plotHeight,
      label: labels[period.id] || period.label || '-'
    };
  });
  const line = points.map(point => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ');
  const area = `${padding.left},${height - padding.bottom} ${line} ${points.at(-1).x},${height - padding.bottom}`;
  const svg = svgElement('svg', {
    className: 'accuracy-chart',
    attributes: { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-labelledby': 'accuracy-chart-title' }
  });

  svg.append(element('title', { attributes: { id: 'accuracy-chart-title' }, text: 'Trefferquote nach Auswertungszeitraum' }));
  [0, 0.5, 1].forEach(value => {
    const y = padding.top + (1 - value) * plotHeight;
    svg.append(element('line', { className: 'chart-gridline', attributes: { x1: padding.left, x2: width - padding.right, y1: y, y2: y } }));
    svg.append(element('text', { className: 'chart-axis-label', attributes: { x: 0, y: y + 4 }, text: `${Math.round(value * 100)}%` }));
  });
  svg.append(element('polygon', { className: 'chart-area', attributes: { points: area } }));
  svg.append(element('polyline', { className: 'chart-line', attributes: { points: line } }));
  points.forEach(point => {
    svg.append(element('circle', { className: 'chart-point', attributes: { cx: point.x, cy: point.y, r: 4 } }));
    svg.append(element('text', { className: 'chart-x-label', attributes: { x: point.x, y: height - 14, 'text-anchor': 'middle' }, text: point.label }));
  });
  return svg;
}

function historicalPerformanceCharts(history) {
  const cleanHistory = [];
  const seenHistoryKeys = new Set();
  (history || []).forEach(p => {
    if (p && p.key && !seenHistoryKeys.has(p.key)) {
      seenHistoryKeys.add(p.key);
      cleanHistory.push(p);
    }
  });

  if (!cleanHistory.length) {
    return emptyState('Keine historischen Analytics-Daten verfügbar.');
  }

  const calculateChartAxis = (values, ratingAxis) => {
    const finiteValues = values.filter(Number.isFinite);
    const rawMinimum = Math.min(...finiteValues);
    const rawMaximum = Math.max(...finiteValues);
    const rawRange = rawMaximum - rawMinimum;
    const minimumPadding = ratingAxis ? 50 : 0.01;
    const padding = Math.max(rawRange * 0.1, minimumPadding);
    const paddedRange = Math.max(rawRange + padding * 2, minimumPadding * 2);
    const roughTickStep = paddedRange / 10;
    const tickMagnitude = 10 ** Math.floor(Math.log10(Math.max(roughTickStep, Number.EPSILON)));
    const normalizedTickStep = roughTickStep / tickMagnitude;
    const tickFactor = normalizedTickStep <= 1
      ? 1
      : normalizedTickStep <= 2
        ? 2
        : normalizedTickStep <= 5
          ? 5
          : 10;
    const tickStep = tickFactor * tickMagnitude;
    const calculatedMinimum = Math.floor((rawMinimum - padding) / tickStep) * tickStep;
    const calculatedMaximum = Math.max(
      Math.ceil((rawMaximum + padding) / tickStep) * tickStep,
      calculatedMinimum + tickStep
    );
    const minimum = ratingAxis ? calculatedMinimum : Math.max(0, calculatedMinimum);
    const maximum = ratingAxis ? calculatedMaximum : Math.min(1, calculatedMaximum);
    const ticks = [];
    for (let value = minimum; value <= maximum + tickStep * 0.001; value += tickStep) {
      ticks.push(value);
    }
    if (ticks.length < 2) {
      ticks.push(Math.min(1, minimum + tickStep));
    }
    return {
      minimum,
      maximum,
      ticks,
      decimals: ratingAxis
        ? 0
        : Math.min(6, Math.max(2, Math.ceil(-Math.log10(tickStep)) + 1))
    };
  };

  const colors = {
    accuracy: '#2563EB',
    log_loss: '#F97316',
    brier_score: '#14B8A6',
    calibration_error: '#A855F7',
    '1_2': '#DC2626',
    '2_3': '#D97706',
    '3_4': '#16A34A'
  };
  const labels = {
    accuracy: 'Accuracy',
    log_loss: 'Log Loss',
    brier_score: 'Brier Score',
    calibration_error: 'Calibration Error',
    '1_2': '1 ↔ 2 Liga (Rating)',
    '2_3': '2 ↔ 3 Liga (Rating)',
    '3_4': '3 ↔ 4 Liga (Rating)'
  };
  const MODES = [
    { id: 'cumulative', label: 'Kumuliert' },
    { id: 'season_cumulative', label: 'Kumuliert pro Season' },
    { id: 'discrete', label: 'Pro Spieltag' },
    { id: 'moving_average', label: 'Moving Average (5 Spieltage)' }
  ];

  const createChart = (title, ids, ratingAxis) => {
    let currentMode = 'cumulative';
    const getSeries = () => ids.map(id => ({
      id,
      values: cleanHistory.map(point => {
        let value = NaN;
        if (ratingAxis) {
          value = point.crossover_zones?.[id]?.rating == null
            ? NaN
            : Number(point.crossover_zones[id].rating);
        } else {
          const modeData = point.modes?.[currentMode];
          if (modeData && id in modeData) {
            value = Number(modeData[id]);
          } else if (id in point) {
            value = Number(point[id]);
          }
        }
        return {
          date: point.key,
          season: point.season,
          label: point.label || point.date,
          value
        };
      })
    })).filter(item => item.values.some(point => Number.isFinite(point.value)));

    const controls = element('div', { className: 'chart-controls' });
    const active = new Set(ids);
    const chartTarget = element('div', { className: 'historical-chart-target' });
    const dates = cleanHistory.map(point => point.key);

    const render = () => {
      const series = getSeries();
      const selected = series.filter(item => active.has(item.id));
      if (!selected.length) {
        replaceChildren(chartTarget, [emptyState('Mindestens eine Datenreihe auswählen.')]);
        return;
      }
      const dateLabels = new Map(selected.flatMap(item => item.values.map(point => [point.date, point.label || point.date])));
      const values = selected.flatMap(item => item.values.map(point => point.value).filter(Number.isFinite));
      const axis = calculateChartAxis(values, ratingAxis);
      const { minimum, maximum } = axis;
      const width = 900;
      const height = 360;
      const padding = { top: 24, right: 24, bottom: 56, left: 54 };
      const plotHeight = height - padding.top - padding.bottom;
      const x = index => padding.left + (index / Math.max(dates.length - 1, 1)) * (width - padding.left - padding.right);
      const y = value => padding.top + (1 - ((value - minimum) / (maximum - minimum))) * plotHeight;
      const svg = svgElement('svg', {
        className: 'historical-analytics-chart',
        attributes: { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': title }
      });
      svg.append(svgElement('title', { text: title }));
      axis.ticks.forEach(axisValue => {
        const yPosition = y(axisValue);
        svg.append(svgElement('line', { className: 'chart-gridline', attributes: { x1: padding.left, x2: width - padding.right, y1: yPosition, y2: yPosition } }));
        svg.append(svgElement('text', {
          className: 'chart-axis-label',
          attributes: { x: 4, y: yPosition + 4 },
          text: ratingAxis ? Math.round(axisValue) : axisValue.toFixed(axis.decimals)
        }));
      });
      dates.forEach((date, index) => {
        if (index === 0 || index === dates.length - 1 || index === Math.floor(dates.length / 2)) {
          svg.append(svgElement('text', { className: 'chart-x-label', attributes: { x: x(index), y: height - 14, 'text-anchor': 'middle' }, text: dateLabels.get(date) || date || '-' }));
        }
      });
      selected.forEach(item => {
        const validValues = item.values.filter(point => Number.isFinite(point.value));
        const segments = [];
        if (!ratingAxis && currentMode === 'season_cumulative') {
          let currentSeason = null;
          let currentSegment = [];
          validValues.forEach(point => {
            if (point.season !== currentSeason) {
              if (currentSegment.length) segments.push(currentSegment);
              currentSegment = [];
              currentSeason = point.season;
            }
            currentSegment.push(point);
          });
          if (currentSegment.length) segments.push(currentSegment);
        } else {
          segments.push(validValues);
        }

        segments.forEach(segment => {
          const points = segment.map(point => `${x(dates.indexOf(point.date)).toFixed(1)},${y(point.value).toFixed(1)}`).join(' ');
          svg.append(svgElement('polyline', { className: 'historical-chart-line', attributes: { points }, style: { stroke: colors[item.id], fill: 'none' } }));
        });

        validValues.forEach(point => {
          const circle = svgElement('circle', {
            className: 'historical-chart-point',
            attributes: { cx: x(dates.indexOf(point.date)), cy: y(point.value), r: 3 },
            style: { fill: colors[item.id], stroke: 'var(--panel)' }
          });
          const valStr = ratingAxis
            ? Math.round(point.value)
            : (item.id === 'accuracy' ? `${(point.value * 100).toFixed(1)}%` : point.value.toFixed(3));
          circle.append(svgElement('title', { text: `${point.label || point.date}: ${labels[item.id]} ${valStr}` }));
          svg.append(circle);
        });
      });
      replaceChildren(chartTarget, [svg]);
    };

    let modeSelector = null;
    if (!ratingAxis) {
      modeSelector = element('div', { className: 'chart-mode-selector', attributes: { role: 'tablist', 'aria-label': 'Darstellungsmodus' } });
      MODES.forEach(mode => {
        const btn = element('button', {
          className: `chart-mode-btn${mode.id === currentMode ? ' is-active' : ''}`,
          text: mode.label,
          attributes: { type: 'button', role: 'tab', 'aria-selected': String(mode.id === currentMode) }
        });
        btn.addEventListener('click', () => {
          if (currentMode === mode.id) return;
          currentMode = mode.id;
          modeSelector.querySelectorAll('.chart-mode-btn').forEach(b => {
            const isActive = b === btn;
            b.classList.toggle('is-active', isActive);
            b.setAttribute('aria-selected', String(isActive));
          });
          render();
        });
        modeSelector.append(btn);
      });
    }

    ids.forEach(id => {
      const inputId = `history-series-${id}`;
      const input = element('input', { attributes: { id: inputId, type: 'checkbox', checked: 'checked' } });
      input.addEventListener('change', () => {
        if (input.checked) active.add(id);
        else active.delete(id);
        render();
      });
      controls.append(element('label', { className: 'chart-toggle', attributes: { for: inputId } }, [
        input,
        element('span', { className: 'chart-toggle-swatch', style: { backgroundColor: colors[id] } }),
        element('span', { text: labels[id] })
      ]));
    });

    render();
    return element('div', { className: 'historical-chart' }, [
      element('h3', { className: 'historical-chart-title', text: title }),
      modeSelector,
      controls,
      chartTarget
    ]);
  };

  return element('div', { className: 'historical-chart-stack' }, [
    createChart('Historische Performance-Metriken', ['accuracy', 'log_loss', 'brier_score', 'calibration_error'], false),
    createChart('Historische Liga-Crossover-Ratings', ['1_2', '2_3', '3_4'], true)
  ]);
}

function weightsHistoryChart(history) {
  const pointsWithWeights = [];
  const seenWeightKeys = new Set();
  (history || []).forEach(p => {
    if (p && (p.weights || p.weights_by_system) && (!p.season || !p.season.includes('SoSe26'))) {
      if (p.key && !seenWeightKeys.has(p.key)) {
        seenWeightKeys.add(p.key);
        pointsWithWeights.push(p);
      }
    }
  });
  if (!pointsWithWeights.length) {
    return emptyState('Keine Verlaufsdaten zu Modell-Gewichten ab WiSe26/27 vorhanden.');
  }

  const SIGNALS = [
    { id: 'direct', label: 'Direkter Vergleich', color: '#2563EB', desc: 'Direkte frühere Begegnungen' },
    { id: 'common_opponent', label: 'Gemeinsame Gegner', color: '#14B8A6', desc: 'Vergleich über gemeinsame Gegner' },
    { id: 'logic', label: 'Transitiver Vergleich', color: '#A855F7', desc: 'Transitive Matchketten' },
    { id: 'form', label: 'Aktuelle Form', color: '#F97316', desc: 'Performance der letzten 5 Spiele' }
  ];

  const SYSTEMS = [
    { id: '1. Liga', label: '1. Liga', color: '#2563EB', desc: 'Isolierte Gewichte für 1. Liga' },
    { id: '2. Liga', label: '2. Liga', color: '#14B8A6', desc: 'Isolierte Gewichte für 2. Liga' },
    { id: '3. Liga', label: '3. Liga', color: '#A855F7', desc: 'Isolierte Gewichte für 3. Liga' },
    { id: '4. Liga', label: '4. Liga', color: '#F97316', desc: 'Aktives System für 4. Liga (Swiss Format)' },
    { id: 'Ligen 1–3', label: 'Ligen 1–3', color: '#6366F1', desc: 'Aktives Verbund-System für 1., 2. und 3. Liga (Round Robin)' }
  ];

  const COMPARISON_SYSTEMS = SYSTEMS.filter(s => s.id !== 'Ligen 1–3');

  function getSystemWeights(point, sysId) {
    if (point && point.weights_by_system) {
      if (point.weights_by_system[sysId]) return point.weights_by_system[sysId];
      const normalizedSys = sysId.replace(/[\u2013\u2014-]/g, '-');
      for (const [k, v] of Object.entries(point.weights_by_system)) {
        if (k.replace(/[\u2013\u2014-]/g, '-') === normalizedSys) return v;
      }
    }
    return point ? (point.weights || {}) : {};
  }

  let currentMode = 'system'; // 'system' | 'signal'
  let currentSystemId = '1. Liga';
  let currentSignalId = 'direct';

  const container = element('div', { className: 'historical-chart' });

  function render() {
    replaceChildren(container, []);

    // 1. Mode Selector (System-Ansicht vs. Signal-Vergleich)
    const modeSelector = element('div', { className: 'chart-mode-selector' }, [
      element('button', {
        className: `chart-mode-btn ${currentMode === 'system' ? 'is-active' : ''}`,
        attributes: { type: 'button' },
        text: 'System-Ansicht',
        events: {
          click: () => {
            currentMode = 'system';
            render();
          }
        }
      }),
      element('button', {
        className: `chart-mode-btn ${currentMode === 'signal' ? 'is-active' : ''}`,
        attributes: { type: 'button' },
        text: 'Signal-Vergleich',
        events: {
          click: () => {
            currentMode = 'signal';
            render();
          }
        }
      })
    ]);

    // 2. Sub-Selector (System or Signal)
    let subSelector;
    if (currentMode === 'system') {
      subSelector = element('div', { className: 'chart-mode-selector' },
        SYSTEMS.map(sys =>
          element('button', {
            className: `chart-mode-btn ${currentSystemId === sys.id ? 'is-active' : ''}`,
            attributes: { type: 'button' },
            text: sys.label,
            events: {
              click: () => {
                currentSystemId = sys.id;
                render();
              }
            }
          })
        )
      );
    } else {
      subSelector = element('div', { className: 'chart-mode-selector' },
        SIGNALS.map(sig =>
          element('button', {
            className: `chart-mode-btn ${currentSignalId === sig.id ? 'is-active' : ''}`,
            attributes: { type: 'button' },
            text: sig.label,
            events: {
              click: () => {
                currentSignalId = sig.id;
                render();
              }
            }
          })
        )
      );
    }

    const controlsBar = element('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.65rem', marginBottom: '1rem' } }, [
      modeSelector,
      subSelector
    ]);

    // 3. Summary Cards
    const latestPoint = pointsWithWeights[pointsWithWeights.length - 1];
    const summaryGrid = element('div', { className: 'weight-summary-grid' });

    if (currentMode === 'system') {
      const activeSysObj = SYSTEMS.find(s => s.id === currentSystemId) || SYSTEMS[0];
      const weightsObj = getSystemWeights(latestPoint, activeSysObj.id);

      SIGNALS.forEach(s => {
        const val = Number(weightsObj[s.id]);
        const percentStr = Number.isFinite(val) ? `${(val * 100).toFixed(2)}%` : '-';
        const delta = Number.isFinite(val) ? (val - 0.25) * 100 : 0;
        const deltaStr = delta >= 0.05
          ? `+${delta.toFixed(1)}% vs. Start`
          : delta <= -0.05
            ? `${delta.toFixed(1)}% vs. Start`
            : '±0.0% vs. Start';
        const deltaClass = delta >= 0.05 ? 'delta-positive' : delta <= -0.05 ? 'delta-negative' : 'delta-neutral';

        summaryGrid.append(element('div', { className: 'weight-summary-card' }, [
          element('div', { className: 'weight-summary-header' }, [
            element('span', { className: 'chart-toggle-swatch', style: { backgroundColor: s.color } }),
            element('strong', { text: s.label })
          ]),
          element('div', { className: 'weight-summary-value', style: { color: s.color }, text: percentStr }),
          element('div', { className: `weight-summary-delta ${deltaClass}`, text: deltaStr }),
          element('p', { className: 'weight-summary-desc', text: s.desc })
        ]));
      });
    } else {
      const activeSigObj = SIGNALS.find(s => s.id === currentSignalId) || SIGNALS[0];

      COMPARISON_SYSTEMS.forEach(sys => {
        const weightsObj = getSystemWeights(latestPoint, sys.id);
        const val = Number(weightsObj[activeSigObj.id]);
        const percentStr = Number.isFinite(val) ? `${(val * 100).toFixed(2)}%` : '-';
        const delta = Number.isFinite(val) ? (val - 0.25) * 100 : 0;
        const deltaStr = delta >= 0.05
          ? `+${delta.toFixed(1)}% vs. Start`
          : delta <= -0.05
            ? `${delta.toFixed(1)}% vs. Start`
            : '±0.0% vs. Start';
        const deltaClass = delta >= 0.05 ? 'delta-positive' : delta <= -0.05 ? 'delta-negative' : 'delta-neutral';

        summaryGrid.append(element('div', { className: 'weight-summary-card' }, [
          element('div', { className: 'weight-summary-header' }, [
            element('span', { className: 'chart-toggle-swatch', style: { backgroundColor: sys.color } }),
            element('strong', { text: sys.label })
          ]),
          element('div', { className: 'weight-summary-value', style: { color: sys.color }, text: percentStr }),
          element('div', { className: `weight-summary-delta ${deltaClass}`, text: deltaStr }),
          element('p', { className: 'weight-summary-desc', text: sys.desc })
        ]));
      });
    }

    // 4. Legend
    const legend = element('div', { className: 'chart-controls' });
    if (currentMode === 'system') {
      SIGNALS.forEach(s => {
        legend.append(element('div', { className: 'chart-toggle', style: { cursor: 'default' } }, [
          element('span', { className: 'chart-toggle-swatch', style: { backgroundColor: s.color } }),
          element('span', { text: s.label })
        ]));
      });
    } else {
      COMPARISON_SYSTEMS.forEach(sys => {
        legend.append(element('div', { className: 'chart-toggle', style: { cursor: 'default' } }, [
          element('span', {
            className: 'chart-toggle-swatch',
            style: { backgroundColor: sys.color }
          }),
          element('span', {
            text: sys.label
          })
        ]));
      });
    }

    // 5. SVG Chart
    const chartTarget = element('div', { className: 'historical-chart-target' });
    const dates = pointsWithWeights.map(p => p.key);

    const width = 900;
    const height = 360;
    const padding = { top: 24, right: 80, bottom: 50, left: 54 };
    const plotHeight = height - padding.top - padding.bottom;
    const plotWidth = width - padding.left - padding.right;

    let allSelectedValues = [];
    if (currentMode === 'system') {
      allSelectedValues = SIGNALS.flatMap(s =>
        pointsWithWeights.map(p => Number(getSystemWeights(p, currentSystemId)[s.id])).filter(Number.isFinite)
      );
    } else {
      allSelectedValues = COMPARISON_SYSTEMS.flatMap(sys =>
        pointsWithWeights.map(p => Number(getSystemWeights(p, sys.id)[currentSignalId])).filter(Number.isFinite)
      );
    }

    const maxVal = Math.max(...allSelectedValues, 0.35);
    const maximum = Math.max(0.40, Math.ceil(maxVal * 20) / 20);
    const minimum = 0;

    const x = index => padding.left + (dates.length > 1 ? (index / (dates.length - 1)) * plotWidth : plotWidth / 2);
    const y = value => padding.top + (1 - ((value - minimum) / (maximum - minimum))) * plotHeight;

    const svg = svgElement('svg', {
      className: 'historical-analytics-chart',
      attributes: { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': 'Verlauf der Modell-Gewichte' }
    });
    svg.append(svgElement('title', { text: 'Verlauf der Korrektur-Gewichte' }));

    // Y Gridlines and Labels
    const tickStep = 0.05;
    const yTicks = [];
    for (let v = 0; v <= maximum + 0.001; v += tickStep) {
      yTicks.push(Number(v.toFixed(2)));
    }
    yTicks.forEach(tickVal => {
      const yPos = y(tickVal);
      svg.append(svgElement('line', {
        className: 'chart-gridline',
        attributes: { x1: padding.left, x2: width - padding.right, y1: yPos, y2: yPos }
      }));
      svg.append(svgElement('text', {
        className: 'chart-axis-label',
        attributes: { x: 4, y: yPos + 4 },
        text: `${Math.round(tickVal * 100)}%`
      }));
    });

    // 25% Baseline
    const baselineY = y(0.25);
    svg.append(svgElement('line', {
      attributes: {
        x1: padding.left,
        x2: width - padding.right,
        y1: baselineY,
        y2: baselineY
      },
      style: {
        stroke: 'var(--muted)',
        strokeDasharray: '4 4',
        strokeWidth: '1.2',
        opacity: '0.6'
      }
    }));
    svg.append(svgElement('text', {
      className: 'chart-axis-label',
      attributes: { x: width - padding.right + 6, y: baselineY + 4 },
      style: { fill: 'var(--muted)', fontSize: '10px', opacity: '0.9' },
      text: '25%'
    }));

    // Season boundaries
    pointsWithWeights.forEach((point, index) => {
      if (index > 0 && !sameSeason(point.season, pointsWithWeights[index - 1].season)) {
        const xPos = x(index);
        svg.append(svgElement('line', {
          attributes: { x1: xPos, x2: xPos, y1: padding.top, y2: height - padding.bottom },
          style: { stroke: 'var(--line)', strokeDasharray: '4 4', strokeWidth: '1.5' }
        }));
        const seasonName = normalizeSeasonKey(point.season);
        svg.append(svgElement('text', {
          className: 'chart-x-label',
          attributes: { x: xPos + 4, y: padding.top + 14, 'text-anchor': 'start' },
          style: { fill: 'var(--muted)', fontSize: '10px', fontWeight: '700' },
          text: `${seasonName} Start`
        }));
      }
    });

    // X Axis Labels
    const labelIndices = new Set();
    if (pointsWithWeights.length <= 8) {
      pointsWithWeights.forEach((_, idx) => labelIndices.add(idx));
    } else {
      labelIndices.add(0);
      labelIndices.add(pointsWithWeights.length - 1);
      pointsWithWeights.forEach((p, idx) => {
        if (idx > 0 && !sameSeason(p.season, pointsWithWeights[idx - 1].season)) {
          labelIndices.add(idx - 1);
          labelIndices.add(idx);
        }
      });
      labelIndices.add(Math.floor(pointsWithWeights.length / 3));
      labelIndices.add(Math.floor((pointsWithWeights.length * 2) / 3));
    }

    Array.from(labelIndices).sort((a, b) => a - b).forEach(index => {
      const p = pointsWithWeights[index];
      const seasonShort = normalizeSeasonKey(p.season);
      const text = p.matchday != null ? `${seasonShort} Tag ${p.matchday}` : (p.label || p.key);
      svg.append(svgElement('text', {
        className: 'chart-x-label',
        attributes: { x: x(index), y: height - 14, 'text-anchor': 'middle' },
        text
      }));
    });

    // Draw lines & points
    if (currentMode === 'system') {
      SIGNALS.forEach(s => {
        const validPoints = pointsWithWeights
          .map((p, idx) => ({ idx, val: Number(getSystemWeights(p, currentSystemId)[s.id]), point: p }))
          .filter(item => Number.isFinite(item.val));

        if (!validPoints.length) return;

        const polylinePoints = validPoints
          .map(item => `${x(item.idx).toFixed(1)},${y(item.val).toFixed(1)}`)
          .join(' ');

        svg.append(svgElement('polyline', {
          className: 'historical-chart-line',
          attributes: { points: polylinePoints },
          style: { stroke: s.color, fill: 'none', strokeWidth: '2.5' }
        }));

        validPoints.forEach(item => {
          const circle = svgElement('circle', {
            className: 'historical-chart-point',
            attributes: { cx: x(item.idx), cy: y(item.val), r: 4 },
            style: { fill: s.color, stroke: 'var(--panel)' }
          });
          const matchdayLabel = item.point.label || item.point.key;
          circle.append(svgElement('title', {
            text: `${matchdayLabel} [${currentSystemId}]\n${s.label}: ${(item.val * 100).toFixed(1)}%`
          }));
          svg.append(circle);
        });
      });
    } else {
      const activeSigObj = SIGNALS.find(s => s.id === currentSignalId) || SIGNALS[0];
      COMPARISON_SYSTEMS.forEach(sys => {
        const validPoints = pointsWithWeights
          .map((p, idx) => ({ idx, val: Number(getSystemWeights(p, sys.id)[currentSignalId]), point: p }))
          .filter(item => Number.isFinite(item.val));

        if (!validPoints.length) return;

        const polylinePoints = validPoints
          .map(item => `${x(item.idx).toFixed(1)},${y(item.val).toFixed(1)}`)
          .join(' ');

        const lineStyle = {
          stroke: sys.color,
          fill: 'none',
          strokeWidth: '2.5'
        };

        svg.append(svgElement('polyline', {
          className: 'historical-chart-line',
          attributes: { points: polylinePoints },
          style: lineStyle
        }));

        validPoints.forEach(item => {
          const circle = svgElement('circle', {
            className: 'historical-chart-point',
            attributes: { cx: x(item.idx), cy: y(item.val), r: 4 },
            style: { fill: sys.color, stroke: 'var(--panel)' }
          });
          const matchdayLabel = item.point.label || item.point.key;
          circle.append(svgElement('title', {
            text: `${matchdayLabel}\n${sys.label} · ${activeSigObj.label}: ${(item.val * 100).toFixed(1)}%`
          }));
          svg.append(circle);
        });
      });
    }

    replaceChildren(chartTarget, [svg]);

    const titleText = currentMode === 'system'
      ? `Signal-Verlauf für System: ${currentSystemId}`
      : `System-Vergleich für Signal: ${SIGNALS.find(s => s.id === currentSignalId)?.label || currentSignalId}`;

    container.append(
      controlsBar,
      summaryGrid,
      element('h4', { style: { margin: '1rem 0 0.5rem', fontSize: '0.95rem', fontWeight: '700' }, text: titleText }),
      legend,
      chartTarget
    );
  }

  render();
  return container;
}

function matchdayDivider(matchdayKey, count) {
  const label = matchdayKey === 'unknown'
    ? 'Weitere Matches'
    : (/^\d+$/.test(matchdayKey)
      ? `Spieltag ${matchdayKey}`
      : (matchdayKey.toLowerCase().startsWith('spieltag') ? matchdayKey : `Spieltag ${matchdayKey}`));

  const countText = count === 1 ? '1 Match' : `${count} Matches`;

  return element('div', {
    className: 'home-matchday-divider',
    attributes: { 'role': 'separator', 'aria-label': label }
  }, [
    element('div', { className: 'home-matchday-badge' }, [
      svgElement('svg', {
        className: 'home-matchday-icon',
        attributes: {
          viewBox: '0 0 24 24',
          width: '13',
          height: '13',
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': '2.2',
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          'aria-hidden': 'true'
        }
      }, [
        svgElement('rect', { attributes: { x: '3', y: '4', width: '18', height: '18', rx: '2', ry: '2' } }),
        svgElement('line', { attributes: { x1: '16', y1: '2', x2: '16', y2: '6' } }),
        svgElement('line', { attributes: { x1: '8', y1: '2', x2: '8', y2: '6' } }),
        svgElement('line', { attributes: { x1: '3', y1: '10', x2: '21', y2: '10' } })
      ]),
      element('span', { className: 'home-matchday-title', text: label })
    ]),
    element('div', { className: 'home-matchday-line' }),
    element('span', { className: 'home-matchday-count', text: countText })
  ]);
}

function getMatchdayKey(match) {
  return (match?.matchday !== undefined && match?.matchday !== null && String(match.matchday).trim() !== '')
    ? String(match.matchday).trim()
    : 'unknown';
}

function compareMatchdayKeys(keyA, keyB) {
  if (keyA === 'unknown' && keyB === 'unknown') return 0;
  if (keyA === 'unknown') return 1;
  if (keyB === 'unknown') return -1;
  const numA = Number(keyA);
  const numB = Number(keyB);
  const validA = !Number.isNaN(numA) && keyA !== '';
  const validB = !Number.isNaN(numB) && keyB !== '';
  if (validA && validB) return numA - numB;
  if (validA) return -1;
  if (validB) return 1;
  return String(keyA).localeCompare(String(keyB));
}

function getLeagueModifier(match) {
  const phase = String(match.phase || '').toLowerCase().replace(/[\s-]+/g, '_');
  const leagueNumbers = String(match.league || '').match(/\d+(?:[.,]\d+)?/g) || [];
  const numbers = leagueNumbers.map(value => Number(value.replace(',', '.'))).filter(Number.isFinite);
  if (!numbers.length) return Number.MAX_SAFE_INTEGER;
  if (phase.includes('relegation') && numbers.length > 1) {
    return numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
  }
  return numbers[0];
}

function getMatchClosenessScore(match) {
  const modifier = getLeagueModifier(match);
  const winChanceDifference = Math.abs(Number(match.probability_a) - Number(match.probability_b));
  return modifier === Number.MAX_SAFE_INTEGER
    ? Number.MAX_SAFE_INTEGER
    : winChanceDifference / modifier;
}

function getRecordedMatchesCount(match, teamsById) {
  return (
    Number(teamsById[match.team_a?.id]?.matches_played || 0)
    + Number(teamsById[match.team_b?.id]?.matches_played || 0)
  );
}

/**
 * Rank matches by closeness weighted by league tier, then tie-break by league,
 * combined matches played, and match_id.
 */
function compareMatchesByRelevance(a, b, teamsById = {}) {
  const scoreDifference = getMatchClosenessScore(a) - getMatchClosenessScore(b);
  if (scoreDifference !== 0) return scoreDifference;
  const leagueDifference = getLeagueModifier(a) - getLeagueModifier(b);
  if (leagueDifference !== 0) return leagueDifference;
  const recordedMatchDifference = getRecordedMatchesCount(a, teamsById) - getRecordedMatchesCount(b, teamsById);
  if (recordedMatchDifference !== 0) return recordedMatchDifference;
  return String(a.match_id || '').localeCompare(String(b.match_id || ''));
}

/**
 * Select up to `limitPerMatchday` matches per matchday for the home page,
 * ordered by matchday ascending and relevance within each matchday.
 */
function selectHomeUpcomingMatches(matches, teamsById = {}, limitPerMatchday = 6) {
  if (!Array.isArray(matches) || !matches.length || limitPerMatchday <= 0) return [];

  const groups = new Map();
  matches.forEach(match => {
    const key = getMatchdayKey(match);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(match);
  });

  const sortedKeys = [...groups.keys()].sort(compareMatchdayKeys);
  const selected = [];

  for (const key of sortedKeys) {
    const ranked = [...groups.get(key)].sort((a, b) => compareMatchesByRelevance(a, b, teamsById));
    selected.push(...ranked.slice(0, limitPerMatchday));
  }

  return selected;
}

function renderPredictionGroups(container, matches, emptyMessage) {
  if (!container) return;
  if (!matches.length) {
    container.classList.remove('has-multiple-matchdays');
    replaceChildren(container, [emptyState(emptyMessage)]);
    return;
  }

  const sorted = [...matches].sort((a, b) => compareMatchdayKeys(getMatchdayKey(a), getMatchdayKey(b)));

  const matchdayGroups = new Map();
  sorted.forEach(match => {
    const key = getMatchdayKey(match);
    if (!matchdayGroups.has(key)) matchdayGroups.set(key, []);
    matchdayGroups.get(key).push(match);
  });

  const hasMultipleMatchdays = matchdayGroups.size > 1;
  container.classList.toggle('has-multiple-matchdays', hasMultipleMatchdays);

  if (hasMultipleMatchdays) {
    const children = [];
    matchdayGroups.forEach((groupMatches, key) => {
      children.push(matchdayDivider(key, groupMatches.length));
      groupMatches.forEach(match => children.push(card(match)));
    });
    replaceChildren(container, children);
  } else {
    replaceChildren(container, sorted.map(card));
  }
}

function card(match) {
  const probA = probabilityPercent(match.probability_a);
  const probB = probabilityPercent(match.probability_b);
  const isWinnerA = Number(match.probability_a) >= Number(match.probability_b);
  const winnerObj = isWinnerA ? match.team_a : match.team_b;
  const winnerClass = isWinnerA ? 'team-link team-link-a' : 'team-link team-link-b';
  const conf = getConfidenceInfo(match.confidence);

  const probabilityBar = element('div', { className: 'prob-bar-track', attributes: { 'aria-label': `${match.team_a.name} ${probA}, ${match.team_b.name} ${probB}` } }, [
    element('i', { className: 'prob-bar-fill-a', style: { width: boundedPercent(match.probability_a) } })
  ]);

  const matchdayStr = match.matchday !== undefined && match.matchday !== null && String(match.matchday).trim() !== ''
    ? `Spieltag ${match.matchday}`
    : 'Spieltag -';

  return element('article', { className: 'prediction-card', attributes: { 'data-matchday': String(match.matchday ?? '') } }, [
    element('div', { className: 'prediction-meta' }, [
      editableMatchDate(match),
      element('span', { className: 'prediction-meta-right' }, [
        element('span', { text: `${match.league || 'Liga'} · ` }),
        element('span', { className: 'prediction-matchday-tag', text: matchdayStr }),
        matchStatusIndicator(match)
      ])
    ]),
    element('div', { className: 'teams-line-striped' }, [
      element('div', { className: 'team-stripe team-stripe-a' }, [
        teamLink(match.team_a.id, match.team_a.name, 'team-link team-link-a')
      ]),
      element('span', { className: 'hero-vs', text: 'vs' }),
      element('div', { className: 'team-stripe team-stripe-b' }, [
        teamLink(match.team_b.id, match.team_b.name, 'team-link team-link-b')
      ])
    ]),
    probabilityBar,
    element('div', { className: 'probability-labels' }, [
      element('span', { style: { color: 'var(--blue)', fontWeight: '800' }, text: probA }),
      element('span', { style: { color: 'var(--red)', fontWeight: '800' }, text: probB })
    ]),
    element('div', { className: 'prediction-meta-bottom' }, [
      element('span', {}, [
        element('span', { className: 'muted', text: 'Prognostizierter Sieger: ' }),
        teamLink(winnerObj.id, winnerObj.name, winnerClass)
      ]),
      element('span', { className: 'confidence-text', text: `Confidence: ${conf.label}` })
    ])
  ]);
}

function showError(target, error) { replaceChildren(target, [element('p', { className: 'error', text: `${error.message}. Bitte später erneut versuchen.` })]); }

async function home() {
  const [predictions, teams, performance, predictionHistory, ratingHistory] = await Promise.all([
    load('predictions'),
    load('teams'),
    load('performance'),
    load('predictionHistory').catch(() => ({ history: [] })),
    load('ratingHistory').catch(() => ({ history: [] })),
    loadMatchDateOverrides()
  ]);

  const homeUpdated = document.querySelector('#home-updated');
  if (homeUpdated) homeUpdated.textContent = technicalDateLabel(predictions.generated_at);

  const trends = computeTeamTrends(teams.teams || [], ratingHistory);
  const teamsById = Object.fromEntries((teams.teams || []).map(team => [team.id, team]));

  // Hero match selection: rank closeness by league, then use the tie-breakers.
  let heroMatch = null;
  if (predictions.predictions?.length) {
    const sortedByScore = [...predictions.predictions].sort((a, b) => compareMatchesByRelevance(a, b, teamsById));
    heroMatch = sortedByScore[0];
    const heroContainer = document.querySelector('#hero-match-card-container');
    if (heroContainer) replaceChildren(heroContainer, [heroMatchCard(heroMatch)]);
  }

  // Upcoming matches (max 6 cards per matchday, excluding featured hero match)
  const homePreds = document.querySelector('#home-predictions');
  if (homePreds) {
    const isHeroMatch = match => Boolean(
      heroMatch && (
        (match.match_id && heroMatch.match_id)
          ? match.match_id === heroMatch.match_id
          : match === heroMatch
      )
    );
    const nonHeroMatches = (predictions.predictions || []).filter(match => !isHeroMatch(match));
    const selectedHomeMatches = selectHomeUpcomingMatches(nonHeroMatches, teamsById, 6);
    renderPredictionGroups(homePreds, selectedHomeMatches, 'Vorhersagen des nächsten Spieltags noch Ausstehend.');
  }

  // League Overview aggregation
  const leaguesMap = {};
  teams.teams.forEach(team => {
    const l = team.league || 'Andere';
    if (!leaguesMap[l]) leaguesMap[l] = { name: l, teamsCount: 0, totalMatches: 0 };
    leaguesMap[l].teamsCount++;
    leaguesMap[l].totalMatches += Number(team.matches_played || 0);
  });
  const leaguesList = Object.values(leaguesMap).sort((a, b) => a.name.localeCompare(b.name));
  const homeLeagues = document.querySelector('#home-leagues');
  if (homeLeagues) {
    replaceChildren(homeLeagues, leaguesList.map(l => element('a', { className: 'league-card', attributes: { href: `teams/team_ranking.html?league=${encodeURIComponent(l.name)}` } }, [
      element('h3', { text: l.name }),
      element('div', { className: 'league-stats' }, [
        element('div', {}, [element('strong', { text: l.teamsCount }), element('span', { text: 'Teams' })]),
        element('div', {}, [element('strong', { text: l.totalMatches }), element('span', { text: 'Spiele' })])
      ])
    ])));
  }

  // performance ranking Top 5
  const ranked = [...teams.teams]
    .filter(team => (team.matches_played || 0) > 0)
    .sort((a, b) => Number(b.power_rating ?? b.rating) - Number(a.power_rating ?? a.rating))
    .slice(0, 5);
  const homeTeams = document.querySelector('#home-teams');
  if (homeTeams) {
    replaceChildren(homeTeams, ranked.map((team, index) => {
      const trend = trends[team.id];
      const rankNum = trend?.cRank ? String(trend.cRank).padStart(2, '0') : String(index + 1).padStart(2, '0');
      const displayRating = Math.round(team.power_rating ?? team.rating);
      const ratingTitle = team.power_rating !== undefined && Math.round(team.power_rating) !== Math.round(team.rating)
        ? `Performance Rating: ${Math.round(team.power_rating)} (Glicko: ${Math.round(team.rating)})`
        : `Rating: ${Math.round(team.rating)}`;
      return element('div', { className: 'rank-item' }, [
        element('span', { className: 'rank-number', text: rankNum }),
        renderTrendBadge(trend),
        element('div', { className: 'rank-team-info' }, [
          teamLink(team.id, team.name, 'team-link rank-team-name'),
          element('div', { className: 'rank-league-sub', text: `${team.league}${team.group ? ' · Group ' + team.group : ''}` })
        ]),
        element('div', { className: 'rank-extra-stats' }, [
          element('span', { className: 'rank-stat-pill', text: `${team.matches_played || 0} Spiele` }),
          element('span', { className: 'rank-stat-pill', text: `±${Math.round(team.rating_deviation)} RD` })
        ]),
        element('div', { className: 'rank-rating-box' }, [
          element('span', { className: 'rank-rating-val', text: displayRating, attributes: { title: ratingTitle } })
        ])
      ]);
    }));
  }

  // Model Performance (with explicit evaluation period)
  const homePerf = document.querySelector('#home-performance');
  if (homePerf) {
    const performanceSeason = normalizeSeasonKey(performance.season) || '2026';
    replaceChildren(homePerf, [
      element('div', { className: 'performance-overview' }, [
        element('div', { className: 'performance-period' }, [
          element('span', { className: 'eyebrow', text: `SAISON ${performanceSeason}` }),
          element('strong', { text: `${periodDateLabel(performance.evaluation_start)} - ${periodDateLabel(performance.evaluation_end)}` }),
          element('small', { className: 'muted', text: `${performance.predictions || 0} ausgewertete Spiele` })
        ]),
        element('div', { className: 'performance-metrics' }, [
          element('article', { className: 'performance-card performance-card-primary' }, [element('div', { className: 'performance-value', text: percent(performance.accuracy) }), element('div', { className: 'performance-label', text: 'Accuracy', attributes: { title: 'Anteil der Vorhersagen, bei denen der Sieger korrekt vorhergesagt wurde.' } })]),
          element('article', { className: 'performance-card' }, [element('div', { className: 'performance-value', text: Number(performance.log_loss).toFixed(3) }), element('div', { className: 'performance-label', text: 'Logarithmischer Verlust', attributes: { title: 'Bewertet die Qualität der vorhergesagten Wahrscheinlichkeiten und bestraft falsche, sehr sichere Vorhersagen besonders stark. Kleiner = besser.' } })]),
          element('article', { className: 'performance-card' }, [element('div', { className: 'performance-value', text: Number(performance.brier_score).toFixed(3) }), element('div', { className: 'performance-label', text: 'Brier-Wert', attributes: { title: 'Misst den durchschnittlichen quadratischen Fehler zwischen vorhergesagter Wahrscheinlichkeit und tatsächlichem Ergebnis. Kleiner = besser.' } })]),
          element('article', { className: 'performance-card' }, [element('div', { className: 'performance-value', text: Number(performance.calibration_error).toFixed(3) }), element('div', { className: 'performance-label', text: 'Kalibrierungsfehler', attributes: { title: 'Zeigt, wie gut die vorhergesagten Wahrscheinlichkeiten mit den tatsächlich eingetretenen Häufigkeiten übereinstimmen. Kleiner = besser.' } })])
        ])
      ])
    ]);
  }

  // Recent Results
  const homeResults = document.querySelector('#home-results');
  if (homeResults && predictionHistory.history?.length) {
    const list = predictionHistory.history.slice(-5).reverse();
    const rows = list.map(item => {
      const predA = probabilityPercent(item.probability_a);
      const predB = probabilityPercent(item.probability_b);
      const scoreStr = (item.score_a != null && item.score_b != null) ? `${item.score_a} - ${item.score_b}` : 'Final';
      const isCorrect = item.correct;
      const predictedWinnerId = Number(item.probability_a) >= Number(item.probability_b) ? item.team_a_id : item.team_b_id;
      const predictedWinner = teamsById[predictedWinnerId];

      return element('div', { className: 'result-row' }, [
        element('div', { className: 'result-match' }, [
          teamLink(item.team_a_id, item.team_a, 'team-link'),
          element('span', { className: 'muted', text: ' vs ' }),
          teamLink(item.team_b_id, item.team_b, 'team-link'),
          element('br'),
          element('small', { className: 'muted', text: dateLabel(item.date) }),
          element('small', { className: 'muted', text: matchContextLabel(item) })
        ]),
        element('div', { className: 'result-prediction' }, [
          element('small', { className: 'muted', text: 'Vorhersage' }),
          element('strong', { text: `${predA} vs ${predB}` })
        ]),
        element('div', { className: 'result-predicted-winner' }, [
          element('small', { className: 'muted', text: 'Prognostizierter Sieger' }),
          element('strong', { text: teamAbbreviation(predictedWinner) })
        ]),
        element('div', { className: 'result-score' }, [
          element('small', { className: 'muted', text: 'Ergebnis' }),
          element('strong', { text: scoreStr })
        ]),
        element('span', { className: `status-tag ${isCorrect ? 'correct' : 'incorrect'}`, text: isCorrect ? 'Richtig' : 'Falsch' })
      ]);
    });

    replaceChildren(homeResults, [
      element('div', { className: 'results-panel-wrap' }, rows)
    ]);
  }
}

async function predictionsPage() {
  const [data] = await Promise.all([
    load('predictions'),
    loadMatchDateOverrides()
  ]);
  const list = document.querySelector('#prediction-list');
  const fields = [['prediction-league', 'league']];
  fields.forEach(([id, key]) => {
    const select = document.querySelector(`#${id}`);
    if (select) select.append(...[...new Set(data.predictions.map(item => item[key]).filter(Boolean))].sort().map(value => element('option', { text: value, attributes: { value } })));
  });
  const render = () => {
    const filtered = data.predictions.filter(item => fields.every(([id,key]) => {
      const el = document.querySelector(`#${id}`);
      return !el || !el.value || el.value === item[key];
    }));
    renderPredictionGroups(list, filtered, 'Keine Vorhersagen entsprechen diesen Filtern.');
  };
  fields.forEach(([id]) => document.querySelector(`#${id}`)?.addEventListener('change', render));
  render();
}

function updateRankingMatchdayNotice(predictionsData) {
  const noteEl = document.getElementById('ranking-matchday-note');
  if (!noteEl) return;

  const shiftedMatches = (predictionsData?.predictions || []).filter(match => {
    const matchId = match?.match_id ? String(match.match_id) : '';
    if (!matchId) return false;
    const standardIso = toIsoDate(typeof match.date === 'string' ? match.date : '');
    const overrideIso = matchDateOverrides[matchId]?.date;
    if (!standardIso || !isValidIsoDate(overrideIso)) return false;
    return isoWeekKey(overrideIso) > isoWeekKey(standardIso);
  });

  if (!shiftedMatches.length) {
    noteEl.hidden = true;
    replaceChildren(noteEl, []);
    scheduleDataStampPosition();
    return;
  }

  const groups = new Map();
  shiftedMatches.forEach(match => {
    const md = match.matchday ? String(match.matchday) : '';
    const league = match.league ? String(match.league) : '';
    const key = `${md}|${league}`;
    const entry = groups.get(key) || { matchday: md, league, count: 0 };
    entry.count += 1;
    groups.set(key, entry);
  });

  const parts = [...groups.values()]
    .sort((a, b) => (Number(a.matchday) || 0) - (Number(b.matchday) || 0) || a.league.localeCompare(b.league))
    .map(({ count, matchday, league }) => {
      const noun = count === 1 ? 'Match' : 'Matches';
      const verb = count === 1 ? 'wurde' : 'wurden';
      const mdPart = matchday ? ` von Spieltag ${matchday}` : '';
      const leaguePart = league ? ` aus der ${league}` : '';
      return `${count} ${noun}${mdPart}${leaguePart} ${verb} noch nicht gespielt.`;
    });

  replaceChildren(noteEl, [
    element('strong', { text: 'Hinweis:' }),
    document.createTextNode(` ${parts.join(' ')}`)
  ]);
  noteEl.hidden = false;
  scheduleDataStampPosition();
}

async function teamsPage() {
  const [data, ratingHistory, performanceHistory, predictionsData] = await Promise.all([
    load('teams'),
    load('ratingHistory').catch(() => ({ history: [] })),
    load('performanceHistory').catch(() => ({ history: [] })),
    load('predictions').catch(() => ({ predictions: [] })),
    loadMatchDateOverrides()
  ]);

  updateRankingMatchdayNotice(predictionsData);
  document.addEventListener('fulow:match-dates-updated', () => {
    updateRankingMatchdayNotice(predictionsData);
  });

  const topMatchday = data.matchday || Math.max(...(data.teams || []).map(t => t.matchday || 0), 0);

  const trends = computeTeamTrends(data.teams || [], ratingHistory);
  const leagueThresholds = currentLeagueThresholds(data, performanceHistory);
  const leagueSigmas = currentLeagueSigmas(data, performanceHistory);
  const currentSeason = data.season || data.teams.find(team => team.season)?.season;

  const resolveRatingDate = targetMatchday => {
    const mdStr = String(targetMatchday);

    if (data.matchday_timestamps && data.matchday_timestamps[mdStr]) {
      return data.matchday_timestamps[mdStr];
    }
    if (ratingHistory?.matchday_timestamps && ratingHistory.matchday_timestamps[mdStr]) {
      return ratingHistory.matchday_timestamps[mdStr];
    }

    if (String(topMatchday) === mdStr) {
      if (data.rating_updated_at) return data.rating_updated_at;
      if (data.generated_at) return data.generated_at;
    }

    const perfEntry = (performanceHistory.history || []).slice().reverse().find(row =>
      (!currentSeason || sameSeason(row.season, currentSeason)) && String(row.matchday) === mdStr && row.date
    );
    if (perfEntry?.date) return perfEntry.date;

    const ratingEntry = (ratingHistory.history || []).slice().reverse().find(row =>
      (!currentSeason || sameSeason(row.season, currentSeason)) && String(row.matchday) === mdStr && row.date
    );
    if (ratingEntry?.date) return ratingEntry.date;

    if (data.rating_date) return data.rating_date;

    const lastRating = (ratingHistory.history || []).slice().reverse().find(row => row.date);
    if (lastRating?.date) return lastRating.date;

    return data.rating_updated_at || data.generated_at;
  };

  const updateHomeUpdated = targetMatchday => {
    const homeUpdated = document.querySelector('#home-updated');
    if (homeUpdated) {
      const standDate = resolveRatingDate(targetMatchday);
      homeUpdated.textContent = technicalDateLabel(standDate);
    }
  };

  updateHomeUpdated(topMatchday);
  const table = document.querySelector('#team-table');
  const leagueSelect = document.querySelector('#team-league');
  const histogram = document.querySelector('#rating-histogram');
  const rangeSelect = document.querySelector('#rating-range');
  const urlLeague = new URLSearchParams(window.location.search).get('league');

  if (leagueSelect) {
    const leagues = [...new Set(data.teams.map(t => t.league).filter(Boolean))].sort();
    leagueSelect.append(...leagues.map(l => element('option', { text: l, attributes: { value: l } })));
    if (urlLeague && leagues.includes(urlLeague)) {
      leagueSelect.value = urlLeague;
    }
  }

  const render = () => {
    const query = (document.querySelector('#team-search')?.value || '').toLowerCase();
    const sort = document.querySelector('#team-sort')?.value || 'rating';
    const selectedLeague = leagueSelect ? leagueSelect.value : (urlLeague || '');

    const teams = data.teams
      .filter(team => !currentSeason || !team.season || sameSeason(team.season, currentSeason))
      .filter(team => team.name.toLowerCase().includes(query))
      .filter(team => !selectedLeague || team.league === selectedLeague)
      .sort((a,b) => sort === 'name' ? a.name.localeCompare(b.name) : sort === 'matches' ? b.matches_played - a.matches_played : (Number(b.power_rating ?? b.rating) - Number(a.power_rating ?? a.rating)));

    const standPillText = document.querySelector('#ranking-stand-text');
    if (standPillText) {
      const groupStandMap = {};
      teams.forEach(t => {
        if (!t.matchday) return;
        const grp = t.league ? `${t.league}${t.group ? ` Gruppe ${t.group}` : ''}` : 'Gesamt';
        groupStandMap[grp] = t.matchday;
      });

      const uniqueMds = [...new Set(Object.values(groupStandMap))].sort((a, b) => b - a);
      const activeMd = uniqueMds.length ? uniqueMds[0] : topMatchday;
      updateHomeUpdated(activeMd);
      if (!uniqueMds.length) {
        standPillText.textContent = topMatchday ? `Spieltag ${topMatchday}` : 'Vor Saisonstart';
      } else if (uniqueMds.length === 1) {
        standPillText.textContent = `Spieltag ${uniqueMds[0]}`;
      } else {
        const maxMd = uniqueMds[0];
        const minMd = uniqueMds[uniqueMds.length - 1];
        const exceptions = Object.entries(groupStandMap)
          .filter(([, md]) => md !== maxMd)
          .map(([grp, md]) => `${grp}: Spieltag ${md}`);

        if (selectedLeague) {
          const groupList = Object.entries(groupStandMap)
            .map(([grp, md]) => {
              const grpName = grp.replace(selectedLeague, '').trim();
              return `${grpName || grp}: Spieltag ${md}`;
            });
          standPillText.textContent = groupList.join(' · ');
        } else if (exceptions.length) {
          standPillText.textContent = `Spieltag ${maxMd} (${exceptions.join(', ')})`;
        } else {
          standPillText.textContent = `Spieltag ${minMd}–${maxMd}`;
        }
      }
    }

    if (table) {
      const rows = [];
      const thresholds = sort === 'rating' ? [
        ['1/2', Number(leagueThresholds['1_2'])],
        ['2/3', Number(leagueThresholds['2_3'])],
        ['3/4', Number(leagueThresholds['3_4'])]
      ].filter(([, value]) => Number.isFinite(value)) : [];
      const highlightedTeamIds = new Set();
      const highlightedTopTeamIds = new Set();
      const highlightedBottomTeamIds = new Set();
      const getTeamRating = team => Number(team.power_rating ?? team.rating);
      thresholds.forEach(([zone, threshold]) => {
        const sigma = leagueSigmas[zone.replace('/', '_')] || 200;
        const boundary = teams.findIndex(team => getTeamRating(team) <= threshold);
        const boundaryIndex = boundary < 0 ? teams.length : boundary;
        if (boundaryIndex === 0 || boundaryIndex === teams.length) return;
        const candidates = teams.filter(team =>
          Math.abs(getTeamRating(team) - threshold) <= sigma
        );
        const thresholdTeamIds = new Set();
        [teams[boundaryIndex - 1], teams[boundaryIndex], ...candidates]
          .filter(Boolean)
          .forEach(team => {
            highlightedTeamIds.add(team.id);
            thresholdTeamIds.add(team.id);
          });
        const highlightedIndexes = teams
          .map((team, index) => thresholdTeamIds.has(team.id) ? index : -1)
          .filter(index => index >= 0);
        if (highlightedIndexes.length) {
          highlightedTopTeamIds.add(teams[Math.min(...highlightedIndexes)].id);
          highlightedBottomTeamIds.add(teams[Math.max(...highlightedIndexes)].id);
        }
      });

      teams.forEach((team, index) => {
        thresholds.forEach(([zone, threshold]) => {
          const boundaryIndex = teams.findIndex(item => getTeamRating(item) <= threshold);
          if (boundaryIndex > 0 && boundaryIndex < teams.length && boundaryIndex === index) {
            rows.push(element('tr', { className: 'ranking-crosszone-row' }, [
              element('td', {
                className: 'ranking-crosszone-label',
                text: `predicted league crosszone ${zone} → ${Math.round(threshold)} ±${Math.round(leagueSigmas[zone.replace('/', '_')] || 200)}`,
                attributes: { colspan: '8' }
              })
            ]));
          }
        });
        const trend = trends[team.id];
        const rowClasses = [];
        if (highlightedTeamIds.has(team.id)) rowClasses.push('ranking-crosszone-team');
        if (highlightedTopTeamIds.has(team.id)) rowClasses.push('ranking-crosszone-top');
        if (highlightedBottomTeamIds.has(team.id)) rowClasses.push('ranking-crosszone-bottom');
        const rankText = trend?.cRank !== null && trend?.cRank !== undefined ? String(trend.cRank) : '-';
        rows.push(element('tr', {
          className: rowClasses.join(' ')
        }, [
          element('td', { text: rankText }),
          element('td', { className: 'trend-column' }, [renderTrendBadge(trend)]),
          element('td', {}, [
            teamLink(team.id, team.name, 'team-link'),
            element('small', { className: 'team-abbreviation', text: ` (${teamAbbreviation(team)})` }),
            element('br'),
            element('small', {
              className: 'muted',
              text: [
                team.group ? `Group ${team.group}` : '',
                team.matchday ? `Stand: Spieltag ${team.matchday}` : ''
              ].filter(Boolean).join(' · ')
            })
          ]),
          element('td', { text: team.league }),
          element('td', {
            text: Math.round(team.power_rating ?? team.rating),
            attributes: {
              title: team.power_rating !== undefined && Math.round(team.power_rating) !== Math.round(team.rating)
                ? `Power-Rating: ${Math.round(team.power_rating)} (Glicko: ${Math.round(team.rating)}) · Stand: Spieltag ${team.matchday || '-'}`
                : `Rating: ${Math.round(team.rating)} · Stand: Spieltag ${team.matchday || '-'}`
            }
          }),
          element('td', { text: predictedSustainableLevel(team) }),
          element('td', { text: Math.round(team.rating_deviation) }),
          element('td', { text: team.matches_played })
        ]));
      });
      replaceChildren(table, rows.length ? rows : [
        element('tr', {}, [
          element('td', { className: 'empty-state', text: 'Keine Teams gefunden.', attributes: { colspan: '8' } })
        ])
      ]);
    }

    const histogramTeams = teams.filter(team => !currentSeason || sameSeason(team.season, currentSeason));
    if (histogram) replaceChildren(histogram, [ratingHistogram(histogramTeams, Number(rangeSelect?.value) || 100, leagueThresholds)]);
  };

  document.querySelector('#team-search')?.addEventListener('input', render);
  document.querySelector('#team-sort')?.addEventListener('change', render);
  leagueSelect?.addEventListener('change', render);
  rangeSelect?.addEventListener('change', render);
  render();
}

function ratingHistogram(teams, bucketSize, leagueThresholds = {}) {
  if (!teams.length) return emptyState('Für diese Auswahl sind keine Ratings verfügbar.');

  const width = 760;
  const height = 330;
  const padding = { top: 24, right: 24, bottom: 72, left: 52 };
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  const ratings = teams.map(team => Number(team.power_rating ?? team.rating)).filter(Number.isFinite);
  const minRating = 0;
  const maxRating = Math.floor(Math.max(...ratings) / bucketSize) * bucketSize;
  const buckets = [];

  for (let start = minRating; start <= maxRating; start += bucketSize) {
    buckets.push({ start, end: start + bucketSize, count: 0 });
  }
  ratings.forEach(rating => {
    const index = Math.min(Math.floor((rating - minRating) / bucketSize), buckets.length - 1);
    buckets[index].count++;
  });

  const maxCount = Math.max(...buckets.map(bucket => bucket.count), 1);
  const barGap = Math.min(12, plotWidth / buckets.length * 0.18);
  const barWidth = Math.max(2, (plotWidth - barGap * Math.max(buckets.length - 1, 0)) / buckets.length);
  const labelStep = Math.max(1, Math.ceil(buckets.length / 10));
  const chart = svgNode('svg', {
    class: 'rating-histogram',
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': `Histogramm der Ratings von ${teams.length} Teams in Bereichen von ${bucketSize} Punkten`
  });
  const title = svgNode('title');
  title.textContent = `Verteilung der Team-Ratings, Bereiche von ${bucketSize} Punkten`;
  chart.append(title);

  const ratingX = rating => padding.left + (rating / (maxRating + bucketSize)) * plotWidth;
  const transitionBands = [
    ['4. Liga', 0, Number(leagueThresholds['3_4']), 'histogram-league-band-4'],
    ['3. Liga', Number(leagueThresholds['3_4']), Number(leagueThresholds['2_3']), 'histogram-league-band-3'],
    ['2. Liga', Number(leagueThresholds['2_3']), Number(leagueThresholds['1_2']), 'histogram-league-band-2'],
    ['1. Liga', Number(leagueThresholds['1_2']), maxRating + bucketSize, 'histogram-league-band-1']
  ].filter(([, start, end]) => Number.isFinite(start) && Number.isFinite(end) && end > start);
  transitionBands.forEach(([name, start, end, className]) => {
    const left = Math.max(padding.left, ratingX(start));
    const right = Math.min(width - padding.right, ratingX(end));
    if (right <= left) return;
    const band = svgNode('rect', {
      class: className,
      x: left,
      y: padding.top,
      width: right - left,
      height: plotHeight
    });
    band.append(svgNode('title'));
    band.lastChild.textContent = `${name} Übergangsbereich: Rating ${Math.round(start)}-${Math.round(end)}`;
    chart.append(band);
  });

  [0, 0.5, 1].forEach(ratio => {
    const y = padding.top + plotHeight - ratio * plotHeight;
    chart.append(
      svgNode('line', { class: 'histogram-gridline', x1: padding.left, y1: y, x2: width - padding.right, y2: y }),
      svgNode('text', { class: 'histogram-axis-label', x: padding.left - 10, y: y + 4, 'text-anchor': 'end' })
    );
    chart.lastChild.textContent = String(Math.round(maxCount * ratio));
  });

  buckets.forEach((bucket, index) => {
    const barHeight = bucket.count / maxCount * plotHeight;
    const x = padding.left + index * (barWidth + barGap);
    const y = padding.top + plotHeight - barHeight;
    const bar = svgNode('rect', {
      class: 'histogram-bar',
      x,
      y,
      width: barWidth,
      height: Math.max(barHeight, bucket.count ? 2 : 0),
      rx: 3
    });

    bar.append(svgNode('title'));
    bar.lastChild.textContent = `${bucket.start}-${bucket.end - 1}: ${bucket.count} team${bucket.count === 1 ? '' : 's'}`;
    chart.append(bar);

    if (index % labelStep === 0 || index === buckets.length - 1) {
      const label = svgNode('text', {
        class: 'histogram-x-label',
        x: x + barWidth / 2,
        y: height - padding.bottom + 22,
        'text-anchor': 'middle'
      });
      label.textContent = bucket.start.toLocaleString();
      chart.append(label);
    }

  });

  transitionBands.forEach(([name, start, end]) => {
    [start, end].forEach(value => {
      if (value <= 0 || value >= maxRating + bucketSize) return;
      const x = ratingX(value);
      chart.append(svgNode('line', {
        class: 'histogram-league-threshold',
        x1: x, y1: padding.top, x2: x, y2: padding.top + plotHeight
      }));
    });
    const labelValue = (Math.max(start, 0) + end) / 2;
    if (labelValue >= 0 && labelValue <= maxRating + bucketSize) {
      const label = svgNode('text', {
        class: 'histogram-league-label',
        x: ratingX(labelValue),
        y: padding.top + 14,
        'text-anchor': 'middle'
      });
      const rangeLabel = start <= 0
        ? `0-${Math.round(end)}`
        : end >= maxRating + bucketSize
          ? `ab ${Math.floor(start) + 1}`
          : `${Math.floor(start) + 1}-${Math.floor(end)}`;
      label.textContent = `${name} ${rangeLabel}`;
      chart.append(label);
    }
  });

  chart.append(
    svgNode('line', { class: 'histogram-axis', x1: padding.left, y1: padding.top + plotHeight, x2: width - padding.right, y2: padding.top + plotHeight }),
    svgNode('text', { class: 'histogram-axis-title', x: padding.left + plotWidth / 2, y: height - 14, 'text-anchor': 'middle' })
  );
  chart.lastChild.textContent = 'Ratingpunkte (Beginn des Bereichs)';
  chart.append(
    svgNode('text', { class: 'histogram-axis-title', x: 15, y: padding.top + plotHeight / 2, 'text-anchor': 'middle', transform: `rotate(-90 15 ${padding.top + plotHeight / 2})` })
  );
  chart.lastChild.textContent = 'Anzahl der Teams';

  return element('div', { className: 'histogram-chart-wrap' }, [chart]);
}

function svgNode(name, attributes = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, String(value)));
  return node;
}

let chartClipId = 0;

function lineChart(series, label, chartInfo = {}) {
  const preparedSeries = series.map(item => ({
    ...item,
    rows: item.rows.map((row, index) => ({ ...row, chartIndex: index }))
  }));
  const pointCount = Math.max(...preparedSeries.map(item => item.rows.length));
  const values = [
    ...preparedSeries.flatMap(item => item.rows.map(row => Number(row.rating))),
    ...(chartInfo.extraValues || []).map(Number)
  ].filter(Number.isFinite);
  const rawMinimum = Math.min(...values);
  const rawMaximum = Math.max(...values);
  const roughTickStep = (rawMaximum - rawMinimum) / 7;
  const tickMagnitude = 10 ** Math.floor(Math.log10(Math.max(roughTickStep, 1)));
  const normalizedTickStep = roughTickStep / tickMagnitude;
  const tickFactor = normalizedTickStep <= 1 ? 1 : normalizedTickStep <= 2 ? 2 : normalizedTickStep <= 5 ? 5 : 10;
  const tickStep = tickFactor * tickMagnitude;
  const minimum = Math.floor(rawMinimum / tickStep) * tickStep;
  const maximum = Math.max(Math.ceil(rawMaximum / tickStep) * tickStep, minimum + tickStep);
  const range = maximum - minimum;
  const width = 720;
  const height = 280;
  const padding = { top: 24, right: 24, bottom: 42, left: 52 };
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  const x = index => padding.left + (index / Math.max(pointCount - 1, 1)) * plotWidth;
  const y = value => padding.top + (1 - (value - minimum) / range) * plotHeight;
  const zoneSeries = chartInfo.zoneSeries || [];
  const gameLabel = index => {
    const row = preparedSeries[0]?.rows[index];
    if (row?.event_type === 'wildcard_start') return row.label || 'Wildcard';
    if (row?.event_type === 'season_start') return row.label || 'Saisonbeginn';
    return row?.label || (index === 0 ? 'Startwert' : `Spiel ${index}`);
  };
  const svg = svgNode('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': label, class: 'line-chart' });
  const clipId = `chart-plot-clip-${chartClipId++}`;
  const definitions = svgNode('defs');
  const clipPath = svgNode('clipPath', { id: clipId });
  clipPath.append(svgNode('rect', {
    x: padding.left,
    y: padding.top,
    width: plotWidth,
    height: plotHeight
  }));
  definitions.append(clipPath);
  svg.append(definitions);
  svg.append(svgNode('line', { x1: padding.left, y1: padding.top, x2: padding.left, y2: height - padding.bottom, class: 'chart-axis' }), svgNode('line', { x1: padding.left, y1: height - padding.bottom, x2: width - padding.right, y2: height - padding.bottom, class: 'chart-axis' }));
  for (let value = minimum; value <= maximum; value += tickStep) {
    const guide = svgNode('line', { x1: padding.left, y1: y(value), x2: width - padding.right, y2: y(value), class: 'chart-guide' });
    const text = svgNode('text', { x: 4, y: y(value) + 4, class: 'chart-label' });
    text.textContent = Math.round(value);
    svg.append(guide, text);
  }
  const thresholds = [
    ['1. Liga', '2. Liga', Number(chartInfo.thresholds?.['1_2'])],
    ['2. Liga', '3. Liga', Number(chartInfo.thresholds?.['2_3'])],
    ['3. Liga', '4. Liga', Number(chartInfo.thresholds?.['3_4'])]
  ].filter(([, , value]) => Number.isFinite(value) && value >= minimum && value <= maximum);
  if (!zoneSeries.length) thresholds.forEach(([upperLeague, lowerLeague, value]) => {
    const thresholdY = y(value);
    const line = svgNode('line', {
      x1: padding.left,
      y1: thresholdY,
      x2: width - padding.right,
      y2: thresholdY,
      class: 'chart-league-threshold'
    });
    const ratingLabel = svgNode('text', {
      x: padding.left - 8,
      y: thresholdY + 4,
      'text-anchor': 'end',
      class: 'chart-league-threshold-label'
    });
    ratingLabel.textContent = Math.round(value);
    const upperLabel = svgNode('text', {
      x: padding.left + 8,
      y: thresholdY - 7,
      class: 'chart-league-threshold-label'
    });
    upperLabel.textContent = upperLeague;
    const lowerLabel = svgNode('text', {
      x: padding.left + 8,
      y: thresholdY + 15,
      class: 'chart-league-threshold-label'
    });
    lowerLabel.textContent = lowerLeague;
    svg.append(line, ratingLabel, upperLabel, lowerLabel);
  });
  const labelStep = Math.max(1, Math.ceil(pointCount / 8));
  const labelIndices = [];
  for (let i = 0; i < pointCount; i += labelStep) labelIndices.push(i);
  if (labelIndices[labelIndices.length - 1] !== pointCount - 1) labelIndices.push(pointCount - 1);
  const specialIndices = new Set(
    (preparedSeries[0]?.rows || [])
      .filter(row => ['wildcard_start', 'season_start'].includes(row.event_type))
      .map(row => row.chartIndex)
  );
  labelIndices.forEach(index => {
    if (specialIndices.has(index)) return;
    const grid = svgNode('line', { x1: x(index), y1: padding.top, x2: x(index), y2: height - padding.bottom, class: 'chart-grid' });
    const text = svgNode('text', { x: x(index), y: height - 12, 'text-anchor': 'middle', class: 'chart-label' });
    text.textContent = gameLabel(index);
    svg.append(grid, text);
  });
  const transitionRows = preparedSeries[0]?.rows.filter(row => (
    row.event_type === 'wildcard_start'
    || row.event_type === 'season_start'
  )) || [];
  transitionRows.forEach(row => {
    const separator = svgNode('line', {
      x1: x(row.chartIndex),
      y1: padding.top,
      x2: x(row.chartIndex),
      y2: height - padding.bottom,
      class: `chart-season-boundary ${row.event_type}`
    });
    const boundaryLabel = svgNode('text', {
      x: ['wildcard_start', 'season_start'].includes(row.event_type)
        ? x(row.chartIndex)
        : x(row.chartIndex) + 5,
      y: ['wildcard_start', 'season_start'].includes(row.event_type)
        ? padding.top - 8
        : padding.top + 13,
      ...(['wildcard_start', 'season_start'].includes(row.event_type)
        ? { 'text-anchor': 'middle' }
        : {}),
      class: `chart-season-label ${row.event_type}`
    });
    const seasonLabel = normalizeSeasonKey(row.season);
    boundaryLabel.textContent = row.event_type === 'wildcard_start'
      ? `Wildcard ${seasonLabel}`
      : row.event_type === 'season_start'
        ? `Saison ${seasonLabel}`
        : row.label || formatSeasonLabel(row.season) || 'Saisonwechsel';
    const title = svgNode('title');
    title.textContent = row.event_type === 'wildcard_start'
      ? `Wildcard-Start · ${formatSeasonLabel(row.season)}`
      : `Saisonbeginn · ${formatSeasonLabel(row.season)}`;
    separator.append(title);
    svg.append(separator, boundaryLabel);
    if (
      row.event_type === 'season_start'
      && preparedSeries[0].rows
        .find(candidate => candidate.chartIndex === row.chartIndex)
        ?.source === 'carryover'
    ) {
      const qualified = row.wildcard_status === 'qualified';
      let previousIndex = row.chartIndex - 1;
      if (!qualified) {
        while (
          previousIndex >= 0
          && sameSeason(preparedSeries[0].rows[previousIndex].season, row.season)
          && preparedSeries[0].rows[previousIndex].event_type !== 'wildcard_start'
        ) previousIndex -= 1;
        if (
          previousIndex >= 0
          && preparedSeries[0].rows[previousIndex].event_type === 'wildcard_start'
        ) previousIndex -= 1;
      }
      const previousRow = preparedSeries[0]?.rows[previousIndex];
      if (!previousRow) return;
      svg.append(svgNode('line', {
        x1: x(previousRow.chartIndex),
        y1: y(previousRow.rating),
        x2: x(row.chartIndex),
        y2: y(row.rating),
        class: 'chart-season-transition-line season_adjustment'
      }));
    }
  });
  preparedSeries.forEach(item => {
    item.rows
      .filter(row => row.wildcard_transition_start)
      .forEach(row => {
        const markerIndex = row.chartIndex - 1;
        if (markerIndex < 0) return;
        const separator = svgNode('line', {
          x1: x(markerIndex),
          y1: padding.top,
          x2: x(markerIndex),
          y2: height - padding.bottom,
          class: 'chart-season-boundary wildcard_start'
        });
        const boundaryLabel = svgNode('text', {
          x: x(markerIndex),
          y: padding.top - 8,
          'text-anchor': 'middle',
          class: 'chart-season-label wildcard_start'
        });
        const seasonLabel = normalizeSeasonKey(row.season);
        boundaryLabel.textContent = `Wildcard ${seasonLabel}`;
        const title = svgNode('title');
        title.textContent = `Wildcard-Start · ${formatSeasonLabel(row.season)} · Rating ${Math.round(row.wildcard_start_rating)}`;
        separator.append(title);
        svg.append(separator, boundaryLabel);
      });
  });
  preparedSeries.forEach((item, seriesIndex) => {
    item.rows.forEach((row, index) => {
      if (!row.wildcard_transition_start || index === 0) return;
      const previous = item.rows[index - 1];
      svg.append(svgNode('line', {
        x1: x(previous.chartIndex),
        y1: y(previous.rating),
        x2: x(row.chartIndex),
        y2: y(row.rating),
        class: 'chart-line chart-line-wildcard chart-line-wildcard-transition'
      }));
    });
    const seasonGroups = [];
    item.rows.forEach(row => {
      const key = row.season || 'unknown';
      let group = seasonGroups.find(candidate => candidate.key === key);
      if (!group) {
        group = { key, rows: [] };
        seasonGroups.push(group);
      }
      group.rows.push(row);
    });
    seasonGroups.forEach(group => {
      for (let index = 1; index < group.rows.length; index += 1) {
        const previous = group.rows[index - 1];
        const current = group.rows[index];
        const wildcardStart = previous.event_type === 'wildcard_start'
          && current.rating_source === 'wildcard';
        const seasonStart = previous.event_type === 'season_start'
          && current.rating_source !== 'wildcard';
        if (
          (previous.event_type === 'wildcard_start' && !wildcardStart)
          || current.event_type === 'season_start'
          || (previous.event_type === 'season_start' && !seasonStart)
        ) {
          continue;
        }
        const wildcard = previous.rating_source === 'wildcard'
          || current.rating_source === 'wildcard';
        const qualifiedWildcard = previous.wildcard_transition_start
          || current.wildcard_transition_start
          || previous.wildcard_qualified
          || current.wildcard_qualified;
        svg.append(svgNode('line', {
          x1: x(previous.chartIndex),
          y1: y(previous.rating),
          x2: x(current.chartIndex),
          y2: y(current.rating),
          class: `chart-line chart-line-${seriesIndex}${wildcard ? ' chart-line-wildcard' : ''}${qualifiedWildcard ? ' chart-line-wildcard-transition' : ''}`
        }));
      }
    });
    item.rows.forEach(row => {
      const isTransition = ['wildcard_start', 'season_start'].includes(row.event_type);
      if (row.hide_transition_point) return;
      const circle = svgNode('circle', {
        cx: x(row.chartIndex),
        cy: y(row.rating),
        r: isTransition ? 6 : 4,
        class: `${isTransition ? 'chart-transition' : 'chart-point'} chart-line-${seriesIndex} ${row.event_type || 'match'}`
      });
      const before = Number.isFinite(Number(row.rating_before))
        ? `, from ${Math.round(row.rating_before)}`
        : '';
      circle.setAttribute('aria-label', isTransition
        ? `${row.label || row.event_type}, ${row.season || 'season'}, rating ${Math.round(row.rating)}${before}, no match`
        : `${item.name}, ${gameLabel(row.chartIndex)}, ${dateLabel(row.date)}, rating ${Math.round(row.rating)}`);
      const title = svgNode('title');
      title.textContent = isTransition
        ? `${row.label || row.event_type} · ${row.season || 'season'} · ${before ? `${Math.round(row.rating_before)} → ` : ''}${Math.round(row.rating)} · no match`
        : `${item.name} · ${gameLabel(row.chartIndex)} · ${dateLabel(row.date)} · rating ${Math.round(row.rating)}`;
      circle.append(title);
      svg.append(circle);
    });
  });
  zoneSeries.forEach(zone => {
    const points = zone.points.filter(point => Number.isFinite(Number(point.rating)));
    if (!points.length) return;
    const zoneX = chartIndex => x(chartIndex - 0.5);
    const pathParts = [`M ${zoneX(points[0].chartIndex)} ${y(points[0].rating)}`];
    for (let index = 1; index < points.length; index += 1) {
      const point = points[index];
      const previous = points[index - 1];
      pathParts.push(
        `L ${zoneX(point.chartIndex)} ${y(previous.rating)}`,
        `L ${zoneX(point.chartIndex)} ${y(point.rating)}`
      );
    }
    const lastPoint = points[points.length - 1];
    const chartEnd = x(pointCount - 1);
    if (zoneX(lastPoint.chartIndex) < chartEnd) {
      pathParts.push(`L ${chartEnd} ${y(lastPoint.rating)}`);
    }
    const path = svgNode('path', {
      d: pathParts.join(' '),
      class: 'chart-historical-zone',
      'clip-path': `url(#${clipId})`
    });
    const title = svgNode('title');
    title.textContent = `${zone.label}: historical crossover rating`;
    path.append(title);
    svg.append(path);
    const ratingXs = preparedSeries.flatMap(item => item.rows.map(row => x(row.chartIndex)));
    const labelHalfWidth = 42;
    const labelCandidates = [];
    points.forEach((point, index) => {
      const next = points[index + 1];
      const startX = zoneX(point.chartIndex);
      const endX = next ? zoneX(next.chartIndex) : chartEnd;
      if (endX <= startX) return;
      if (next && Number(next.rating) > Number(point.rating)) return;
      const candidateX = (startX + endX) / 2;
      const hasRatingPoint = ratingXs.some(pointX => Math.abs(pointX - candidateX) < labelHalfWidth + 6);
      labelCandidates.push({
        x: candidateX,
        rating: point.rating,
        width: endX - startX,
        hasRatingPoint
      });
    });
    const selectedLabel = labelCandidates
      .filter(candidate => !candidate.hasRatingPoint)
      .sort((left, right) => right.width - left.width)[0]
      || labelCandidates.sort((left, right) => right.width - left.width)[0]
      || { x: zoneX(points[0].chartIndex), rating: points[0].rating };
    const labelX = selectedLabel.x;
    const labels = svgNode('g', {
      class: 'chart-historical-zone-label-group',
      'data-label-x': String(labelX),
      'data-label-anchor': 'middle'
    });
    const upperLabel = svgNode('text', {
      x: labelX,
      y: y(selectedLabel.rating) - 7,
      class: 'chart-historical-zone-label',
      'text-anchor': 'middle'
    });
    upperLabel.textContent = zone.upperLeague;
    const lowerLabel = svgNode('text', {
      x: labelX,
      y: y(selectedLabel.rating) + 15,
      class: 'chart-historical-zone-label',
      'text-anchor': 'middle'
    });
    lowerLabel.textContent = zone.lowerLeague;
    labels.append(upperLabel, lowerLabel);
    svg.append(labels);
  });
  return svg;
}

function sustainabilityChart(team, sustainabilityData) {
  const snapshots = (sustainabilityData?.history || [])
    .filter(snapshot => {
      const matchSeason = !team.season || sameSeason(snapshot.season, team.season);
      return matchSeason && snapshot.teams?.[team.id];
    });
  const teamSnapshots = snapshots.length ? snapshots : (sustainabilityData?.history || []).filter(snapshot => snapshot.teams?.[team.id]);
  const currentSnapshot = teamSnapshots[teamSnapshots.length - 1];
  const current = currentSnapshot?.teams?.[team.id];
  if (!current) return null;

  const leagues = ['1. Liga', '2. Liga', '3. Liga', '4. Liga'];
  return element('div', {
    className: 'sustainability-chart',
    attributes: { 'aria-label': `Sustainable level: ${current.predicted_league}` }
  }, [
    element('h3', { text: 'Sustainable level' }),
    element('div', { className: 'sustainability-chart-bars', attributes: { role: 'list' } },
      leagues.map(league => {
        const probability = Number(current.league_probabilities?.[league]) || 0;
        const isHighest = league === current.predicted_league;
        return element('div', {
          className: `sustainability-chart-bar${isHighest ? ' is-highest' : ''}`,
          attributes: { role: 'listitem', 'aria-label': `${league}: ${formatPercentage(probability)}` }
        }, [
          element('strong', { className: 'sustainability-chart-value', text: formatPercentage(probability) }),
          element('div', { className: 'sustainability-chart-track' }, [
            element('span', {
              className: 'sustainability-chart-fill',
              style: { height: boundedPercent(probability) },
              attributes: { 'aria-hidden': 'true' }
            })
          ]),
          element('span', { className: 'sustainability-chart-label', text: league.replace('. Liga', '.') })
        ]);
      })
    ),
    element('small', {
      className: 'sustainability-chart-meta',
      text: `${current.predicted_league} · Spieltag ${currentSnapshot.matchday}`
    })
  ]);
}

function positionSustainabilityChart(canvas) {
  const chart = canvas.querySelector('.sustainability-chart');
  const chartSurface = canvas.querySelector('.line-chart, .rating-chart-maintenance');
  const points = [...canvas.querySelectorAll('.chart-point')];
  if (!chart || !chartSurface) return;

  const canvasRect = canvas.getBoundingClientRect();
  const svgRect = chartSurface.getBoundingClientRect();
  const chartWidth = chart.offsetWidth;
  const chartHeight = chart.offsetHeight;
  const gap = 10;
  const preferredCandidates = [
    { name: 'top-right', left: svgRect.right - canvasRect.left - chartWidth - gap, top: svgRect.top - canvasRect.top + gap },
    { name: 'bottom-right', left: svgRect.right - canvasRect.left - chartWidth - gap, top: svgRect.bottom - canvasRect.top - chartHeight - gap },
    { name: 'top-left', left: svgRect.left - canvasRect.left + gap, top: svgRect.top - canvasRect.top + gap },
    { name: 'bottom-left', left: svgRect.left - canvasRect.left + gap, top: svgRect.bottom - canvasRect.top - chartHeight - gap }
  ];
  const minLeft = svgRect.left - canvasRect.left + gap;
  const maxLeft = svgRect.right - canvasRect.left - chartWidth - gap;
  const minTop = svgRect.top - canvasRect.top + gap;
  const maxTop = svgRect.bottom - canvasRect.top - chartHeight - gap;
  const candidates = [...preferredCandidates];
  for (let column = 0; column <= 8; column += 1) {
    for (let row = 0; row <= 5; row += 1) {
      candidates.push({
        name: `grid-${column}-${row}`,
        left: minLeft + (maxLeft - minLeft) * column / 8,
        top: minTop + (maxTop - minTop) * row / 5
      });
    }
  }
  const obstacles = [
    ...points,
    ...canvas.querySelectorAll(
      '.chart-label, .chart-league-threshold-label, .chart-season-boundary, ' +
      '.chart-season-label, .chart-season-transition-line, .chart-historical-zone-label'
    )
  ];
  const obstacleRects = obstacles.map(obstacle => {
    const rect = obstacle.getBoundingClientRect();
    const labelGap = obstacle.classList.contains('chart-season-boundary') ? 6 : 3;
    return {
      left: rect.left - labelGap,
      right: rect.right + labelGap,
      top: rect.top - labelGap,
      bottom: rect.bottom + labelGap
    };
  });
  const overlapArea = (left, top, width, height, rect) => {
    const right = left + width;
    const bottom = top + height;
    const overlapWidth = Math.max(0, Math.min(right, rect.right - canvasRect.left) - Math.max(left, rect.left - canvasRect.left));
    const overlapHeight = Math.max(0, Math.min(bottom, rect.bottom - canvasRect.top) - Math.max(top, rect.top - canvasRect.top));
    return overlapWidth * overlapHeight;
  };
  const scoredCandidates = candidates.map(candidate => ({
    ...candidate,
    score: obstacleRects.reduce(
      (score, rect) => score + overlapArea(candidate.left, candidate.top, chartWidth, chartHeight, rect),
      0
    )
  }));
  scoredCandidates.sort((left, right) => left.score - right.score);
  const selected = scoredCandidates[0];
  chart.style.left = `${Math.max(0, selected.left)}px`;
  chart.style.top = `${Math.max(0, selected.top)}px`;
};

function teamRatingChart(team, points, leagueThresholds = {}, seasonAdjustZones = []) {
  const width = 740;
  const height = 300;
  const padding = { top: 32, right: 62, bottom: 42, left: 58 };
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;

  const allRatingVals = points.flatMap(p => [
    p.rating,
    p.rating + p.rating_deviation,
    p.rating - p.rating_deviation
  ]).filter(Number.isFinite);
  const rawMinRating = Math.min(...allRatingVals);
  const rawMaxRating = Math.max(...allRatingVals);
  const ratingMin = Math.floor((rawMinRating - 20) / 50) * 50;
  const ratingMax = Math.ceil((rawMaxRating + 20) / 50) * 50;
  const ratingRange = Math.max(ratingMax - ratingMin, 50);
  const yRating = val => padding.top + (1 - (val - ratingMin) / ratingRange) * plotHeight;

  const allRDVals = points.map(p => p.rating_deviation).filter(Number.isFinite);
  const rawMinRD = Math.min(...allRDVals);
  const rawMaxRD = Math.max(...allRDVals);
  const rdMin = Math.max(0, Math.floor((rawMinRD - 10) / 25) * 25);
  const rdMax = Math.ceil((rawMaxRD + 10) / 25) * 25;
  const rdRange = Math.max(rdMax - rdMin, 25);
  const yRD = val => padding.top + (1 - (val - rdMin) / rdRange) * plotHeight;

  const x = idx => padding.left + (points.length > 1 ? (idx / (points.length - 1)) * plotWidth : plotWidth / 2);

  const svg = svgNode('svg', {
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    class: 'line-chart',
    'aria-label': `${team.name} Rating-Verlauf und Rating-Abweichung`
  });

  const clipId = `chart-plot-clip-${chartClipId++}`;
  const gradientId = `chart-rd-gradient-${chartClipId++}`;

  const defs = svgNode('defs');
  const clipPath = svgNode('clipPath', { id: clipId });
  clipPath.append(svgNode('rect', {
    x: padding.left,
    y: padding.top,
    width: plotWidth,
    height: plotHeight
  }));

  const gradient = svgNode('linearGradient', {
    id: gradientId,
    x1: '0',
    y1: '0',
    x2: '0',
    y2: '1'
  });
  const stop1 = svgNode('stop', { offset: '0%', 'stop-color': 'var(--rating-deviation-area)', 'stop-opacity': '0.22' });
  const stop2 = svgNode('stop', { offset: '100%', 'stop-color': 'var(--rating-deviation-area)', 'stop-opacity': '0.06' });
  gradient.append(stop1, stop2);
  defs.append(clipPath, gradient);
  svg.append(defs);

  // Rating Grid & Left Axis (Rating)
  const ratingStep = Math.max(25, Math.round((ratingRange / 5) / 25) * 25);
  for (let val = ratingMin; val <= ratingMax; val += ratingStep) {
    const yPos = yRating(val);
    svg.append(svgNode('line', {
      x1: padding.left,
      x2: width - padding.right,
      y1: yPos,
      y2: yPos,
      class: 'chart-guide'
    }));
    const lbl = svgNode('text', {
      x: padding.left - 8,
      y: yPos + 4,
      'text-anchor': 'end',
      class: 'chart-label'
    });
    lbl.textContent = String(Math.round(val));
    svg.append(lbl);
  }

  // Left Axis Title
  const leftAxisTitle = svgNode('text', {
    x: padding.left,
    y: padding.top - 12,
    'text-anchor': 'middle',
    class: 'chart-label',
    style: 'font-weight: 700; fill: var(--rating-line);'
  });
  leftAxisTitle.textContent = 'Rating';
  svg.append(leftAxisTitle);

  // Right Axis Ticks (Rating Deviation)
  const rdStep = Math.max(25, Math.round((rdRange / 3) / 25) * 25);
  for (let val = rdMin; val <= rdMax; val += rdStep) {
    const yPos = yRD(val);
    const lbl = svgNode('text', {
      x: width - padding.right + 8,
      y: yPos + 4,
      'text-anchor': 'start',
      class: 'chart-label',
      style: 'fill: var(--rating-deviation-line);'
    });
    lbl.textContent = `±${Math.round(val)}`;
    svg.append(lbl);
  }

  // Right Axis Title
  const rightAxisTitle = svgNode('text', {
    x: width - padding.right,
    y: padding.top - 12,
    'text-anchor': 'middle',
    class: 'chart-label',
    style: 'font-weight: 700; fill: var(--rating-deviation-line);'
  });
  rightAxisTitle.textContent = '± RD';
  svg.append(rightAxisTitle);

  // League Thresholds
  const thresholds = [
    ['1. Liga / 2. Liga', Number(leagueThresholds?.['1_2'])],
    ['2. Liga / 3. Liga', Number(leagueThresholds?.['2_3'])],
    ['3. Liga / 4. Liga', Number(leagueThresholds?.['3_4'])]
  ].filter(([, val]) => Number.isFinite(val) && val >= ratingMin && val <= ratingMax);
  thresholds.forEach(([label, val]) => {
    const yPos = yRating(val);
    svg.append(svgNode('line', {
      x1: padding.left,
      x2: width - padding.right,
      y1: yPos,
      y2: yPos,
      class: 'chart-league-threshold',
      style: 'stroke-dasharray: 4 4; opacity: 0.55;'
    }));
    const threshLabel = svgNode('text', {
      x: padding.left + 8,
      y: yPos - 5,
      class: 'chart-league-threshold-label'
    });
    threshLabel.textContent = `${label} (${Math.round(val)})`;
    svg.append(threshLabel);
  });

  // Vertical Axes lines
  svg.append(svgNode('line', {
    x1: padding.left,
    y1: padding.top,
    x2: padding.left,
    y2: height - padding.bottom,
    class: 'chart-axis'
  }));
  svg.append(svgNode('line', {
    x1: width - padding.right,
    y1: padding.top,
    x2: width - padding.right,
    y2: height - padding.bottom,
    class: 'chart-axis',
    style: 'stroke: color-mix(in srgb, var(--red) 60%, var(--ink));'
  }));
  svg.append(svgNode('line', {
    x1: padding.left,
    y1: height - padding.bottom,
    x2: width - padding.right,
    y2: height - padding.bottom,
    class: 'chart-axis'
  }));

  // X Ticks & Labels
  const xStep = Math.max(1, Math.ceil(points.length / 8));
  const labelIndices = new Set();
  labelIndices.add(0);
  for (let i = xStep; i < points.length - 1; i += xStep) {
    labelIndices.add(i);
  }
  labelIndices.add(points.length - 1);
  seasonAdjustZones.forEach(zone => {
    labelIndices.add(zone.fromIndex);
    labelIndices.add(zone.toIndex);
  });

  points.forEach((p, idx) => {
    const xPos = x(idx);
    svg.append(svgNode('line', {
      x1: xPos,
      y1: padding.top,
      x2: xPos,
      y2: height - padding.bottom,
      class: 'chart-grid'
    }));
    if (labelIndices.has(idx)) {
      const isShifted = labelIndices.has(idx - 1);
      const txt = svgNode('text', {
        x: xPos,
        y: isShifted ? height - 4 : height - 14,
        'text-anchor': 'middle',
        class: 'chart-label'
      });
      txt.textContent = p.label;
      svg.append(txt);
    }
  });

  // Confidence Band (Rating ± RD)
  if (points.length > 1) {
    const upperCoords = points.map((p, i) => `${x(i).toFixed(1)},${yRating(p.rating + p.rating_deviation).toFixed(1)}`);
    const lowerCoords = points.slice().reverse().map((p, i) => {
      const origIdx = points.length - 1 - i;
      return `${x(origIdx).toFixed(1)},${yRating(p.rating - p.rating_deviation).toFixed(1)}`;
    });
    const bandPath = svgNode('path', {
      d: `M ${upperCoords[0]} L ${upperCoords.slice(1).join(' L ')} L ${lowerCoords.join(' L ')} Z`,
      fill: `url(#${gradientId})`,
      stroke: 'var(--rating-deviation-area)',
      'stroke-width': '1',
      'stroke-dasharray': '3 3',
      'clip-path': `url(#${clipId})`
    });
    const bandTitle = svgNode('title');
    bandTitle.textContent = 'Konfidenzband: Rating ± Rating-Abweichung (RD)';
    bandPath.append(bandTitle);
    svg.append(bandPath);
  }

  // RD Polyline
  if (points.length > 1) {
    const rdPoints = points.map((p, i) => `${x(i).toFixed(1)},${yRD(p.rating_deviation).toFixed(1)}`).join(' ');
    const rdLine = svgNode('polyline', {
      points: rdPoints,
      fill: 'none',
      stroke: 'var(--rating-deviation-line)',
      'stroke-width': '2.2',
      'stroke-dasharray': '5 3',
      'clip-path': `url(#${clipId})`
    });
    svg.append(rdLine);
  }

  // RD Data Circles
  points.forEach((p, idx) => {
    const rdCircle = svgNode('circle', {
      cx: x(idx),
      cy: yRD(p.rating_deviation),
      r: 3,
      fill: 'var(--rating-deviation-line)'
    });
    const rdTitle = svgNode('title');
    rdTitle.textContent = `${p.label} (${dateLabel(p.date)})\nRating-Abweichung: ±${Math.round(p.rating_deviation)} RD`;
    rdCircle.append(rdTitle);
    svg.append(rdCircle);
  });

  // Rating Polyline
  if (points.length > 1) {
    const ratingPoints = points.map((p, i) => `${x(i).toFixed(1)},${yRating(p.rating).toFixed(1)}`).join(' ');
    const ratingLine = svgNode('polyline', {
      points: ratingPoints,
      fill: 'none',
      stroke: 'var(--rating-line)',
      'stroke-width': '3',
      'clip-path': `url(#${clipId})`
    });
    svg.append(ratingLine);
  }

  // Season Adjust Zones (rendered over rating line, so line runs underneath the grey area)
  seasonAdjustZones.forEach(zone => {
    const xStart = x(zone.fromIndex);
    const xEnd = x(zone.toIndex);
    const rectWidth = Math.max(0, xEnd - xStart);
    if (rectWidth <= 0) return;

    const adjustRect = svgNode('rect', {
      x: xStart,
      y: padding.top,
      width: rectWidth,
      height: plotHeight,
      class: 'chart-season-adjust-area',
      'clip-path': `url(#${clipId})`
    });

    const diffVal = Math.round(zone.toRating - zone.fromRating);
    const diffSign = diffVal >= 0 ? '+' : '';
    const title = svgNode('title');
    title.textContent = `Season Adjust: ${Math.round(zone.fromRating)} → ${Math.round(zone.toRating)} (${diffSign}${diffVal})`;
    adjustRect.append(title);
    svg.append(adjustRect);

    // Subtle boundary vertical lines
    svg.append(svgNode('line', {
      x1: xStart,
      y1: padding.top,
      x2: xStart,
      y2: height - padding.bottom,
      class: 'chart-season-boundary',
      style: 'opacity: 0.5;'
    }));
    svg.append(svgNode('line', {
      x1: xEnd,
      y1: padding.top,
      x2: xEnd,
      y2: height - padding.bottom,
      class: 'chart-season-boundary',
      style: 'opacity: 0.5;'
    }));

    // Top label: Season Adjust
    const labelX = (xStart + xEnd) / 2;
    const adjustLabel = svgNode('text', {
      x: labelX,
      y: padding.top - 8,
      'text-anchor': 'middle',
      class: 'chart-season-adjust-label'
    });
    adjustLabel.textContent = 'Season Adjust';
    svg.append(adjustLabel);
  });

  // Rating Data Circles
  points.forEach((p, idx) => {
    const circle = svgNode('circle', {
      cx: x(idx),
      cy: yRating(p.rating),
      r: 4.5,
      class: 'chart-point',
      fill: 'var(--rating-point)',
      stroke: 'var(--rating-point)',
      'stroke-width': '2'
    });
    const circleTitle = svgNode('title');
    circleTitle.textContent = `${p.label} (${dateLabel(p.date)})\nRating: ${Math.round(p.rating)}\nRating-Abweichung: ±${Math.round(p.rating_deviation)} RD: ${Math.round(p.rating - p.rating_deviation)} – ${Math.round(p.rating + p.rating_deviation)}`;
    circle.append(circleTitle);
    svg.append(circle);
  });

  return svg;
}

function chartSummary(points) {
  const first = points[0];
  const latest = points[points.length - 1];
  const diff = latest.rating - first.rating;
  const trend = diff > 5 ? 'up' : diff < -5 ? 'down' : 'flat';
  const trendGlyph = trend === 'up' ? '↑' : trend === 'down' ? '↓' : '→';
  const diffSign = diff >= 0 ? '+' : '';
  const rdDiff = latest.rating_deviation - first.rating_deviation;
  const rdDiffSign = rdDiff >= 0 ? '+' : '';

  return element('div', { className: 'chart-summary' }, [
    element('div', {}, [
      element('span', { className: 'summary-label', text: `Start / ${first.label || dateLabel(first.date)}` }),
      element('strong', {}, [
        document.createTextNode(String(Math.round(first.rating))),
        element('small', { className: 'muted', style: { marginLeft: '0.45rem', fontSize: '0.85rem', fontWeight: '600' }, text: `±${Math.round(first.rating_deviation)} RD` })
      ])
    ]),
    element('div', {
      className: `trend-arrow trend-arrow-${trend}`,
      attributes: {
        'aria-hidden': 'true',
        title: `Rating: ${diffSign}${Math.round(diff)} · RD: ${rdDiffSign}${Math.round(rdDiff)}`
      },
      text: trendGlyph
    }),
    element('div', {}, [
      element('span', { className: 'summary-label', text: `Aktuell / ${latest.label || dateLabel(latest.date)}` }),
      element('strong', {}, [
        document.createTextNode(String(Math.round(latest.rating))),
        element('small', { className: 'muted', style: { marginLeft: '0.45rem', fontSize: '0.85rem', fontWeight: '600' }, text: `±${Math.round(latest.rating_deviation)} RD` })
      ])
    ])
  ]);
}

function historyPanel(team, history, leagueThresholds, sustainabilityData, seasonTransitions = [], predictionHistory = {}) {
  const isWildcard = snap => {
    return String(snap.matchday) === '0'
      || String(snap.label || '').toLowerCase().includes('wildcard')
      || String(snap.phase || '').toLowerCase().includes('wildcard');
  };

  const playedMatchdays = new Set(
    (history || [])
      .filter(row =>
        row.team_id === team.id &&
        row.rating_source === 'regular' &&
        row.season &&
        row.matchday != null
      )
      .map(row => `${normalizeSeasonKey(row.season)}|${String(row.matchday)}`)
  );

  const rawSnapshots = (sustainabilityData?.history || [])
    .filter(snap =>
      snap.teams &&
      snap.teams[team.id] &&
      !isWildcard(snap) &&
      playedMatchdays.has(`${normalizeSeasonKey(snap.season)}|${String(snap.matchday)}`)
    );

  const seasons = [...new Set(rawSnapshots.map(snap => normalizeSeasonKey(snap.season)).filter(Boolean))];
  const hasMultipleSeasons = seasons.length > 1;

  const points = [];
  const seasonAdjustZones = [];

  seasons.forEach((season, seasonIdx) => {
    const seasonSnapByMatchday = new Map();
    rawSnapshots
      .filter(snap => sameSeason(snap.season, season))
      .forEach(snap => seasonSnapByMatchday.set(String(snap.matchday), snap));
    const seasonSnaps = [...seasonSnapByMatchday.entries()]
      .sort((left, right) => Number(left[0]) - Number(right[0]))
      .map(([, snap]) => snap);
    if (!seasonSnaps.length) return;

    const seasonShort = normalizeSeasonKey(season);
    const seasonPrefix = seasonShort.startsWith('SoSe') ? 'SoSe' : (seasonShort.startsWith('WiSe') ? 'WiSe' : seasonShort);

    const firstRegularMatch = (history || []).find(row =>
      row.team_id === team.id &&
      sameSeason(row.season, season) &&
      row.rating_source === 'regular'
    );
    const fallbackMatch = seasonIdx === 0 ? (history || []).find(row =>
      row.team_id === team.id &&
      row.rating_source === 'regular'
    ) : null;
    const matchToUse = firstRegularMatch || fallbackMatch;

    const transition = (seasonTransitions || []).find(row =>
      row.team_id === team.id &&
      sameSeason(row.season, season)
    );

    const initialRating = Number(
      matchToUse?.rating_before ??
      transition?.season_start_rating ??
      team.initial_rating ??
      team.rating
    );

    const initialRD = Number(
      matchToUse?.rd_before ??
      matchToUse?.rating_deviation_before ??
      transition?.season_start_rd ??
      (seasonIdx === 0 ? 350 : (points[points.length - 1]?.rating_deviation ?? 350))
    );

    const initialLabel = hasMultipleSeasons ? `${seasonPrefix} Initial` : 'Initial';

    const initialPoint = {
      date: matchToUse?.date || seasonSnaps[0]?.date || 'Initial',
      matchday: 'initial',
      season: season,
      label: initialLabel,
      rating: initialRating,
      rating_deviation: initialRD,
      isInitial: true
    };

    if (points.length > 0) {
      seasonAdjustZones.push({
        fromIndex: points.length - 1,
        toIndex: points.length,
        fromSeason: points[points.length - 1].season,
        toSeason: season,
        fromRating: points[points.length - 1].rating,
        toRating: initialRating
      });
    }

    points.push(initialPoint);

    seasonSnaps.forEach(snap => {
      const entry = snap.teams[team.id];
      const matchdayStr = String(snap.matchday ?? '');
      const label = hasMultipleSeasons ? `${seasonPrefix} ST ${matchdayStr}` : `ST ${matchdayStr}`;
      points.push({
        date: snap.date,
        matchday: snap.matchday,
        season: snap.season,
        label,
        rating: Number(entry.rating),
        rating_deviation: Number(entry.rating_deviation)
      });
    });
  });

  // Deduplicate points (prevent identical duplicate labels or adjacent duplicate ratings)
  const dedupedPoints = [];
  const seenPointKeys = new Set();
  points.forEach(pt => {
    const ptKey = `${normalizeSeasonKey(pt.season)}|${pt.matchday}|${pt.label}`;
    if (!seenPointKeys.has(ptKey)) {
      seenPointKeys.add(ptKey);
      const prev = dedupedPoints[dedupedPoints.length - 1];
      if (
        prev &&
        sameSeason(prev.season, pt.season) &&
        Math.abs(prev.rating - pt.rating) < 1e-4 &&
        Math.abs(prev.rating_deviation - pt.rating_deviation) < 1e-4 &&
        prev.isInitial &&
        !pt.isInitial
      ) {
        dedupedPoints[dedupedPoints.length - 1] = pt;
      } else {
        dedupedPoints.push(pt);
      }
    }
  });

  const finalPoints = dedupedPoints.length ? dedupedPoints : [
    {
      date: 'Aktuell',
      matchday: '0',
      label: 'Aktuell',
      rating: Number(team.rating),
      rating_deviation: Number(team.rating_deviation)
    }
  ];

  const chartSvg = teamRatingChart(team, finalPoints, leagueThresholds, seasonAdjustZones);
  const summary = chartSummary(finalPoints);

  const legend = element('div', { className: 'chart-legend', attributes: { role: 'list', 'aria-label': 'Diagramm-Legende' } }, [
    element('span', { className: 'legend-item', style: { color: 'var(--rating-line)' }, text: 'Rating' }),
    element('span', { className: 'legend-item', style: { color: 'var(--rating-deviation-area)' }, text: 'Rating ± RD' }),
    element('span', { className: 'legend-item', style: { color: 'var(--rating-deviation-line)' }, text: 'Rating Deviation (RD, die Unsicherheit)' })
  ]);

  return element('section', { className: 'history-panel' }, [
    element('h2', { className: 'history-panel-title', text: `${team.name} Rating-Verlauf (ohne Wildcard)` }, [
      element('span', { className: 'in-dev-label', text: '(in-Dev Version)' })
    ]),
    legend,
    element('div', { className: 'rating-history-canvas' }, [
      chartSvg
    ]),
    summary
  ]);

}

function resultsPanel(team, predictionHistory) {
  const isWildcardMatch = row => {
    return String(row.matchday) === '0'
      || String(row.phase || '').toLowerCase().includes('wildcard')
      || String(row.rating_source || '').toLowerCase().includes('wildcard')
      || String(row.league || '').toLowerCase().includes('wildcard');
  };
  const parseMatchDateMs = rawDate => {
    const clean = String(rawDate || '').split(';')[0].trim();
    const m = clean.match(/^(\d{2})\.(\d{2})\.(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?$/);
    if (m) {
      return Date.UTC(
        Number(m[3]),
        Number(m[2]) - 1,
        Number(m[1]),
        Number(m[4] || 0),
        Number(m[5] || 0),
        Number(m[6] || 0)
      );
    }
    const parsed = Date.parse(clean);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const teamRows = (predictionHistory || [])
    .filter(row =>
      (row.team_a_id === team.id || row.team_b_id === team.id) &&
      !isWildcardMatch(row)
    )
    .sort((a, b) => {
      const seasonCmp = String(a.season || '').localeCompare(String(b.season || ''));
      if (seasonCmp !== 0) return seasonCmp;
      const mdA = Number(a.matchday);
      const mdB = Number(b.matchday);
      if (Number.isFinite(mdA) && Number.isFinite(mdB) && mdA !== mdB) return mdA - mdB;
      return parseMatchDateMs(a.date) - parseMatchDateMs(b.date);
    });
  const seenMatches = new Set();
  const dedupedRows = [];
  for (let i = teamRows.length - 1; i >= 0; i--) {
    const row = teamRows[i];
    const opponentId = row.team_a_id === team.id ? row.team_b_id : row.team_a_id;
    const matchKey = `${row.season || ''}|${row.matchday || ''}|${opponentId}`;
    if (!seenMatches.has(matchKey)) {
      seenMatches.add(matchKey);
      dedupedRows.push(row);
      if (dedupedRows.length >= 10) break;
    }
  }
  const rows = dedupedRows;
  if (!rows.length) return emptyState('Für dieses Team sind keine öffentlichen Spielergebnisse verfügbar.');
  const items = rows.map(row => {
    const isTeamA = row.team_a_id === team.id;
    const opponentId = isTeamA ? row.team_b_id : row.team_a_id;
    const opponentName = isTeamA ? row.team_b : row.team_a;
    const opponentClass = isTeamA ? 'team-link team-link-b' : 'team-link team-link-a';
    const won = row.actual_winner_id === team.id;
    const isForfeit = Boolean(row.is_forfeit);
    const teamScore = isTeamA ? row.score_a : row.score_b;
    const opponentScore = isTeamA ? row.score_b : row.score_a;
    const scoreText = (teamScore == null || opponentScore == null) ? 'Ergebnis nicht verfügbar' : `Ergebnis: ${teamScore} - ${opponentScore}`;

    const teamProb = isTeamA ? row.probability_a : row.probability_b;
    const winrateText = teamProb != null ? probabilityPercent(teamProb) : '-';
    const conf = getConfidenceInfo(row.confidence);

    return element('li', { className: `${won ? 'result-win' : 'result-loss'}${isForfeit ? ' result-forfeit' : ''}` }, [
      element('span', { className: 'result-mark', text: won ? 'S' : 'N', attributes: { 'aria-label': won ? 'Sieg' : 'Niederlage' } }),
      element('div', { className: 'result-opponent' }, [
        element('span', {}, [
          element('span', { className: 'vs-prefix', text: 'vs ' }),
          teamLink(opponentId, opponentName, opponentClass)
        ]),
        element('small', { className: 'muted', text: `${dateLabel(row.date)} · ${matchContextLabel(row)}` })
      ]),
      element('div', { className: 'result-score' }, [
        element('span', { text: scoreText }),
        ...(isForfeit
          ? [
              element('span', {
                className: 'result-forfeit-badge',
                text: won ? 'Sieg durch Aufgabe' : 'Durch Aufgabe',
                attributes: {
                  title: 'Dieses Match wurde durch Aufgabe (Forfeit) entschieden und fließt nicht in Rating/Performance ein.',
                },
              }),
            ]
          : []),
      ]),
      element('div', { className: 'result-winrate-col' }, [
        element('small', { className: 'muted', text: 'Siegchance:' }),
        element('strong', { text: winrateText })
      ]),
      element('div', { className: 'result-conf-col' }, [
        element('small', { className: 'muted', text: 'Confidence:' }),
        element('strong', { text: conf.label })
      ])
    ]);
  });
  return element('section', { className: 'results-panel' }, [
    element('div', { className: 'section-heading' }, [
      element('h2', { text: 'Letzte 10 Ergebnisse' }),
      element('span', { className: 'muted', text: 'Neueste zuerst' })
    ]),
    element('ol', { className: 'results-list' }, items)
  ]);
}

async function comparePage() {
  const [data, comparisons, ratingHistory, predictions] = await Promise.all([
    load('teams'),
    load('comparisons'),
    load('ratingHistory').catch(() => ({ history: [] })),
    load('predictions').catch(() => null)
  ]);

  const currentMatchday = comparisons?.matchday
    || (predictions?.predictions?.length ? Math.max(...predictions.predictions.map(p => Number(p.matchday) || 0), 0) : 0)
    || predictions?.matchday
    || (data?.matchday ? data.matchday + 1 : 0);

  const standText = document.querySelector('#compare-stand-text') || document.querySelector('#ranking-stand-text');
  if (standText) {
    standText.textContent = currentMatchday ? `Spieltag ${currentMatchday}` : 'Vor Saisonstart';
  }

  const homeUpdated = document.querySelector('#home-updated');
  if (homeUpdated) {
    homeUpdated.textContent = technicalDateLabel(comparisons.generated_at);
  }

  const options = data.teams.sort((a,b) => a.name.localeCompare(b.name)).map(team => element('option', { text: team.name, attributes: { value: team.id } }));
  document.querySelector('#compare-a')?.append(...options);
  document.querySelector('#compare-b')?.append(...options.map(option => option.cloneNode(true)));

  const render = () => {
    const a = data.teams.find(team => team.id === document.querySelector('#compare-a')?.value);
    const b = data.teams.find(team => team.id === document.querySelector('#compare-b')?.value);
    const target = document.querySelector('#compare-result');
    if (!target) return;
    if (!a || !b) { replaceChildren(target, [emptyState('Wähle zwei Teams um ihre Daten zu vergleichen.')]); return; }
    if (a.id === b.id) { replaceChildren(target, [emptyState('Wähle zwei verschiedene Teams.')]); return; }

    const comparison = comparisons.comparisons.find(row => (row.team_a_id === a.id && row.team_b_id === b.id) || (row.team_a_id === b.id && row.team_b_id === a.id));
    const probabilityA = comparison ? (comparison.team_a_id === a.id ? comparison.probability_a : comparison.probability_b) : null;
    const probabilityB = comparison ? (comparison.team_b_id === b.id ? comparison.probability_b : comparison.probability_a) : null;
    const conf = comparison ? getConfidenceInfo(comparison.confidence) : null;

    const prediction = comparison ? element('section', { className: 'comparison-prediction' }, [
      element('p', { className: 'eyebrow', text: 'DIREKTVERGLEICH' }),
      element('h2', { text: 'Theoretische Siegchancen' }),
      element('div', { className: 'comparison-probabilities' }, [
        element('div', {}, [
          teamLink(a.id, a.name, 'team-link team-link-a'),
          element('strong', { text: probabilityPercent(probabilityA) })
        ]),
        element('div', {}, [
          teamLink(b.id, b.name, 'team-link team-link-b'),
          element('strong', { text: probabilityPercent(probabilityB) })
        ])
      ]),
      element('p', { className: 'muted', style: { marginTop: '1rem', marginBottom: '0' } }, [
        element('a', { attributes: { href: '../about/about.html#confidence' }, text: 'Confidence' }),
        document.createTextNode(`: ${conf.label}`)
      ])
    ]) : emptyState('Für dieses Paar ist keine Vergleichsvorhersage verfügbar.');

    const compareCardsNode = element('div', { className: 'compare-cards' }, [
      element('article', { className: 'compare-card', style: { borderTop: '4px solid var(--blue)' } }, [
        element('p', { className: 'compare-eyebrow', text: a.league }),
        element('h2', {}, [teamLink(a.id, a.name, 'team-link team-link-a')]),
        element('div', { className: 'compare-rating', text: Math.round(a.rating) }),
        element('p', { className: 'muted', text: `Rating-Abweichung: ${Math.round(a.rating_deviation)}` }),
        element('div', { className: 'team-extra' }, [
          element('span', { text: `Saison: ${formatSeasonLabel(a.season, '')}` }),
          element('span', { text: `Gruppe: ${a.group ? 'Gruppe ' + a.group : 'Nicht veröffentlicht'}` }),
          element('a', { className: 'team-link team-link-a', text: 'Teamdetails anzeigen →', attributes: { href: teamDetailHref(a.id) } })
        ])
      ]),
      element('article', { className: 'compare-card', style: { borderTop: '4px solid var(--red)' } }, [
        element('p', { className: 'compare-eyebrow', text: b.league }),
        element('h2', {}, [teamLink(b.id, b.name, 'team-link team-link-b')]),
        element('div', { className: 'compare-rating', style: { color: 'var(--red)' }, text: Math.round(b.rating) }),
        element('p', { className: 'muted', text: `Rating-Abweichung: ${Math.round(b.rating_deviation)}` }),
        element('div', { className: 'team-extra' }, [
          element('span', { text: `Saison: ${formatSeasonLabel(b.season, '')}` }),
          element('span', { text: `Gruppe: ${b.group ? 'Gruppe ' + b.group : 'Nicht veröffentlicht'}` }),
          element('a', { className: 'team-link team-link-b', text: 'Teamdetails anzeigen →', attributes: { href: teamDetailHref(b.id) } })
        ])
      ])
    ]);

    const histA = ratingHistory.history?.filter(row => row.team_id === a.id) || [];
    const histB = ratingHistory.history?.filter(row => row.team_id === b.id) || [];

    const series = [
      { name: a.name, rows: [{ date: 'Ausgangsrating', rating: a.initial_rating }, ...histA.slice(-10)] },
      { name: b.name, rows: [{ date: 'Ausgangsrating', rating: b.initial_rating }, ...histB.slice(-10)] }
    ];

    let chartPanel = null;
    if (series.every(item => item.rows.length > 0)) {
      chartPanel = element('section', { className: 'history-panel comparison-history-panel' }, [
        element('h2', { text: 'Vergleichbarer Rating-Verlauf' }),
        element('div', { className: 'rating-history-canvas' }, [
          element('div', { className: 'rating-chart-maintenance', text: 'Rating chart vorrübergehend nicht verfügbar, wird nochmal überarbeitet.' })
        ])
      ]);
    }

    replaceChildren(target, [prediction, compareCardsNode, chartPanel]);
  };

  document.querySelector('#compare-a')?.addEventListener('change', render);
  document.querySelector('#compare-b')?.addEventListener('change', render);
  render();
}

async function teamDetailPage() {
  applyTeamBackNavigation();
  const [teams, history, predictionHistory, performanceHistory, sustainability] = await Promise.all([
    load('teams'),
    load('ratingHistory'),
    load('predictionHistory'),
    load('performanceHistory').catch(() => ({ history: [] })),
    load('teamSustainability').catch(() => ({ history: [] }))
  ]);
  const leagueThresholds = currentLeagueThresholds(teams, performanceHistory);
  const teamId = new URLSearchParams(window.location.search).get('id');
  const team = teams.teams.find(item => item.id === teamId);
  const target = document.querySelector('#team-detail');
  if (!team) { if (target) replaceChildren(target, [emptyState('This team could not be found in the public snapshot.')]); return; }
  document.title = `FULOW - ${teamAbbreviation(team)} Details`;

  if (target) {
    const displayRating = Math.round(team.power_rating ?? team.rating);
    const sustainabilityNode = sustainabilityChart(team, sustainability);
    const sustainabilityCard = element(
      'article', { className: 'performance-card performance-card-sustainability' },
      sustainabilityNode
        ? [sustainabilityNode]
        : [
            element('div', { className: 'performance-value', text: '—' }),
            element('div', { className: 'performance-label', text: 'Sustainable level' }),
          ]
    );

    const teamMd = team.matchday || teams.matchday;
    const teamTimestamp = teams.matchday_timestamps?.[String(teamMd)]
      || history?.matchday_timestamps?.[String(teamMd)]
      || teams.rating_updated_at
      || (performanceHistory?.history || []).slice().reverse().find(row =>
        (!team.season || sameSeason(row.season, team.season)) && String(row.matchday) === String(teamMd) && row.date
      )?.date
      || (history?.history || []).slice().reverse().find(row => row.team_id === team.id && row.date)?.date
      || teams.rating_date
      || teams.generated_at;

    const statCards = [
      element('article', { className: 'performance-card' }, [
        element('div', { className: 'performance-value', text: Math.round(team.rating) }),
        element('div', { className: 'performance-label', text: 'Rating' })
      ]),
      element('article', { className: 'performance-card' }, [
        element('div', { className: 'performance-value', text: '±' + Math.round(team.rating_deviation) }),
        element('div', { className: 'performance-label', text: 'Rating Abweichung' })
      ]),
      element('article', { className: 'performance-card' }, [
        element('div', { className: 'performance-value', text: displayRating }),
        element('div', { className: 'performance-label', text: 'Performance Rating' })
      ]),
      sustainabilityCard,
      element('article', { className: 'performance-card' }, [
        element('div', { className: 'performance-value', text: team.matches_played }),
        element('div', { className: 'performance-label', text: 'Matches in dieser Season' })
      ]),
      element('article', { className: 'performance-card' }, [
        element('div', { className: 'performance-label', text: 'Zul. aktualisiert' }),
        element('div', { className: 'performance-value', text: technicalDateLabel(teamTimestamp), attributes: { id: 'home-updated' } }),
      ])
    ];
    replaceChildren(target, [
      element('section', { className: 'team-hero' }, [
        element('p', { className: 'eyebrow', text: `${team.league}${team.group ? ' · Group ' + team.group : ''}` }),
        element('h1', {}, [
          element('span', { text: team.name }),
          element('small', { className: 'team-abbreviation team-detail-abbreviation', text: teamAbbreviation(team) })
        ]),
        element('p', { className: 'muted', text: formatSeasonLabel(team.season) })
      ]),
      element('section', { className: 'team-stats' }, statCards),
      resultsPanel(team, predictionHistory.history),
      historyPanel(
        team,
        history.history,
        leagueThresholds,
        sustainability,
        history.season_transitions,
        predictionHistory
      )
    ]);
  }
}

async function performancePage() {
  const [data, performanceHistory] = await Promise.all([
    load('performance'),
    load('performanceHistory')
  ]);
  const select = document.querySelector('#performance-period');
  const periods = data.periods || [{ id: 'all_time', label: 'Gesamtzeitraum', ...data }];
  if (select) select.append(...periods.map(period => element('option', { text: period.label, attributes: { value: period.id } })));
  const render = () => {
    const period = periods.find(item => item.id === select?.value) || periods[0];
    const target = document.querySelector('#performance-summary');
    if (target) {
      const metrics = [
        ['Accuracy', percent(period.accuracy), 'accuracy'],
        ['Log Loss', Number(period.log_loss).toFixed(3), 'log-loss'],
        ['Brier Score', Number(period.brier_score).toFixed(3), 'brier-score'],
        ['Calibration Error', Number(period.calibration_error).toFixed(3), 'calibration-error'],
        ['Vorhersagen', period.predictions, 'predictions'],
        ['Auswertungszeitraum', `${periodDateLabel(period.evaluation_start)} - ${periodDateLabel(period.evaluation_end)}`, 'period']
      ];
      replaceChildren(
        target,
        metrics.map(([label, value, key]) =>
          element(
            'article',
            {
              className: `performance-card${key === 'period' ? ' performance-card-period' : ''}`,
              attributes: { 'data-metric': key }
            },
            [
              element('div', {
                className: `performance-value${key === 'period' ? ' performance-value-period' : ''}`,
                text: value
              }),
              element('div', { className: 'performance-label', text: label })
            ]
          )
        )
      );
    }
    const chartTarget = document.querySelector('#performance-history-chart');
    if (chartTarget && !chartTarget.dataset.rendered) {
      replaceChildren(chartTarget, [
        historicalPerformanceCharts(performanceHistory.history)
      ]);
      chartTarget.dataset.rendered = 'true';
    }
    const weightsTarget = document.querySelector('#performance-weights-chart');
    if (weightsTarget && !weightsTarget.dataset.rendered) {
      replaceChildren(weightsTarget, [
        weightsHistoryChart(performanceHistory.history)
      ]);
      weightsTarget.dataset.rendered = 'true';
    }
    const runtimeTarget = document.querySelector('#performance-runtime');
    if (runtimeTarget) {
      const runtime = data.runtime_display || (
        Number.isFinite(Number(data.runtime_seconds))
          ? `${Number(data.runtime_seconds).toFixed(2)} Sekunden`
          : 'Nicht verfügbar'
      );
      const timestamp = data.runtime_generated_at
        ? ` · Stand: ${technicalDateLabel(data.runtime_generated_at)}`
        : '';
      replaceChildren(runtimeTarget, [
        element('div', {}, [
          element('strong', { text: 'Letzte Publish-Laufzeit (Engine + Sync): ' }),
          element('span', { text: `${runtime}${timestamp}` })
        ])
      ]);
    }
  };
  select?.addEventListener('change', render);
  render();
}

async function run() {
  try {
    if (page === 'changelog') {
      await changelogPage();
      return;
    }
    const predictions = await load('predictions');

    if (page === 'home') await home();
    if (page === 'predictions') await predictionsPage();
    if (page === 'teams') await teamsPage();
    if (page === 'team-detail') await teamDetailPage();
    if (page === 'compare') await comparePage();
    if (page === 'performance') await performancePage();

    if (page !== 'teams' && page !== 'team-detail' && page !== 'compare') {
      const homeUpdated = document.querySelector('#home-updated');
      if (homeUpdated) homeUpdated.textContent = technicalDateLabel(predictions.generated_at);
    }
  } catch (error) {
    document.querySelectorAll('.loading').forEach(target => showError(target, error));
  }
}

document.querySelector('.menu-toggle')?.addEventListener('click', event => {
  const nav = document.querySelector('#site-nav');
  const expanded = event.currentTarget.getAttribute('aria-expanded') === 'true';
  event.currentTarget.setAttribute('aria-expanded', String(!expanded));
  nav?.classList.toggle('open', !expanded);
});

function initTheme() {
  const getStoredTheme = () => {
    try { return localStorage.getItem('theme') || 'system'; } catch (e) { return 'system'; }
  };
  const setStoredTheme = (val) => {
    try { localStorage.setItem('theme', val); } catch (e) {}
  };

  let currentTheme = getStoredTheme();

  const getResolvedTheme = () => {
    if (currentTheme === 'system') {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    return currentTheme;
  };

  const applyTheme = () => {
    const resolved = getResolvedTheme();
    document.documentElement.setAttribute('data-theme', resolved);
    updateButtonUI(resolved);
  };

  const updateButtonUI = (resolved) => {
    const themeBtn = document.querySelector('#theme-toggle');
    if (themeBtn) {
      themeBtn.setAttribute('aria-label', `Design: ${resolved === 'dark' ? 'Dunkel' : 'Hell'}`);
      themeBtn.title = resolved === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode';
      themeBtn.innerHTML = resolved === 'dark' ? MOON_SVG : SUN_SVG;
    }
  };

  const mountHeaderControls = () => {
    const header = document.querySelector('.site-header');
    if (!header) return;

    let brandZone = header.querySelector('.header-brand-zone');
    if (!brandZone) {
      const brand = header.querySelector('.brand');
      if (brand) {
        brandZone = element('div', { className: 'header-brand-zone' }, [brand]);
        header.prepend(brandZone);
      }
    }

    let actionsZone = header.querySelector('.header-actions-zone');
    if (!actionsZone) {
      const menuToggle = header.querySelector('.menu-toggle');
      actionsZone = element('div', { className: 'header-actions-zone' }, [menuToggle]);
      header.append(actionsZone);
    }

    if (!actionsZone.querySelector('#theme-toggle')) {
      const resolved = getResolvedTheme();
      const themeBtn = element('button', {
        className: 'header-btn',
        attributes: {
          id: 'theme-toggle',
          type: 'button',
          'aria-label': `Design: ${resolved === 'dark' ? 'Dunkel' : 'Hell'}`,
          title: resolved === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'
        }
      });
      themeBtn.innerHTML = resolved === 'dark' ? MOON_SVG : SUN_SVG;
      actionsZone.prepend(themeBtn);
    }

    updateButtonUI(getResolvedTheme());

    document.querySelector('#theme-toggle')?.addEventListener('click', () => {
      let resolved = getResolvedTheme();
      currentTheme = resolved === 'dark' ? 'light' : 'dark';
      setStoredTheme(currentTheme);
      applyTheme();
    });
  }

  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (currentTheme === 'system') applyTheme();
  });

  applyTheme();

  const mountSharedUI = () => {
    mountHeaderControls();
    mountMaintenanceBanner();
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountSharedUI);
  } else {
    mountSharedUI();
  }
}

function mountMaintenanceBanner() {
  if (!document.body || document.querySelector('#maintenance-toast')) return;

  try {
    if (sessionStorage.getItem('fulow-maintenance-dismissed') === '1') return;
  } catch (error) {}

  const title = element('strong', { className: 'maintenance-toast-title', text: 'Wartung' });
  const closeBtn = element('button', {
    className: 'maintenance-toast-close',
    text: '×',
    attributes: {
      type: 'button',
      'aria-label': 'Wartungshinweis schließen',
      title: 'Schließen'
    }
  });

  const headerRow = element('div', { className: 'maintenance-toast-header' }, [title, closeBtn]);
  const bodyText = element('p', {
    className: 'maintenance-toast-text',
    text: 'Aktuell findet ein struktureller Umbau statt. Es kann daher vereinzelt zu Fehlern in den Daten kommen.'
  });

  const toast = element('aside', {
    className: 'maintenance-toast',
    attributes: {
      id: 'maintenance-toast',
      role: 'status',
      'aria-live': 'polite'
    }
  }, [headerRow, bodyText]);

  closeBtn.addEventListener('click', () => {
    try {
      sessionStorage.setItem('fulow-maintenance-dismissed', '1');
    } catch (error) {}
    toast.remove();
  });

  document.body.append(toast);
}

function initWelcomeModal() {
  if (page !== 'home') return;

  const modal = document.querySelector('#welcome-modal');
  const closeButton = document.querySelector('#welcome-modal-close');
  if (!modal || !closeButton) return;

  const storageKey = 'welcome-modal-dismissed';
  let dismissed = false;
  try {
    dismissed = localStorage.getItem(storageKey) === 'true';
  } catch (error) {
    dismissed = false;
  }

  if (!dismissed) {
    if (typeof modal.showModal === 'function') {
      modal.showModal();
    } else {
      modal.setAttribute('open', 'open');
    }
  }

  closeButton.addEventListener('click', () => {
    try {
      localStorage.setItem(storageKey, 'true');
    } catch (error) {}

    if (typeof modal.close === 'function' && modal.open) {
      modal.close();
    } else {
      modal.removeAttribute('open');
    }
  });
}

function initCopyName() {
  const copyButton = document.querySelector('.copy-name-button');
  const status = document.querySelector('.copy-name-status');
  if (!copyButton || !status) return;

  copyButton.addEventListener('click', async () => {
    const name = 'sweetdweams';
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(name);
      } else {
        const fallback = document.createElement('textarea');
        fallback.value = name;
        fallback.setAttribute('readonly', '');
        fallback.style.position = 'fixed';
        fallback.style.opacity = '0';
        document.body.append(fallback);
        fallback.select();
        const copied = document.execCommand('copy');
        fallback.remove();
        if (!copied) throw new Error('Clipboard copy was rejected');
      }
      status.textContent = 'Kopiert!';
      copyButton.setAttribute('aria-label', 'Namen sweetdweams kopiert');
    } catch (error) {
      status.textContent = 'Kopieren nicht möglich';
      copyButton.setAttribute('aria-label', 'Namen sweetdweams kopieren, fehlgeschlagen');
    }

    window.setTimeout(() => {
      status.textContent = '';
      copyButton.setAttribute('aria-label', 'Namen sweetdweams kopieren');
    }, 2500);
  });
}

const dataStampPlaceholders = new WeakMap();

function positionHomeDataStamp() {
  const stamp = document.getElementById('1');
  const main = document.getElementById('main-content');
  const header = document.querySelector('.site-header');
  const { page } = document.body?.dataset ?? {};
  if (!stamp || !main || !header || page === 'about') return;

  const anchorSelector = page === 'home'
    ? '.dashboard-grid'
    : page === 'compare'
      ? '.toolbar.compare-controls'
      : page === 'predictions' || page === 'performance' || page === 'teams'
      ? '.toolbar'
      : '.page-intro';
  const anchor = main.querySelector(anchorSelector);
  if (!anchor) return;

  const anchorRect = anchor.getBoundingClientRect();
  const headerRect = header.getBoundingClientRect();
  const viewportGap = Math.max(16, Math.min(32, anchorRect.left / 6));
  const mainGap = viewportGap;
  const stampWidth = Math.ceil(stamp.scrollWidth);
  const stampLeft = Math.max(viewportGap, anchorRect.left - mainGap - stampWidth);
  const top = Math.max(headerRect.bottom + viewportGap, anchorRect.top);
  const shouldStackStamp = page === 'home'
    ? window.innerWidth < 1280 || anchorRect.left <= stampWidth + mainGap + viewportGap
    : anchorRect.left <= stampWidth + mainGap + viewportGap;

  const matchdayNote = page === 'teams' ? document.getElementById('ranking-matchday-note') : null;
  document.body.classList.toggle('data-stamp-below-intro', shouldStackStamp);
  if (shouldStackStamp) {
    stamp.style.removeProperty('--data-stamp-left');
    stamp.style.removeProperty('--data-stamp-top');
    if (matchdayNote) {
      matchdayNote.style.removeProperty('--matchday-note-left');
      matchdayNote.style.removeProperty('--matchday-note-top');
      matchdayNote.style.removeProperty('--matchday-note-width');
    }
    if (page !== 'home') {
      if (!dataStampPlaceholders.has(stamp)) {
        const placeholder = document.createComment('data-stamp-position');
        stamp.before(placeholder);
        dataStampPlaceholders.set(stamp, placeholder);
      }
      const notice = document.getElementById('ranking-notice');
      const target = (notice && notice.parentNode === anchor.parentNode && notice.nextElementSibling === anchor)
        ? notice
        : anchor;
      const expectedAfterStamp = (matchdayNote && matchdayNote.parentNode === anchor.parentNode && stamp.nextElementSibling === matchdayNote)
        ? matchdayNote.nextElementSibling
        : stamp.nextElementSibling;
      if (expectedAfterStamp !== target) {
        target.before(stamp);
      }
      if (matchdayNote && stamp.nextElementSibling !== matchdayNote) {
        stamp.after(matchdayNote);
      }
    }
  }

  if (!shouldStackStamp) {
    if (page !== 'home') {
      const placeholder = dataStampPlaceholders.get(stamp);
      if (placeholder && placeholder.parentNode && stamp.previousSibling !== placeholder) {
        placeholder.after(stamp);
      }
      if (matchdayNote && stamp.nextElementSibling !== matchdayNote) {
        stamp.after(matchdayNote);
      }
    }
    stamp.style.setProperty('--data-stamp-left', `${stampLeft}px`);
    stamp.style.setProperty('--data-stamp-top', `${top}px`);
    if (matchdayNote) {
      matchdayNote.style.setProperty('--matchday-note-left', `${stampLeft}px`);
      matchdayNote.style.setProperty('--matchday-note-top', `${top + stamp.offsetHeight + 12}px`);
      matchdayNote.style.setProperty('--matchday-note-width', `${stampWidth}px`);
    }
  }
}

let noticePlaceholders = new WeakMap();

function positionRankingNotice() {
  const notice = document.getElementById('ranking-notice');
  const main = document.getElementById('main-content');
  const header = document.querySelector('.site-header');
  const { page } = document.body?.dataset ?? {};
  if (!notice || !main || !header || page !== 'teams') return;

  const anchor = main.querySelector('.toolbar') || main.querySelector('.page-intro');
  if (!anchor) return;

  const anchorRect = anchor.getBoundingClientRect();
  const headerRect = header.getBoundingClientRect();
  const viewportGap = Math.max(16, Math.min(32, anchorRect.left / 6));
  const mainGap = viewportGap;
  const rightGutter = window.innerWidth - anchorRect.right;

  const maxNoticeWidth = 280;
  const minNoticeWidth = 210;
  const availableNoticeWidth = rightGutter - mainGap - viewportGap;
  const shouldStackNotice = availableNoticeWidth < minNoticeWidth;

  document.body.classList.toggle('ranking-notice-stacked', shouldStackNotice);
  if (shouldStackNotice) {
    notice.style.removeProperty('--ranking-notice-left');
    notice.style.removeProperty('--ranking-notice-top');
    notice.style.removeProperty('--ranking-notice-width');
    if (!noticePlaceholders.has(notice)) {
      const placeholder = document.createComment('ranking-notice-position');
      notice.before(placeholder);
      noticePlaceholders.set(notice, placeholder);
    }
    if (notice.nextElementSibling !== anchor) {
      anchor.before(notice);
    }
  } else {
    const placeholder = noticePlaceholders.get(notice);
    if (placeholder && placeholder.parentNode && notice.previousSibling !== placeholder) {
      placeholder.after(notice);
    }

    const noticeWidth = Math.min(maxNoticeWidth, Math.floor(availableNoticeWidth));
    const noticeLeft = Math.round(anchorRect.right + mainGap);
    const top = Math.round(Math.max(headerRect.bottom + viewportGap, anchorRect.top));
    notice.style.setProperty('--ranking-notice-left', `${noticeLeft}px`);
    notice.style.setProperty('--ranking-notice-top', `${top}px`);
    notice.style.setProperty('--ranking-notice-width', `${noticeWidth}px`);
  }
}

function scheduleDataStampPosition() {
  window.requestAnimationFrame(() => {
    positionHomeDataStamp();
    positionRankingNotice();
  });
}

function updateStickyHeaderHeight() {
  const header = document.querySelector('.site-header');
  if (header) {
    const h = header.getBoundingClientRect().height;
    if (h > 0) {
      document.documentElement.style.setProperty('--site-header-height', `${Math.round(h)}px`);
    }
  }
}

initTheme();
initWelcomeModal();
initCopyName();
updateStickyHeaderHeight();
scheduleDataStampPosition();
window.addEventListener('load', () => {
  updateStickyHeaderHeight();
  scheduleDataStampPosition();
}, { once: true });
window.addEventListener('resize', () => {
  updateStickyHeaderHeight();
  scheduleDataStampPosition();
});
window.addEventListener('scroll', () => {
  positionHomeDataStamp();
  positionRankingNotice();
}, { passive: true });
if (typeof ResizeObserver !== 'undefined') {
  const mainContent = document.getElementById('main-content');
  if (mainContent) {
    new ResizeObserver(scheduleDataStampPosition).observe(mainContent);
  }
}
if (document.fonts?.ready) {
  document.fonts.ready.then(scheduleDataStampPosition);
}
run();
