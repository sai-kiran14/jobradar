// Persistence: a private Google Sheet for jobs/profiles/runs, Script Properties for settings and secrets.

const JOB_HEADERS = [
  'key', 'dedupeKey', 'source', 'title', 'company', 'location', 'workplace', 'employment', 'url',
  'postedAt', 'discoveredAt', 'salaryMin', 'salaryMax', 'salaryText', 'sponsorship', 'years',
  'profiles', 'skills', 'score', 'status', 'notified', 'snippet', 'resumeScore', 'resumeMissing',
];
const DESC_HEADERS = ['key', 'text'];
const RESUME_HEADERS = ['updatedAt', 'fileName', 'text'];
const MAX_CELL_CHARS = 45000;
const PROFILE_HEADERS = ['id', 'json', 'updatedAt'];
const SEEN_HEADERS = ['key', 'at'];
const RUN_HEADERS = ['at', 'durationMs', 'fetched', 'candidates', 'newMatches', 'notified', 'errors'];

// A function so it does not depend on the order Apps Script loads files in.
function defaultSettings() {
  return {
    displayName: '',
    intervalMinutes: 30,
    maxAgeDays: 7,
    maxAlertsPerScan: 8,
    emailDigest: false,
    sources: { remoteok: true, remotive: true, arbeitnow: false, adzuna: true, greenhouse: true, lever: true, ashby: true },
    boards: DEFAULT_BOARDS,
    adzunaCountry: 'us',
  };
}

function props() {
  return PropertiesService.getScriptProperties();
}

function getSecret(name) {
  return props().getProperty(name) || '';
}

function setSecret(name, value) {
  if (value) props().setProperty(name, value);
  else props().deleteProperty(name);
}

function getSettings() {
  const raw = props().getProperty('SETTINGS');
  const saved = raw ? JSON.parse(raw) : {};
  const defaults = defaultSettings();
  return Object.assign({}, defaults, saved, {
    sources: Object.assign({}, defaults.sources, saved.sources || {}),
  });
}

function putSettings(settings) {
  props().setProperty('SETTINGS', JSON.stringify(settings));
}

let dbCache = null;

function db() {
  if (dbCache) return dbCache;
  dbCache = openDb();
  return dbCache;
}

function openDb() {
  const id = props().getProperty('SPREADSHEET_ID');
  if (id) {
    try {
      return SpreadsheetApp.openById(id);
    } catch (e) {
      console.warn('Spreadsheet %s not reachable, creating a new one: %s', id, e);
    }
  }
  const ss = SpreadsheetApp.create('JobRadar Data');
  props().setProperty('SPREADSHEET_ID', ss.getId());
  return ss;
}

function sheet(name, headers) {
  const ss = db();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
    const blank = ss.getSheetByName('Sheet1');
    if (blank && ss.getSheets().length > 1) ss.deleteSheet(blank);
  } else if (sh.getLastColumn() < headers.length) {
    // Columns added in a newer version go on the end, so older rows stay valid.
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
  }
  return sh;
}

function cellOut(v) {
  return v instanceof Date ? v.toISOString() : v;
}

function readRows(sh, headers) {
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, headers.length).getValues().map((row, i) => {
    const o = { _row: i + 2 };
    headers.forEach((h, c) => { o[h] = cellOut(row[c]); });
    return o;
  });
}

function toRow(obj, headers) {
  return headers.map((h) => (obj[h] === null || obj[h] === undefined ? '' : obj[h]));
}

function jobsSheet() {
  return sheet('Jobs', JOB_HEADERS);
}

function readJobs() {
  return readRows(jobsSheet(), JOB_HEADERS);
}

function appendJobs(rows) {
  if (!rows.length) return;
  const sh = jobsSheet();
  const start = sh.getLastRow() + 1;
  const range = sh.getRange(start, 1, rows.length, JOB_HEADERS.length);
  range.setNumberFormat('@');
  range.setValues(rows.map((r) => toRow(r, JOB_HEADERS)));
}

function findJobRow(key) {
  const sh = jobsSheet();
  const cell = sh.getRange('A:A').createTextFinder(key).matchEntireCell(true).findNext();
  return cell ? cell.getRow() : 0;
}

function updateJobField(key, field, value) {
  const row = findJobRow(key);
  if (!row) return false;
  jobsSheet().getRange(row, JOB_HEADERS.indexOf(field) + 1).setValue(value);
  return true;
}

function markNotified(keys) {
  if (!keys.length) return;
  const sh = jobsSheet();
  const wanted = new Set(keys);
  const last = sh.getLastRow();
  if (last < 2) return;
  const col = JOB_HEADERS.indexOf('notified') + 1;
  const keyCol = sh.getRange(2, 1, last - 1, 1).getValues();
  const notified = sh.getRange(2, col, last - 1, 1).getValues();
  keyCol.forEach((r, i) => { if (wanted.has(r[0])) notified[i][0] = 'yes'; });
  sh.getRange(2, col, last - 1, 1).setValues(notified);
}

// Keeps saved/applied jobs forever; drops new/dismissed ones older than `days`.
function pruneJobs(days) {
  const sh = jobsSheet();
  const cutoff = Date.now() - days * 86400000;
  const rows = readJobs();
  const keep = rows.filter((r) =>
    r.status === 'saved' || r.status === 'applied' || new Date(r.discoveredAt).getTime() >= cutoff);
  if (keep.length === rows.length) return 0;
  sh.getRange(2, 1, Math.max(sh.getLastRow() - 1, 1), JOB_HEADERS.length).clearContent();
  if (keep.length) {
    sh.getRange(2, 1, keep.length, JOB_HEADERS.length).setNumberFormat('@')
      .setValues(keep.map((r) => toRow(r, JOB_HEADERS)));
  }
  pruneDescriptions(new Set(keep.map((r) => r.key)));
  return rows.length - keep.length;
}

