// Web app entry points and the API the dashboard calls through google.script.run.

const JOB_STATUSES = ['new', 'saved', 'applied', 'dismissed'];

function doGet(e) {
  const action = e && e.parameter && e.parameter.action;
  if (action) return handleLinkAction(action, e.parameter.key);
  return HtmlService.createTemplateFromFile('Index').evaluate()
    .setTitle('JobRadar')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover')
    .setFaviconUrl('https://www.gstatic.com/images/icons/material/system/2x/radar_black_48dp.png');
}

function include(name) {
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}

// Save/Dismiss buttons in Telegram open these links.
function handleLinkAction(action, key) {
  const ok = JOB_STATUSES.includes(action) && key && updateJobField(key, 'status', action);
  const url = ScriptApp.getService().getUrl();
  const msg = ok ? (action === 'saved' ? '⭐ Saved' : action === 'dismissed' ? '✖ Dismissed' : 'Updated') : 'Job not found';
  return HtmlService.createHtmlOutput(
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<div style="font:18px system-ui;padding:40px;text-align:center">' + msg +
    '<p><a href="' + url + '" target="_top">Open JobRadar</a></p></div>',
  ).setTitle('JobRadar');
}

// Run once from the editor: authorizes scopes, creates the sheet, starts monitoring.
function setup() {
  // Google lets people untick individual permissions; this asks again for any that are missing.
  if (typeof ScriptApp.requireAllScopes === 'function') ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL);
  db();
  sheet('Jobs', JOB_HEADERS);
  sheet('Profiles', PROFILE_HEADERS);
  sheet('Seen', SEEN_HEADERS);
  sheet('Runs', RUN_HEADERS);
  sheet('Descriptions', DESC_HEADERS);
  sheet('Resume', RESUME_HEADERS);
  setMonitoring(true, getSettings().intervalMinutes);
  console.log('JobRadar ready. Data sheet: %s', db().getUrl());
}

function monitoringTrigger() {
  return ScriptApp.getProjectTriggers().find((t) => t.getHandlerFunction() === 'runScan') || null;
}

function setMonitoring(on, minutes) {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'runScan')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  const settings = getSettings();
  const interval = [15, 30, 60].includes(Number(minutes)) ? Number(minutes) : settings.intervalMinutes;
  if (on) {
    const builder = ScriptApp.newTrigger('runScan').timeBased();
    if (interval === 60) builder.everyHours(1).create();
    else builder.everyMinutes(interval).create();
  }
  putSettings(Object.assign(settings, { intervalMinutes: interval }));
  return getAppState();
}

function newId() {
  return Utilities.getUuid().slice(0, 8);
}

function profileView(p, jobs) {
  const mine = jobs.filter((j) => String(j.profiles).split(',').includes(p.id));
  return Object.assign({}, p, {
    newCount: mine.filter((j) => j.status === 'new').length,
    totalCount: mine.length,
    linkedin: linkedinUrl(p, '24h'),
    linkedinHour: linkedinUrl(p, '1h'),
    indeed: indeedUrl(p),
  });
}

function getAppState() {
  const settings = getSettings();
  const jobs = readJobs();
  const profiles = readProfiles().map((p) => profileView(p, jobs));
  const weekAgo = Date.now() - 7 * 86400000;
  const recentNew = jobs.filter((j) => j.status === 'new' && new Date(j.discoveredAt).getTime() >= weekAgo);
  return {
    settings,
    profiles,
    stats: {
      newJobs: recentNew.length,
      topMatches: recentNew.filter((j) => Number(j.score) >= 70).length,
      activeProfiles: profiles.filter((p) => p.enabled !== false).length,
      saved: jobs.filter((j) => j.status === 'saved' || j.status === 'applied').length,
    },
    telegram: {
      hasToken: Boolean(getSecret('TELEGRAM_TOKEN')),
      hasChat: Boolean(getSecret('TELEGRAM_CHAT_ID')),
      botName: getSecret('TELEGRAM_BOT_NAME'),
    },
    adzunaConfigured: Boolean(getSecret('ADZUNA_APP_ID') && getSecret('ADZUNA_APP_KEY')),
    monitoring: Boolean(monitoringTrigger()),
    lastRun: lastRun(),
    sheetUrl: db().getUrl(),
    resume: resumeInfo(),
    sourceLabels: Object.keys(SOURCES).reduce((o, k) => Object.assign(o, { [k]: SOURCES[k].label }), {}),
  };
}

function getJobs(filter) {
  const f = filter || {};
  const statuses = f.statuses || ['new'];
  return readJobs()
    .filter((j) => statuses.includes(j.status))
    .filter((j) => !f.profileId || String(j.profiles).split(',').includes(f.profileId))
    .sort((a, b) => String(b.discoveredAt).localeCompare(String(a.discoveredAt)) || b.score - a.score)
    .slice(0, f.limit || 200)
    .map((j) => {
      const out = Object.assign({}, j);
      delete out._row;
      out.salaryLabel = salaryLabel(j);
      out.sourceLabel = (SOURCES[j.source] || {}).label || j.source;
      return out;
    });
}

function setJobStatus(key, status) {
  if (!JOB_STATUSES.includes(status)) throw new Error('Unknown status ' + status);
  if (!updateJobField(key, 'status', status)) throw new Error('Job not found');
  return true;
}

const PROFILE_FIELDS = [
  'name', 'enabled', 'titleKeywords', 'skills', 'mustHave', 'excludeTitle', 'excludeText',
  'locations', 'workplaces', 'employmentTypes', 'minSalary', 'maxYears', 'sponsorship',
];

