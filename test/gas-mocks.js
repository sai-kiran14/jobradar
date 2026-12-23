// Minimal in-memory fakes of the Apps Script services JobRadar uses.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

class FakeSheet {
  constructor(name) { this.name = name; this.rows = []; }
  getLastRow() { return this.rows.length; }
  getLastColumn() { return this.rows.length ? Math.max(...this.rows.map((r) => r.length)) : 0; }
  ensure(r, c) {
    while (this.rows.length < r) this.rows.push([]);
    for (let i = 0; i < r; i++) while (this.rows[i].length < c) this.rows[i].push('');
  }
  getRange(a, col, nr, nc) {
    if (typeof a === 'string') return new FakeRange(this, 1, 1, Math.max(this.rows.length, 1), 1);
    return new FakeRange(this, a, col, nr || 1, nc || 1);
  }
  appendRow(row) { this.rows.push(row.slice()); }
  deleteRows(start, n) { this.rows.splice(start - 1, n); }
  deleteRow(r) { this.rows.splice(r - 1, 1); }
  setFrozenRows() {}
  getName() { return this.name; }
}

class FakeRange {
  constructor(sheet, r, c, nr, nc) { Object.assign(this, { sheet, r, c, nr, nc }); }
  getValues() {
    this.sheet.ensure(this.r + this.nr - 1, this.c + this.nc - 1);
    return this.sheet.rows.slice(this.r - 1, this.r - 1 + this.nr).map((row) => row.slice(this.c - 1, this.c - 1 + this.nc));
  }
  setValues(values) {
    this.sheet.ensure(this.r + values.length - 1, this.c + values[0].length - 1);
    values.forEach((row, i) => row.forEach((v, j) => { this.sheet.rows[this.r - 1 + i][this.c - 1 + j] = v; }));
    return this;
  }
  setValue(v) { return this.setValues([[v]]); }
  getValue() { return this.getValues()[0][0]; }
  clearContent() { return this.setValues(Array.from({ length: this.nr }, () => Array(this.nc).fill(''))); }
  setFontWeight() { return this; }
  setNumberFormat() { return this; }
  getRow() { return this.r; }
  createTextFinder(text) {
    const range = this;
    return {
      matchEntireCell() { return this; },
      findNext() {
        const i = range.sheet.rows.findIndex((row) => String(row[range.c - 1]) === text);
        return i >= 0 ? new FakeRange(range.sheet, i + 1, range.c, 1, 1) : null;
      },
    };
  }
}

class FakeSpreadsheet {
  constructor() { this.sheets = [new FakeSheet('Sheet1')]; }
  getId() { return 'sheet-id'; }
  getUrl() { return 'https://docs.google.com/spreadsheets/d/sheet-id'; }
  getSheetByName(n) { return this.sheets.find((s) => s.name === n) || null; }
  insertSheet(n) { const s = new FakeSheet(n); this.sheets.push(s); return s; }
  getSheets() { return this.sheets; }
  deleteSheet(s) { this.sheets = this.sheets.filter((x) => x !== s); }
}

function fakeResponse(code, body) {
  return { getResponseCode: () => code, getContentText: () => (typeof body === 'string' ? body : JSON.stringify(body)) };
}

function createGas(router) {
  const store = {};
  const ss = new FakeSpreadsheet();
  const triggers = [];
  const telegram = [];
  const fetchLog = [];

  const drive = { calls: [], exportText: '', failExport: false };

  function route(url, opts) {
    fetchLog.push(url);
    if (url.includes('googleapis.com') && url.includes('drive')) {
      const method = (opts && opts.method) || 'get';
      drive.calls.push({ method, url, contentType: opts && opts.contentType, auth: opts && opts.headers && opts.headers.Authorization });
      if (url.includes('/upload/drive/v3/files')) return fakeResponse(200, { id: 'tmpdoc1' });
      if (url.includes('/export')) return drive.failExport ? fakeResponse(500, 'boom') : fakeResponse(200, drive.exportText);
      if (method === 'delete') return fakeResponse(204, '');
    }
    const tgMatch = /api\.telegram\.org\/bot[^/]+\/(\w+)/.exec(url);
    if (tgMatch) {
      const payload = JSON.parse((opts && opts.payload) || '{}');
      telegram.push({ method: tgMatch[1], payload });
      if (tgMatch[1] === 'getMe') return fakeResponse(200, { ok: true, result: { username: 'test_radar_bot' } });
      if (tgMatch[1] === 'getUpdates') {
        return fakeResponse(200, { ok: true, result: [{ message: { chat: { id: 42, type: 'private', first_name: 'Sai' } } }] });
      }
      return fakeResponse(200, { ok: true, result: true });
    }
    const hit = router(url);
    return hit === undefined ? fakeResponse(404, 'not found') : fakeResponse(200, hit);
  }

  const globals = {
    console: { log() {}, warn() {}, error: console.error },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (k in store ? store[k] : null),
        setProperty: (k, v) => { store[k] = String(v); },
        deleteProperty: (k) => { delete store[k]; },
      }),
    },
    SpreadsheetApp: { create: () => ss, openById: () => ss },
    UrlFetchApp: { fetch: route, fetchAll: (reqs) => reqs.map((r) => route(r.url, r)) },
    ScriptApp: {
      getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/abc/exec' }),
      getOAuthToken: () => 'oauth-token',
      AuthMode: { FULL: 'FULL' },
      AuthorizationStatus: { REQUIRED: 'REQUIRED', NOT_REQUIRED: 'NOT_REQUIRED' },
      requireAllScopes: () => { drive.requiredAll = (drive.requiredAll || 0) + 1; },
      getAuthorizationInfo: () => ({ getAuthorizationStatus: () => (drive.unauthorized ? 'REQUIRED' : 'NOT_REQUIRED') }),
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: (t) => triggers.splice(triggers.indexOf(t), 1),
      newTrigger: (fn) => {
        const b = { timeBased: () => b, everyMinutes: () => b, everyHours: () => b,
          create: () => triggers.push({ getHandlerFunction: () => fn }) };
        return b;
      },
    },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    Utilities: {
      sleep() {},
      getUuid: () => Math.random().toString(16).slice(2) + '00000000',
      base64Decode: (b64) => Array.from(Buffer.from(b64, 'base64')),
      newBlob: (data, mimeType) => ({
        mimeType,
        getBytes: () => Array.from(Buffer.from(String(data), 'utf8')),
        getDataAsString: () => Buffer.from(data).toString('utf8'),
      }),
    },
    MailApp: { sendEmail() {} },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'me@example.com' }) },
    HtmlService: {},
    Drive: {
      Files: {
        create: (meta, blob, opts) => {
          drive.calls.push({ method: 'create', meta, mimeType: blob.mimeType, opts });
          if (drive.failCreate) throw new Error(drive.failCreate);
          return { id: 'tmpdoc1' };
        },
        remove: (id) => { drive.calls.push({ method: 'delete', id }); },
      },
    },
  };
  const ctx = vm.createContext(globals);
  const dir = path.join(__dirname, '..', 'src');
  fs.readdirSync(dir).filter((f) => f.endsWith('.gs')).sort().forEach((f) => {
    vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), ctx, { filename: f });
  });
  return { ctx, run: (code) => vm.runInContext(code, ctx), store, ss, triggers, telegram, fetchLog, drive };
}

module.exports = { createGas };