function saveDescriptions(entries) {
  if (!entries.length) return;
  const sh = sheet('Descriptions', DESC_HEADERS);
  sh.getRange(sh.getLastRow() + 1, 1, entries.length, 2).setNumberFormat('@')
    .setValues(entries.map((e) => [e.key, String(e.text || '').slice(0, MAX_CELL_CHARS)]));
}

function readDescriptions() {
  const out = {};
  readRows(sheet('Descriptions', DESC_HEADERS), DESC_HEADERS).forEach((r) => { out[r.key] = String(r.text || ''); });
  return out;
}

function readDescription(key) {
  const sh = sheet('Descriptions', DESC_HEADERS);
  const cell = sh.getRange('A:A').createTextFinder(key).matchEntireCell(true).findNext();
  return cell ? String(sh.getRange(cell.getRow(), 2).getValue() || '') : '';
}

function pruneDescriptions(keepKeys) {
  const sh = sheet('Descriptions', DESC_HEADERS);
  const rows = readRows(sh, DESC_HEADERS);
  const keep = rows.filter((r) => keepKeys.has(r.key));
  if (keep.length === rows.length) return;
  sh.getRange(2, 1, rows.length, 2).clearContent();
  if (keep.length) sh.getRange(2, 1, keep.length, 2).setValues(keep.map((r) => [r.key, r.text]));
}

function getResume() {
  const rows = readRows(sheet('Resume', RESUME_HEADERS), RESUME_HEADERS);
  return rows.length && rows[0].text ? rows[0] : null;
}

function putResume(fileName, text) {
  const sh = sheet('Resume', RESUME_HEADERS);
  sh.getRange(2, 1, 1, 3).setNumberFormat('@')
    .setValues([[new Date().toISOString(), fileName, String(text).slice(0, MAX_CELL_CHARS)]]);
}

function clearResume() {
  const sh = sheet('Resume', RESUME_HEADERS);
  if (sh.getLastRow() > 1) sh.deleteRows(2, sh.getLastRow() - 1);
}

function writeResumeScores(scores) {
  const sh = jobsSheet();
  const last = sh.getLastRow();
  if (last < 2) return;
  const keys = sh.getRange(2, 1, last - 1, 1).getValues();
  const col = JOB_HEADERS.indexOf('resumeScore') + 1;
  const values = sh.getRange(2, col, last - 1, 2).getValues();
  keys.forEach((r, i) => {
    if (r[0] in scores) values[i] = [scores[r[0]].score, scores[r[0]].missing];
  });
  sh.getRange(2, col, last - 1, 2).setValues(values);
}

function readProfiles() {
  return readRows(sheet('Profiles', PROFILE_HEADERS), PROFILE_HEADERS)
    .map((r) => Object.assign(JSON.parse(r.json), { _row: r._row }));
}

function writeProfile(profile) {
  const sh = sheet('Profiles', PROFILE_HEADERS);
  const existing = readProfiles().find((p) => p.id === profile.id);
  const clean = Object.assign({}, profile);
  delete clean._row;
  const row = [clean.id, JSON.stringify(clean), new Date().toISOString()];
  if (existing) sh.getRange(existing._row, 1, 1, 3).setValues([row]);
  else sh.appendRow(row);
  return clean;
}

function removeProfile(id) {
  const p = readProfiles().find((x) => x.id === id);
  if (p) sheet('Profiles', PROFILE_HEADERS).deleteRow(p._row);
}

// Keys of jobs already judged and rejected, so they are neither refetched nor re-alerted.
function readSeen() {
  const sh = sheet('Seen', SEEN_HEADERS);
  const last = sh.getLastRow();
  if (last < 2) return new Set();
  return new Set(sh.getRange(2, 1, last - 1, 1).getValues().map((r) => r[0]));
}

function addSeen(keys) {
  if (!keys.length) return;
  const sh = sheet('Seen', SEEN_HEADERS);
  const at = new Date().toISOString();
  sh.getRange(sh.getLastRow() + 1, 1, keys.length, 2).setNumberFormat('@').setValues(keys.map((k) => [k, at]));
}

function clearSeen() {
  const sh = sheet('Seen', SEEN_HEADERS);
  if (sh.getLastRow() > 1) sh.deleteRows(2, sh.getLastRow() - 1);
}

function pruneSeen(days) {
  const sh = sheet('Seen', SEEN_HEADERS);
  const rows = readRows(sh, SEEN_HEADERS);
  const cutoff = Date.now() - days * 86400000;
  const keep = rows.filter((r) => new Date(r.at).getTime() >= cutoff);
  if (keep.length === rows.length) return;
  sh.getRange(2, 1, rows.length, 2).clearContent();
  if (keep.length) sh.getRange(2, 1, keep.length, 2).setValues(keep.map((r) => [r.key, r.at]));
}

function recordRun(run) {
  props().setProperty('LAST_SCAN', JSON.stringify(run));
  const sh = sheet('Runs', RUN_HEADERS);
  sh.appendRow(toRow(Object.assign({}, run, { errors: (run.errors || []).join(' | ') }), RUN_HEADERS));
  if (sh.getLastRow() > 500) sh.deleteRows(2, sh.getLastRow() - 500);
}

function lastRun() {
  const raw = props().getProperty('LAST_SCAN');
  return raw ? JSON.parse(raw) : null;
}