function saveProfile(input) {
  const existing = input.id ? readProfiles().find((p) => p.id === input.id) : null;
  const profile = existing ? Object.assign({}, existing) : { id: newId(), createdAt: new Date().toISOString() };
  PROFILE_FIELDS.forEach((f) => { if (f in input) profile[f] = input[f]; });
  if (!String(profile.name || '').trim()) throw new Error('Give the profile a name');
  const filtersChanged = !existing || PROFILE_FIELDS.some((f) => f !== 'enabled' && f !== 'name' && String(existing[f]) !== String(profile[f]));
  if (filtersChanged) {
    // Re-judge already-rejected jobs against the new filters, quietly on the next scan.
    profile.seeded = false;
    clearSeen();
  }
  writeProfile(profile);
  return getAppState();
}

function deleteProfile(id) {
  removeProfile(id);
  return getAppState();
}

function saveSettings(input) {
  const settings = getSettings();
  ['displayName', 'maxAgeDays', 'maxAlertsPerScan', 'emailDigest', 'adzunaCountry'].forEach((k) => {
    if (k in input) settings[k] = input[k];
  });
  if (input.sources) settings.sources = Object.assign(settings.sources, input.sources);
  const bad = [];
  if ('boards' in input) {
    const boards = [];
    splitList(input.boards).forEach((line) => {
      const b = parseCompanyBoard(line);
      if (!b) bad.push(line);
      else if (!boards.includes(formatBoard(b))) boards.push(formatBoard(b));
    });
    settings.boards = boards;
  }
  if (input.adzunaAppId !== undefined) setSecret('ADZUNA_APP_ID', String(input.adzunaAppId).trim());
  if (input.adzunaAppKey !== undefined) setSecret('ADZUNA_APP_KEY', String(input.adzunaAppKey).trim());
  putSettings(settings);
  return Object.assign(getAppState(), { unrecognizedBoards: bad });
}

function saveTelegramToken(token) {
  const t = String(token || '').trim();
  if (!/^\d+:[\w-]{30,}$/.test(t)) throw new Error('That does not look like a bot token from @BotFather');
  setSecret('TELEGRAM_TOKEN', t);
  try {
    const me = tg('getMe', {});
    setSecret('TELEGRAM_BOT_NAME', me.username);
  } catch (e) {
    setSecret('TELEGRAM_TOKEN', '');
    throw e;
  }
  setSecret('TELEGRAM_CHAT_ID', '');
  return getAppState();
}

function connectTelegramChat() {
  const chat = findTelegramChat();
  if (!chat) throw new Error('No message found. Open your bot in Telegram, press Start (or send /start), then try again.');
  sendTelegramText('✅ <b>JobRadar connected.</b> New job matches will arrive here.');
  return getAppState();
}

function sendTestAlert() {
  const webAppUrl = ScriptApp.getService().getUrl();
  sendJobAlert({
    key: 'test', source: 'greenhouse', title: 'Senior Full Stack Engineer (test alert)', company: 'Example Technologies',
    location: 'Remote — United States', workplace: 'remote', employment: 'full-time', salaryMin: 130000, salaryMax: 165000,
    postedAt: new Date(Date.now() - 5 * 60000).toISOString(), sponsorship: 'unknown', years: 5, score: 85,
    skills: 'React, Java, AWS', url: 'https://example.com',
  }, ['Test profile'], webAppUrl);
  return true;
}

function disconnectTelegram() {
  ['TELEGRAM_TOKEN', 'TELEGRAM_CHAT_ID', 'TELEGRAM_BOT_NAME'].forEach((k) => setSecret(k, ''));
  return getAppState();
}

function scanNow() {
  const run = runScan();
  return Object.assign(getAppState(), { scanResult: run });
}

function resumeInfo() {
  const r = getResume();
  if (!r) return null;
  return { fileName: r.fileName, updatedAt: r.updatedAt, chars: String(r.text).length, skills: extractSkills(r.text) };
}

// Re-scores every stored job that has a description, after the resume changes.
function rescoreJobs() {
  const resume = getResume();
  const descriptions = readDescriptions();
  const scores = {};
  readJobs().forEach((j) => {
    if (!resume) scores[j.key] = { score: '', missing: '' };
    else if (descriptions[j.key]) {
      const f = resumeFields(resume.text, descriptions[j.key], j.title);
      scores[j.key] = { score: f.resumeScore, missing: f.resumeMissing };
    }
  });
  writeResumeScores(scores);
  return Object.keys(scores).length;
}

function uploadResume(file) {
  const text = extractResumeText(file);
  putResume(String(file.name || 'resume'), text);
  rescoreJobs();
  return getAppState();
}

function saveResumeText(text) {
  const clean = String(text || '').trim();
  if (clean.length < 200) throw new Error('Paste your whole resume (at least a few lines)');
  putResume('Pasted text', clean);
  rescoreJobs();
  return getAppState();
}

function deleteResume() {
  clearResume();
  rescoreJobs();
  return getAppState();
}

function requireResume() {
  const r = getResume();
  if (!r) throw new Error('Add your resume in the Resume tab first');
  return r;
}

function analyzeJob(key) {
  const resume = requireResume();
  const job = readJobs().find((j) => j.key === key);
  if (!job) throw new Error('Job not found');
  const view = { key: job.key, title: job.title, company: job.company, url: job.url };
  const description = readDescription(key);
  if (!description) return { job: view, needsDescription: true };
  return { job: view, analysis: analyzeResume(resume.text, description, job.title) };
}

function analyzeText(jobText, title) {
  const resume = requireResume();
  if (String(jobText || '').trim().length < 100) throw new Error('Paste the full job description');
  return { job: { title: title || '' }, analysis: analyzeResume(resume.text, jobText, title || '') };
}
