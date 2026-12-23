// The scheduled scan: fetch due sources, filter, match, store, alert.

const MAX_DETAIL_FETCHES = 60;
const SEEDING_DETAIL_FETCHES = 500;
const SEEDING_LOOKBACK_DAYS = 30;
const FETCH_BATCH = 20;

function fetchJsonAll(requests) {
  const out = [];
  for (let i = 0; i < requests.length; i += FETCH_BATCH) {
    const batch = requests.slice(i, i + FETCH_BATCH);
    const responses = UrlFetchApp.fetchAll(batch.map((r) => ({
      url: r.url,
      muteHttpExceptions: true,
      headers: { Accept: 'application/json' },
    })));
    responses.forEach((res, j) => {
      const code = res.getResponseCode();
      let data = null;
      let error = '';
      if (code >= 200 && code < 300) {
        try {
          data = JSON.parse(res.getContentText());
        } catch (e) {
          error = 'bad JSON';
        }
      } else {
        error = 'HTTP ' + code;
      }
      out.push({ req: batch[j], data, error });
    });
  }
  return out;
}

function dueSources(settings, now) {
  return Object.keys(SOURCES).filter((name) => {
    if (!settings.sources[name]) return false;
    const last = Number(props().getProperty('SOURCE_LAST_' + name) || 0);
    return now - last >= SOURCES[name].minIntervalMinutes * 60000;
  });
}

function sourceContext(settings, profiles) {
  return {
    profiles,
    boards: (settings.boards || []).map(parseCompanyBoard).filter(Boolean),
    adzunaAppId: getSecret('ADZUNA_APP_ID'),
    adzunaAppKey: getSecret('ADZUNA_APP_KEY'),
    adzunaCountry: settings.adzunaCountry,
  };
}

function fetchSources(names, ctx, errors) {
  const requests = [];
  names.forEach((name) => SOURCES[name].requests(ctx).forEach((r) => requests.push(Object.assign({ source: name }, r))));
  const failedSources = new Set();
  const jobs = [];
  fetchJsonAll(requests).forEach(({ req, data, error }) => {
    const where = req.source + (req.board ? ':' + req.board.slug : '');
    if (error) {
      errors.push(where + ' ' + error);
      if (!req.board) failedSources.add(req.source);
      return;
    }
    try {
      SOURCES[req.source].parse(data, req).forEach((j) => jobs.push(j));
    } catch (e) {
      errors.push(where + ' parse: ' + e.message);
    }
  });
  const now = String(Date.now());
  names.filter((n) => !failedSources.has(n)).forEach((n) => props().setProperty('SOURCE_LAST_' + n, now));
  return jobs;
}

function fillDetails(candidates, cap, errors) {
  const needDetail = candidates.filter((j) => j.needsDetail);
  const batch = needDetail.slice(0, cap);
  const detailed = new Set();
  fetchJsonAll(batch.map((j) => ({ url: j.detailUrl, job: j }))).forEach(({ req, data, error }) => {
    if (error) {
      errors.push('detail ' + req.job.key + ' ' + error);
      return;
    }
    Object.assign(req.job, SOURCES[req.job.source].parseDetail(data));
    detailed.add(req.job.key);
  });
  return {
    ready: candidates.filter((j) => !j.needsDetail || detailed.has(j.key)),
    deferred: needDetail.slice(cap),
  };
}

function sendAlerts(rows, overflow, profiles, errors) {
  if (!telegramReady() || (!rows.length && !overflow.length)) return [];
  const names = {};
  profiles.forEach((p) => { names[p.id] = p.name; });
  const webAppUrl = ScriptApp.getService().getUrl();
  const sent = [];
  rows.forEach((row) => {
    try {
      const profileNames = String(row.profiles).split(',').map((id) => names[id]).filter(Boolean);
      sendJobAlert(row, profileNames, webAppUrl);
      sent.push(row.key);
      Utilities.sleep(350);
    } catch (e) {
      errors.push('telegram: ' + e.message);
    }
  });
  if (overflow.length) {
    try {
      sendTelegramText('➕ <b>' + overflow.length + ' more matches</b> this scan.' +
        (webAppUrl ? ' <a href="' + escapeHtml(webAppUrl) + '">Open JobRadar</a>' : ''));
    } catch (e) {
      errors.push('telegram: ' + e.message);
    }
  }
  return sent;
}

