// Pure scan decisions: which fetched jobs are new, how they become rows, which ones alert.

function freshJobs(jobs, opts) {
  const seenKeys = new Set(opts.knownKeys);
  const seenDedupe = new Set(opts.knownDedupe);
  const cutoff = opts.now - opts.maxAgeDays * 86400000;
  const out = [];
  for (const job of jobs) {
    if (!job.title || seenKeys.has(job.key)) continue;
    if (job.postedAt && new Date(job.postedAt).getTime() < cutoff) continue;
    const dk = dedupeKey(job);
    if (seenDedupe.has(dk)) continue;
    seenKeys.add(job.key);
    seenDedupe.add(dk);
    out.push(job);
  }
  return out;
}

function candidatesFor(jobs, profiles) {
  return jobs.filter((job) => profiles.some((p) => prefilter(job, p)));
}

function evaluateJobs(jobs, profiles) {
  const matched = [];
  const rejected = [];
  for (const job of jobs) {
    const matches = profiles
      .map((profile) => ({ profile, result: matchJob(job, profile) }))
      .filter((m) => m.result.matched);
    if (matches.length) matched.push({ job, matches });
    else rejected.push(job);
  }
  return { matched, rejected };
}

function buildRow(job, matches, nowIso) {
  const best = matches.reduce((a, b) => (b.result.score > a.result.score ? b : a));
  const skills = [];
  matches.forEach((m) => m.result.matchedSkills.forEach((s) => { if (!skills.includes(s)) skills.push(s); }));
  return {
    key: job.key,
    dedupeKey: dedupeKey(job),
    source: job.source,
    title: job.title,
    company: job.company,
    location: job.location,
    workplace: best.result.workplace,
    employment: best.result.employment,
    url: job.url,
    postedAt: job.postedAt,
    discoveredAt: nowIso,
    salaryMin: best.result.salaryMin || '',
    salaryMax: best.result.salaryMax || '',
    salaryText: job.salaryText || '',
    sponsorship: best.result.sponsorship,
    years: best.result.years === null ? '' : best.result.years,
    profiles: matches.map((m) => m.profile.id).join(','),
    skills: skills.join(', '),
    score: best.result.score,
    status: 'new',
    notified: '',
    snippet: String(job.description || '').replace(/\s+/g, ' ').slice(0, 280),
  };
}

// A profile's first scan fills the dashboard quietly instead of flooding Telegram with old jobs.
function chooseAlerts(rows, seededProfileIds, maxAlerts, postedAfterMs) {
  const seeded = new Set(seededProfileIds);
  const eligible = rows
    .filter((r) => String(r.profiles).split(',').some((id) => seeded.has(id)))
    .filter((r) => !r.postedAt || new Date(r.postedAt).getTime() >= (postedAfterMs || 0))
    .sort((a, b) => b.score - a.score || String(b.postedAt).localeCompare(String(a.postedAt)));
  return { send: eligible.slice(0, maxAlerts), overflow: eligible.slice(maxAlerts) };
}
