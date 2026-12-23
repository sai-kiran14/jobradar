const test = require('node:test');
const assert = require('node:assert/strict');
const { createGas } = require('./gas-mocks');
const { fixture } = require('./load');

function setupWorld() {
  const ashby = fixture('ashby');
  const router = (url) => {
    if (url.includes('remoteok.com')) return fixture('remoteok');
    if (url.includes('remotive.com')) return fixture('remotive');
    if (url.includes('boards-api.greenhouse.io/v1/boards/discord/jobs/')) return fixture('greenhouse_detail');
    if (url.includes('boards-api.greenhouse.io/v1/boards/discord/jobs')) return fixture('greenhouse_list');
    if (url.includes('api.lever.co/v0/postings/palantir')) return fixture('lever');
    if (url.includes('api.ashbyhq.com/posting-api/job-board/linear')) return ashby;
    return undefined;
  };
  const gas = createGas(router);
  gas.run('setup()');
  gas.run(`saveSettings({ maxAgeDays: 3650, boards: ['greenhouse:discord', 'https://jobs.lever.co/palantir', 'ashby:linear', 'nonsense'] })`);
  return { gas, ashby };
}

test('full flow: seed quietly, then alert once on a new job', () => {
  const { gas, ashby } = setupWorld();
  assert.equal(gas.triggers.length, 1);
  assert.deepEqual(JSON.parse(gas.run('JSON.stringify(getSettings().boards)')), ['greenhouse:discord', 'lever:palantir', 'ashby:linear']);

  gas.run(`saveTelegramToken('123456789:${'A'.repeat(35)}')`);
  gas.run('connectTelegramChat()');
  assert.equal(gas.store.TELEGRAM_CHAT_ID, '42');
  assert.equal(gas.store.TELEGRAM_BOT_NAME, 'test_radar_bot');

  gas.run(`saveProfile({ name: 'Engineers', titleKeywords: 'engineer', skills: 'TypeScript, React, Go',
    locations: '', workplaces: '', employmentTypes: '', sponsorship: 'any' })`);

  const first = gas.run('runScan()');
  assert.equal(first.errors.length, 0, first.errors.join('; '));
  assert.ok(first.newMatches > 0, 'seed scan stores matches');
  assert.equal(first.notified, 0, 'seed scan sends no alerts');
  const summaries = gas.telegram.filter((t) => t.method === 'sendMessage' && /First scan done: Engineers/.test(t.payload.text));
  assert.equal(summaries.length, 1, 'seed scan sends one summary');
  assert.match(summaries[0].payload.text, new RegExp(first.newMatches + ' recent matches'));
  assert.equal(gas.telegram.filter((t) => t.method === 'sendMessage' && t.payload.reply_markup).length, 0);
  assert.equal(gas.run('readProfiles()[0].seeded'), true);
  const state = gas.run('getAppState()');
  assert.equal(state.stats.newJobs, first.newMatches);
  assert.ok(state.profiles[0].linkedin.startsWith('https://www.linkedin.com/jobs/search/'));

  const second = gas.run('runScan()');
  assert.equal(second.newMatches, 0, 'nothing new on a repeat scan');
  assert.equal(gas.telegram.filter((t) => /First scan done/.test((t.payload || {}).text || '')).length, 1, 'summary only once');

  const fresh = JSON.parse(JSON.stringify(ashby.jobs[4]));
  fresh.id = 'brand-new-id';
  fresh.title = 'Senior Software Engineer, TypeScript';
  fresh.publishedAt = new Date().toISOString();
  fresh.descriptionPlain = 'Build with TypeScript and React. Visa sponsorship is available.';
  ashby.jobs.push(fresh);

  const third = gas.run('runScan()');
  assert.equal(third.newMatches, 1);
  assert.equal(third.notified, 1);
  const alert = gas.telegram.filter((t) => t.method === 'sendMessage' && t.payload.reply_markup).pop();
  assert.equal(alert.payload.chat_id, '42');
  assert.match(alert.payload.text, /Senior Software Engineer, TypeScript/);
  assert.match(alert.payload.text, /Sponsorship mentioned/);
  assert.match(alert.payload.text, /via Ashby/);
  const [[view], [save, dismiss]] = alert.payload.reply_markup.inline_keyboard;
  assert.equal(view.url, fresh.jobUrl);
  assert.match(save.url, /action=saved&key=ashby%3Alinear-brand-new-id/);
  assert.match(dismiss.url, /action=dismissed/);

  gas.run(`setJobStatus('ashby:linear-brand-new-id', 'saved')`);
  const saved = gas.run(`getJobs({ statuses: ['saved'] })`);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].sourceLabel, 'Ashby');
});

test('Remotive is throttled to its interval; Greenhouse is not', () => {
  const { gas } = setupWorld();
  gas.run(`saveProfile({ name: 'Any', titleKeywords: 'engineer' })`);
  gas.run('runScan()');
  const before = gas.fetchLog.filter((u) => u.includes('remotive.com')).length;
  const ghBefore = gas.fetchLog.filter((u) => u.includes('greenhouse.io/v1/boards/discord/jobs') && !/jobs\/\d/.test(u)).length;
  gas.run('runScan()');
  assert.equal(gas.fetchLog.filter((u) => u.includes('remotive.com')).length, before);
  assert.equal(gas.fetchLog.filter((u) => u.includes('greenhouse.io/v1/boards/discord/jobs') && !/jobs\/\d/.test(u)).length, ghBefore + 1);
});

