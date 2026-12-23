const test = require('node:test');
const assert = require('node:assert/strict');
const m = require('./load');

const RESUME = `Sai Example
Software Engineer
Skills: Java, Spring Boot, React, TypeScript, AWS (Lambda, S3), PostgreSQL, Docker, Git, REST APIs
Experience
Acme Corp, Software Engineer, Jan 2021 - Present
- Built REST APIs in Java and Spring Boot serving 2M requests a day
- Moved deploys to Docker on AWS
Beta Inc, Junior Developer, Jun 2019 - Dec 2020
- Built React dashboards
Education
B.S. Computer Science, 2019`;

const JOB = `About the role
We are a fast-growing fintech team. Let's go build the future together.
What you'll need:
5+ years of experience building backend services
Strong Java and Spring Boot
Experience with Kubernetes and Kafka
PostgreSQL or another relational database
Nice to have:
Go or Python
Experience with Terraform
Benefits
Health insurance, React to market changes quickly, 401k`;

test('extracts skills and ignores ambiguous everyday words', () => {
  const skills = [...m.extractSkills(RESUME)];
  for (const s of ['Java', 'Spring Boot', 'React', 'TypeScript', 'AWS', 'PostgreSQL', 'Docker', 'Git', 'REST']) {
    assert.ok(skills.includes(s), s);
  }
  assert.ok(!skills.includes('Go'), 'the verb "go" is not Go');
  assert.deepEqual([...m.extractSkills('Spring 2024 semester, the rest of the team, express interest')], []);
  assert.ok(m.extractSkills('Services written in Go and Golang').includes('Go'));
  assert.ok(m.extractSkills('Ran workloads on k8s').includes('Kubernetes'));
  assert.ok(!m.extractSkills('Requires TS/SCI clearance').includes('TypeScript'));
});

test('job skills get importance from their section', () => {
  const by = Object.fromEntries(m.jobSkills(JOB).map((s) => [s.name, s.importance]));
  assert.equal(by.Java, 'required');
  assert.equal(by.Kubernetes, 'required');
  assert.equal(by.Kafka, 'required');
  assert.equal(by.Terraform, 'preferred');
  assert.equal(by.Python, 'preferred');
  assert.equal(by.Go, 'preferred');
  assert.equal(by.React, 'mentioned', 'a benefits-section mention never counts as required');
});

test('resume years merge overlapping ranges', () => {
  const now = '2026-12-01';
  assert.equal(m.resumeYears('Jan 2021 - Present\nJun 2019 - Dec 2020', now), 7.5);
  assert.equal(m.resumeYears('2018 – 2020\n2019 – 2021', now), 4);
  assert.equal(m.resumeYears('no dates here', now), null);
});

test('full analysis: matched, missing, suggestions', () => {
  const r = m.analyzeResume(RESUME, JOB, 'Senior Backend Engineer (Payments)', { now: '2026-12-01' });
  const names = (list) => list.map((s) => s.name);
  assert.deepEqual(JSON.parse(JSON.stringify(names(r.matched).slice(0, 3))), ['Java', 'Spring Boot', 'PostgreSQL']);
  assert.deepEqual(JSON.parse(JSON.stringify(names(r.missing).filter((n) => ['Kubernetes', 'Kafka'].includes(n)).sort())), ['Kafka', 'Kubernetes']);
  assert.ok(r.score > 30 && r.score < 80, String(r.score));
  assert.equal(r.years.job, 5);
  assert.equal(r.degree.resume, 'bachelor');
  assert.equal(r.title.title, 'Backend Engineer');
  assert.equal(r.title.inResume, false);
  const kinds = r.suggestions.map((s) => s.kind);
  assert.ok(kinds.includes('skill'));
  assert.ok(kinds.includes('preferred'));
  assert.ok(kinds.includes('title'));
  assert.ok(kinds.includes('strength'));
  assert.ok(!kinds.includes('years'), '7.5 years covers 5+');
  const k8s = r.suggestions.find((s) => s.skill === 'Kubernetes');
  assert.match(k8s.text, /Deployed and ran \[service\] on Kubernetes/);
});

test('flags years and degree gaps', () => {
  const job = 'Requirements:\n8+ years of experience with Python\nMaster\'s degree in Computer Science required';
  const r = m.analyzeResume('Python developer\nMar 2022 - Present\nB.S. Math', job, 'Data Engineer', { now: '2026-12-01' });
  const kinds = r.suggestions.map((s) => s.kind);
  assert.ok(kinds.includes('years'));
  assert.ok(kinds.includes('degree'));
  assert.equal(r.degree.job, 'master');
});

test('description without skills says the score is not meaningful', () => {
  const r = m.analyzeResume(RESUME, 'We are hiring a great person to join us.', 'Associate');
  assert.equal(r.score, 0);
  assert.equal(r.suggestions[r.suggestions.length - 1].kind, 'info');
});

test('always gives advice: mentioned-only gaps, or a fully covered resume', () => {
  const mentioned = m.analyzeResume('React developer, Jan 2020 - Present', 'We build with React and Kubernetes every day here at our company.', 'React Developer');
  assert.ok(mentioned.suggestions.some((s) => s.kind === 'mentioned' && /Kubernetes/.test(s.text)));
  const covered = m.analyzeResume('React Developer\nReact, Jan 2020 - Present', 'Requirements:\nReact', 'React Developer');
  assert.deepEqual(JSON.parse(JSON.stringify(covered.suggestions.map((s) => s.kind))), ['strength']);
  const none = m.analyzeResume('Kubernetes', 'We build with React every day here at our company.', 'React Developer');
  assert.ok(none.suggestions.length > 0);
});

test('titles keep hyphenated words; other terms skip role words and plain English', () => {
  assert.equal(m.coreTitle('Senior React Full-stack Developer'), 'React Full-stack Developer');
  assert.equal(m.coreTitle('Software Engineer - Payments (Remote)'), 'Software Engineer');
  const job = 'Requirements:\nExperience with DevOps and GitHub workflows\nKnowledge of HIPAA\nBack end Mobile Architect NET Developer\nNo visa';
  const r = m.analyzeResume('React', job, 'Engineer');
  const terms = JSON.parse(JSON.stringify(r.otherTerms));
  for (const t of ['DevOps', 'GitHub', 'HIPAA']) assert.ok(terms.includes(t), t + ' in ' + terms);
  for (const t of ['Back', 'Mobile', 'Architect', 'No', 'NET Developer']) assert.ok(!terms.includes(t), t);
});