function sendEmailDigest(rows) {
  if (!rows.length) return;
  const html = rows.map((r) =>
    '<p><a href="' + escapeHtml(r.url) + '"><b>' + escapeHtml(r.title) + '</b></a> · ' + escapeHtml(r.company) +
    '<br>' + escapeHtml(r.location) + ' · ' + escapeHtml(salaryLabel(r)) + ' · match ' + r.score + '%</p>').join('');
  MailApp.sendEmail({
    to: Session.getEffectiveUser().getEmail(),
    subject: 'JobRadar: ' + rows.length + ' new job match' + (rows.length === 1 ? '' : 'es'),
    htmlBody: html,
  });
}

function runScan() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return { skipped: 'another scan is running' };
  try {
    return scanOnce();
  } finally {
    lock.releaseLock();
  }
}

function scanOnce() {
  const started = Date.now();
  const errors = [];
  const settings = getSettings();
  const stored = readProfiles().filter((p) => p.enabled !== false);
  const profiles = stored.map(normalizeProfile);
  const run = { at: new Date(started).toISOString(), fetched: 0, candidates: 0, newMatches: 0, notified: 0, errors };
  if (!profiles.length) {
    run.errors.push('no active profiles');
    run.durationMs = Date.now() - started;
    recordRun(run);
    return run;
  }

  const names = dueSources(settings, started);
  const fetched = fetchSources(names, sourceContext(settings, stored), errors);
  run.fetched = fetched.length;

  const known = readJobs();
  const seeding = stored.some((p) => !p.seeded);
  const maxAgeDays = Number(settings.maxAgeDays) || 7;
  // A first scan looks further back to fill the dashboard; alerts still respect maxAgeDays.
  const fresh = freshJobs(fetched, {
    knownKeys: known.map((r) => r.key),
    knownDedupe: known.map((r) => r.dedupeKey),
    maxAgeDays: seeding ? Math.max(maxAgeDays, SEEDING_LOOKBACK_DAYS) : maxAgeDays,
    now: started,
  });
  const seen = readSeen();
  const { ready, deferred } = fillDetails(
    candidatesFor(fresh.filter((j) => !seen.has(j.key)), profiles),
    seeding ? SEEDING_DETAIL_FETCHES : MAX_DETAIL_FETCHES,
    errors,
  );
  run.candidates = ready.length;

  const { matched, rejected } = evaluateJobs(ready, profiles);
  // While seeding, whatever did not fit the budget is old news; otherwise it waits for the next run.
  addSeen(rejected.concat(seeding ? deferred : []).map((j) => j.key));
  const nowIso = new Date().toISOString();
  const rows = matched.map((m) => buildRow(m.job, m.matches, nowIso));
  const resume = getResume();
  if (resume) {
    rows.forEach((row, i) => Object.assign(row, resumeFields(resume.text, matched[i].job.description, row.title)));
  }
  appendJobs(rows);
  saveDescriptions(matched.map((m) => ({ key: m.job.key, text: m.job.description })));
  run.newMatches = rows.length;

  const seededIds = stored.filter((p) => p.seeded).map((p) => p.id);
  const { send, overflow } = chooseAlerts(rows, seededIds, Number(settings.maxAlertsPerScan) || 8, started - maxAgeDays * 86400000);
  const sent = sendAlerts(send, overflow, profiles, errors);
  markNotified(sent);
  run.notified = sent.length;
  if (settings.emailDigest) {
    try {
      sendEmailDigest(send.concat(overflow));
    } catch (e) {
      errors.push('email: ' + e.message);
    }
  }

  if (names.length) {
    stored.filter((p) => !p.seeded).forEach((p) => {
      writeProfile(Object.assign(p, { seeded: true }));
      if (!telegramReady()) return;
      try {
        sendTelegramText(seedSummaryMessage(p, rows));
      } catch (e) {
        errors.push('telegram: ' + e.message);
      }
    });
  }
  maybePrune();
  run.sources = names;
  run.durationMs = Date.now() - started;
  recordRun(run);
  return run;
}

function resumeFields(resumeText, description, title) {
  const a = analyzeResume(resumeText, description, title);
  if (!a.matched.length && !a.missing.length) return { resumeScore: '', resumeMissing: '' };
  return {
    resumeScore: a.score,
    resumeMissing: a.missing.filter((s) => s.importance === 'required').slice(0, 4).map((s) => s.name).join(', '),
  };
}

function maybePrune() {
  const last = Number(props().getProperty('LAST_PRUNE') || 0);
  if (Date.now() - last < 86400000) return;
  pruneJobs(30);
  pruneSeen(45);
  props().setProperty('LAST_PRUNE', String(Date.now()));
}
