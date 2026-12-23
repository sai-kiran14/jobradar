const test = require('node:test');
const assert = require('node:assert/strict');
const m = require('./load');

function check(jobs) {
  assert.ok(jobs.length > 0);
  for (const j of jobs) {
    assert.ok(j.key && j.title && j.url, JSON.stringify(j).slice(0, 200));
    assert.match(j.postedAt, /^\d{4}-\d\d-\d\dT/);
    assert.ok(j.url.startsWith('https://'));
  }
}

test('Remote OK skips the legal notice row', () => {
  const jobs = m.SOURCES.remoteok.parse(m.fixture('remoteok'));
  check(jobs);
  assert.equal(jobs.length, m.fixture('remoteok').length - 1);
  assert.ok(jobs.every((j) => j.remote === true && !/</.test(j.description)));
});

test('Remotive, Arbeitnow parse', () => {
  check(m.SOURCES.remotive.parse(m.fixture('remotive')));
  check(m.SOURCES.arbeitnow.parse(m.fixture('arbeitnow')));
});

test('Greenhouse list needs detail, detail gives description', () => {
  const req = { board: { ats: 'greenhouse', slug: 'discord' } };
  const jobs = m.SOURCES.greenhouse.parse(m.fixture('greenhouse_list'), req);
  check(jobs);
  assert.ok(jobs.every((j) => j.needsDetail && j.detailUrl.includes('/boards/discord/jobs/')));
  const detail = m.SOURCES.greenhouse.parseDetail(m.fixture('greenhouse_detail'));
  assert.ok(detail.description.length > 200);
  assert.ok(!/<\w+/.test(detail.description));
});

test('Lever and Ashby parse with workplace and salary', () => {
  const lever = m.SOURCES.lever.parse(m.fixture('lever'), { board: { slug: 'palantir' } });
  check(lever);
  assert.equal(lever[0].company, 'Palantir');
  const ashby = m.SOURCES.ashby.parse(m.fixture('ashby'), { board: { slug: 'linear' } });
  check(ashby);
  assert.ok(ashby.some((j) => j.salaryMin >= 100000 && j.salaryMax > j.salaryMin));
  assert.ok(ashby.every((j) => j.remote === true));
});

test('Adzuna builds no request without keys, one per profile with keys', () => {
  const profiles = [{ titleKeywords: 'react developer', locations: 'Remote, Austin' }];
  assert.equal(m.SOURCES.adzuna.requests({ profiles }).length, 0);
  const reqs = m.SOURCES.adzuna.requests({ profiles, adzunaAppId: 'a', adzunaAppKey: 'b' });
  assert.equal(reqs.length, 1);
  assert.match(reqs[0].url, /where=Austin/);
});

test('company board parsing', async (t) => {
  const cases = [
    ['greenhouse:Stripe', 'greenhouse:stripe'],
    ['https://boards.greenhouse.io/figma', 'greenhouse:figma'],
    ['https://job-boards.greenhouse.io/anthropic/jobs/123', 'greenhouse:anthropic'],
    ['https://jobs.lever.co/palantir/abc', 'lever:palantir'],
    ['https://jobs.ashbyhq.com/openai', 'ashby:openai'],
    ['https://careers.example.com', null],
  ];
  for (const [input, want] of cases) {
    await t.test(input, () => {
      const b = m.parseCompanyBoard(input);
      assert.equal(b ? b.ats + ':' + b.slug : null, want);
    });
  }
});

test('LinkedIn shortcut uses filters', () => {
  const url = m.linkedinUrl({ titleKeywords: 'AI Engineer', locations: 'Remote, United States', workplaces: 'remote,hybrid', employmentTypes: 'full-time' }, '24h');
  const q = new URL(url).searchParams;
  assert.equal(q.get('keywords'), 'AI Engineer');
  assert.equal(q.get('location'), 'United States');
  assert.equal(q.get('f_WT'), '2,3');
  assert.equal(q.get('f_JT'), 'F');
  assert.equal(q.get('f_TPR'), 'r86400');
});