test('rejected candidates are not refetched; editing a profile re-judges them quietly', () => {
  const { gas } = setupWorld();
  gas.run(`saveProfile({ name: 'Data', titleKeywords: 'data engineer', mustHave: 'cobol' })`);
  gas.run('runScan()');
  const details = () => gas.fetchLog.filter((u) => /greenhouse\.io\/v1\/boards\/discord\/jobs\/\d/.test(u)).length;
  const afterFirst = details();
  assert.ok(afterFirst > 0);
  gas.run('runScan()');
  assert.equal(details(), afterFirst, 'rejected job detail not refetched');

  const id = gas.run('readProfiles()[0].id');
  gas.run(`saveProfile({ id: '${id}', mustHave: '' })`);
  const run = gas.run('runScan()');
  assert.ok(details() > afterFirst, 'edited profile re-judges');
  assert.ok(run.newMatches >= 1);
  assert.equal(run.notified, 0, 're-seeding is quiet');
});

test('Telegram Save link updates the job status', () => {
  const { gas } = setupWorld();
  gas.run(`saveProfile({ name: 'Any', titleKeywords: 'engineer' })`);
  gas.run('runScan()');
  const key = gas.run('readJobs()[0].key');
  gas.ctx.HtmlService.createHtmlOutput = (html) => ({ setTitle: () => html });
  const html = gas.run(`doGet({ parameter: { action: 'saved', key: ${JSON.stringify(key)} } })`);
  assert.match(html, /Saved/);
  assert.equal(gas.run('readJobs()[0].status'), 'saved');
  assert.match(gas.run(`doGet({ parameter: { action: 'drop-table', key: 'x' } })`), /not found/);
});

test('seeding a new profile does not alert an existing profile about month-old jobs', () => {
  const { gas, ashby } = setupWorld();
  gas.run(`saveSettings({ maxAgeDays: 7 })`);
  gas.run(`saveTelegramToken('123456789:${'A'.repeat(35)}')`);
  gas.run('connectTelegramChat()');
  gas.run(`saveProfile({ name: 'Old', titleKeywords: 'nothing-matches-this' })`);
  gas.run('runScan()');
  const old = JSON.parse(JSON.stringify(ashby.jobs[4]));
  Object.assign(old, { id: 'month-old', title: 'Platform Engineer', publishedAt: new Date(Date.now() - 20 * 864e5).toISOString() });
  ashby.jobs.push(old);
  const id = gas.run('readProfiles()[0].id');
  gas.run(`saveProfile({ id: '${id}', titleKeywords: 'platform engineer' })`);
  gas.run(`saveProfile({ name: 'New', titleKeywords: 'engineer' })`);
  gas.run(`writeProfile(Object.assign(readProfiles().find(p => p.name === 'Old'), { seeded: true }))`);
  const run = gas.run('runScan()');
  assert.ok(gas.run(`readJobs().some(j => j.key === 'ashby:linear-month-old')`), 'stored for the dashboard');
  assert.equal(run.notified, 0);
});

const RESUME_TXT = `Sai Example, Software Engineer
Skills: TypeScript, React, Node.js, PostgreSQL, AWS, Docker, Git, GraphQL
Experience
Acme, Software Engineer, Jan 2021 - Present
- Built React and TypeScript product features used by 50k customers
- Ran Node.js GraphQL services on AWS with Docker
Education: B.S. Computer Science`;

function b64(text) {
  return Buffer.from(text, 'utf8').toString('base64');
}

test('resume: upload re-scores stored jobs, powers Check resume and alerts', () => {
  const { gas, ashby } = setupWorld();
  gas.run(`saveTelegramToken('123456789:${'A'.repeat(35)}')`);
  gas.run('connectTelegramChat()');
  gas.run(`saveProfile({ name: 'Engineers', titleKeywords: 'engineer' })`);
  gas.run('runScan()');
  assert.equal(gas.run(`readJobs().filter(j => j.resumeScore !== '').length`), 0);

  gas.run(`uploadResume({ name: 'resume.txt', mimeType: 'text/plain', base64: ${JSON.stringify(b64(RESUME_TXT))} })`);
  assert.equal(gas.drive.calls.length, 0, 'text files never touch Drive');
  const info = JSON.parse(gas.run('JSON.stringify(getAppState().resume)'));
  assert.equal(info.fileName, 'resume.txt');
  assert.ok(info.skills.includes('TypeScript') && info.skills.includes('GraphQL'));
  const scored = JSON.parse(gas.run(`JSON.stringify(readJobs().filter(j => j.resumeScore !== ''))`));
  assert.ok(scored.length > 0, 'stored jobs re-scored');

  const key = scored[0].key;
  const res = JSON.parse(gas.run(`JSON.stringify(analyzeJob(${JSON.stringify(key)}))`));
  assert.ok(res.analysis.matched.length + res.analysis.missing.length > 0);
  assert.ok(res.analysis.suggestions.length > 0);
  assert.equal(res.job.key, key);

  const fresh = JSON.parse(JSON.stringify(ashby.jobs[4]));
  Object.assign(fresh, { id: 'resume-new', title: 'Product Engineer, Growth', publishedAt: new Date().toISOString(),
    descriptionPlain: 'Requirements:\nTypeScript and React\nExperience with Kubernetes and Kafka\nNice to have:\nGo' });
  ashby.jobs.push(fresh);
  gas.run('runScan()');
  const alert = gas.telegram.filter((t) => t.method === 'sendMessage' && t.payload.reply_markup).pop();
  assert.match(alert.payload.text, /📄 Resume match \d+% · missing (Kafka, Kubernetes|Kubernetes, Kafka)/);

  gas.run('deleteResume()');
  assert.equal(gas.run(`readJobs().filter(j => j.resumeScore !== '').length`), 0, 'scores cleared with the resume');
  assert.throws(() => gas.run(`analyzeJob(${JSON.stringify(key)})`), /Add your resume/);
});

