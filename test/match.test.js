const test = require('node:test');
const assert = require('node:assert/strict');
const m = require('./load');

const profile = {
  id: 'p1',
  name: 'Full Stack',
  titleKeywords: 'full stack, fullstack, software engineer',
  skills: 'React, Java, AWS, TypeScript',
  excludeTitle: 'manager, intern',
  locations: 'Remote, United States',
  workplaces: 'remote, hybrid',
  employmentTypes: 'full-time',
  minSalary: 120000,
  maxYears: 6,
  sponsorship: 'hide_no',
};

const baseJob = {
  title: 'Senior Full Stack Engineer',
  company: 'Example',
  location: 'Remote - US',
  remote: true,
  employmentType: 'Full-time',
  description: 'We use React and AWS. 5+ years of professional experience. $130,000 - $165,000.',
};

test('matches a good job and scores skills', () => {
  const r = m.matchJob(baseJob, profile);
  assert.equal(r.matched, true);
  assert.deepEqual([...r.matchedSkills], ['React', 'AWS']);
  assert.equal(r.score, 70);
  assert.equal(r.salaryMin, 130000);
  assert.equal(r.years, 5);
});

test('rejections', async (t) => {
  const cases = [
    ['excluded title', { title: 'Engineering Manager, Full Stack' }, 'title/location'],
    ['wrong title', { title: 'Account Executive' }, 'title/location'],
    ['onsite only', { location: 'London, UK', remote: false }, 'title/location'],
    ['salary too low', { description: 'React. $80k-$100k' }, 'salary'],
    ['too senior', { description: 'React. 10+ years of experience required' }, 'experience'],
    ['no sponsorship', { description: 'We are unable to sponsor visas at this time.' }, 'no sponsorship'],
    ['contract', { employmentType: 'Contract' }, 'employment type'],
  ];
  for (const [name, patch, reason] of cases) {
    await t.test(name, () => {
      const r = m.matchJob(Object.assign({}, baseJob, patch), profile);
      assert.equal(r.matched, false);
      assert.equal(r.reasons[0], reason);
    });
  }
});

test('sponsorship detection', async (t) => {
  const cases = [
    ['Visa sponsorship is available for this role.', 'yes'],
    ['We sponsor H-1B transfers.', 'yes'],
    ['We do not sponsor H-1B visas.', 'no'],
    ['Candidates must be authorized to work in the US without the need for current or future sponsorship.', 'no'],
    ['This role requires an active security clearance.', 'no'],
    ['Must be a US citizen.', 'no'],
    ['Great benefits and a friendly team.', 'unknown'],
  ];
  for (const [text, want] of cases) {
    await t.test(text, () => assert.equal(m.detectSponsorship(text), want));
  }
});

test('salary and experience parsing', async (t) => {
  const salaries = [
    ['$130K–$165K', { min: 130000, max: 165000 }],
    ['$140,000 to $180,000 per year', { min: 140000, max: 180000 }],
    ['$120-150k', { min: 120000, max: 150000 }],
    ['pays $45 - $60 an hour', null],
    ['no salary listed', null],
  ];
  for (const [text, want] of salaries) {
    await t.test(text, () => assert.deepEqual(m.parseSalary(text) && { ...m.parseSalary(text) }, want));
  }
  assert.equal(m.parseExperienceYears('3-5 years of experience with React; 2+ years experience in AWS'), 2);
  assert.equal(m.parseExperienceYears('founded 10 years ago'), null);
});

test('US location aliases', async (t) => {
  const cases = [
    ['San Francisco Bay Area', true],
    ['Austin, TX', true],
    ['US Only', true],
    ['North America', true],
    ['Worldwide', true],
    ['London, United Kingdom', false],
    ['Europe', false],
    ['Latin America', false],
  ];
  for (const [location, want] of cases) {
    await t.test(location, () => assert.equal(m.locationMatches({ location, remote: null }, ['United States']), want));
  }
});

test('Remote plus a region means remote within that region', async (t) => {
  const terms = ['Remote', 'United States'];
  const cases = [
    [{ location: 'Latin America', remote: true }, false],
    [{ location: 'Remote', remote: true }, true],
    [{ location: '', remote: true }, true],
    [{ location: 'Remote - US', remote: true }, true],
    [{ location: 'Austin, TX', remote: null }, true],
    [{ location: 'Berlin, Germany', remote: false }, false],
  ];
  for (const [job, want] of cases) {
    await t.test(job.location || '(blank)', () => assert.equal(m.locationMatches(job, terms), want));
  }
  assert.equal(m.locationMatches({ location: 'Latin America', remote: true }, ['Remote']), true);
});

test('word-boundary keywords do not match inside other words', () => {
  const p = m.normalizeProfile({ titleKeywords: 'java' });
  assert.equal(m.prefilter({ title: 'JavaScript Engineer', location: '' }, p), false);
  assert.equal(m.prefilter({ title: 'Java Engineer', location: '' }, p), true);
  const cpp = m.normalizeProfile({ titleKeywords: 'C++' });
  assert.equal(m.prefilter({ title: 'C++ Developer', location: '' }, cpp), true);
  const c = m.normalizeProfile({ titleKeywords: 'C' });
  assert.equal(m.prefilter({ title: 'C++ Developer', location: '' }, c), false);
  const staff = m.normalizeProfile({ titleKeywords: 'engineer', excludeTitle: 'staff' });
  assert.equal(m.prefilter({ title: 'Staff+ Software Engineer', location: '' }, staff), false);
});

test('dedupe key ignores punctuation and parentheticals', () => {
  assert.equal(
    m.dedupeKey({ company: 'Linear', title: 'Senior / Staff Fullstack Engineer (Remote)' }),
    m.dedupeKey({ company: 'linear', title: 'Senior Staff Fullstack Engineer' }),
  );
});