test('resume: PDF goes through a temporary Google Doc that is always deleted', () => {
  const { gas } = setupWorld();
  gas.drive.exportText = RESUME_TXT;
  gas.run(`uploadResume({ name: 'cv.pdf', mimeType: 'application/pdf', base64: ${JSON.stringify(b64('%PDF-1.4 fake'))} })`);
  const [create, exp, del] = gas.drive.calls;
  assert.equal(create.method, 'create');
  assert.equal(create.meta.mimeType, 'application/vnd.google-apps.document');
  assert.equal(create.mimeType, 'application/pdf');
  assert.match(exp.url, /files\/tmpdoc1\/export\?mimeType=text%2Fplain/);
  assert.equal(exp.auth, 'Bearer oauth-token');
  assert.deepEqual({ ...del }, { method: 'delete', id: 'tmpdoc1' });
  assert.equal(gas.run('getResume().fileName'), 'cv.pdf');

  gas.drive.calls.length = 0;
  gas.drive.failExport = true;
  assert.throws(() => gas.run(`uploadResume({ name: 'cv2.pdf', mimeType: 'application/pdf', base64: ${JSON.stringify(b64('%PDF'))} })`), /could not read the file \(500/);
  assert.equal(gas.drive.calls.pop().method, 'delete', 'temp doc deleted even when export fails');
  assert.equal(gas.run('getResume().fileName'), 'cv.pdf', 'old resume kept');

  gas.drive.failCreate = 'GoogleJsonResponseException: API call to drive.files.create failed with error: Google Drive API has not been used in project 123 before or it is disabled.';
  assert.throws(() => gas.run(`uploadResume({ name: 'cv3.pdf', mimeType: 'application/pdf', base64: ${JSON.stringify(b64('%PDF'))} })`), /Drive API is off for this script/);
  gas.drive.failCreate = 'You do not have permission to call drive.files.create. Required permissions: https://www.googleapis.com/auth/drive.file';
  assert.throws(() => gas.run(`uploadResume({ name: 'cv4.pdf', mimeType: 'application/pdf', base64: ${JSON.stringify(b64('%PDF'))} })`), /run "setup" again and tick the Google Drive box/);
  gas.drive.failCreate = '';
  gas.drive.unauthorized = true;
  gas.drive.calls.length = 0;
  assert.throws(() => gas.run(`uploadResume({ name: 'cv5.pdf', mimeType: 'application/pdf', base64: ${JSON.stringify(b64('%PDF'))} })`), /tick the Google Drive box/);
  assert.equal(gas.drive.calls.length, 0, 'no Drive call without permission');
  assert.ok(gas.drive.requiredAll >= 1, 'setup re-asks for missing permissions');
  assert.throws(() => gas.run(`uploadResume({ name: 'x.png', mimeType: 'image/png', base64: ${JSON.stringify(b64('png'))} })`), /PDF, Word/);
});

test('resume: jobs saved before descriptions ask for a pasted description', () => {
  const { gas } = setupWorld();
  gas.run(`saveProfile({ name: 'Engineers', titleKeywords: 'engineer' })`);
  gas.run('runScan()');
  gas.run(`saveResumeText(${JSON.stringify(RESUME_TXT)})`);
  gas.run(`(function () { const sh = sheet('Descriptions', DESC_HEADERS); sh.deleteRows(2, sh.getLastRow() - 1); })()`);
  const key = gas.run('readJobs()[0].key');
  const res = JSON.parse(gas.run(`JSON.stringify(analyzeJob(${JSON.stringify(key)}))`));
  assert.equal(res.needsDescription, true);
  const pasted = JSON.parse(gas.run(`JSON.stringify(analyzeText('Requirements: TypeScript, React and Kubernetes. ' + 'x'.repeat(100), 'Frontend Engineer'))`));
  assert.ok(pasted.analysis.matched.some((s) => s.name === 'React'));
  assert.throws(() => gas.run(`analyzeText('too short', '')`), /full job description/);
});
