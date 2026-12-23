// Pure matching logic: no Apps Script services, so it runs under Node tests too.

const US_STATES = {
  AL: 'alabama', AK: 'alaska', AZ: 'arizona', AR: 'arkansas', CA: 'california', CO: 'colorado',
  CT: 'connecticut', DE: 'delaware', FL: 'florida', GA: 'georgia', HI: 'hawaii', ID: 'idaho',
  IL: 'illinois', IN: 'indiana', IA: 'iowa', KS: 'kansas', KY: 'kentucky', LA: 'louisiana',
  ME: 'maine', MD: 'maryland', MA: 'massachusetts', MI: 'michigan', MN: 'minnesota',
  MS: 'mississippi', MO: 'missouri', MT: 'montana', NE: 'nebraska', NV: 'nevada',
  NH: 'new hampshire', NJ: 'new jersey', NM: 'new mexico', NY: 'new york', NC: 'north carolina',
  ND: 'north dakota', OH: 'ohio', OK: 'oklahoma', OR: 'oregon', PA: 'pennsylvania',
  RI: 'rhode island', SC: 'south carolina', SD: 'south dakota', TN: 'tennessee', TX: 'texas',
  UT: 'utah', VT: 'vermont', VA: 'virginia', WA: 'washington', WV: 'west virginia',
  WI: 'wisconsin', WY: 'wyoming', DC: 'district of columbia',
};

const US_PLACES = [
  'united states', 'usa', 'u.s.', 'u.s.a', 'us only', 'us-only', 'north america',
  'bay area', 'silicon valley', 'nyc', 'new york', 'san francisco', 'seattle', 'austin', 'boston',
  'chicago', 'los angeles', 'denver', 'atlanta', 'dallas', 'houston', 'miami', 'san diego',
  'san jose', 'palo alto', 'mountain view', 'menlo park', 'sunnyvale', 'portland', 'phoenix',
  'philadelphia', 'pittsburgh', 'minneapolis', 'detroit', 'salt lake', 'raleigh', 'nashville',
  'washington, d.c', 'washington dc',
].concat(Object.values(US_STATES));

const US_ALIASES = ['united states', 'usa', 'us', 'u.s.', 'u.s.a.'];
const GLOBAL_REMOTE = ['worldwide', 'anywhere', 'global'];

const SPONSOR_NO = [
  /\b(unable|not able|cannot|can ?not|can't|will not|won't|do not|does not|don't|doesn't|are not able to|is not able to)\b[^.]{0,40}\bsponsor/,
  /\bno (visa )?sponsorship\b/,
  /\bsponsorship (is )?(not|un)available\b/,
  /\bnot (be )?(provide|offer|eligible for)[^.]{0,30}sponsorship\b/,
  /\bwithout (the )?(need for )?(current or future |future |any )?(employer |visa |employment )?sponsorship\b/,
  /\bmust be (a )?(u\.?s\.? )?citizen\b/,
  /\bu\.?s\.? citizenship (is )?required\b/,
  /\b(active |current )?(security|secret|ts\/sci) clearance\b/,
];

const SPONSOR_YES = [
  /\b(visa )?sponsorship (is )?(available|offered|provided)\b/,
  /\b(we|will|can|able to|happy to|open to) (provide |offer )?(visa )?sponsor/,
  /\bh-?1b\b/,
  /\bvisa support\b/,
];

const EMPLOYMENT_ALIASES = {
  'full-time': ['full-time', 'full time', 'fulltime', 'full_time', 'permanent', 'regular'],
  contract: ['contract', 'contractor', 'freelance', 'temporary', 'temp', 'c2c', 'consultant'],
  'part-time': ['part-time', 'part time', 'parttime', 'part_time'],
  internship: ['intern', 'internship'],
};

function splitList(value) {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  return String(value || '')
    .split(/[,\n;]/)
    .map((v) => v.trim())
    .filter(Boolean);
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsTerm(haystack, term) {
  const t = term.toLowerCase().trim();
  if (!t) return false;
  const startsWord = /^\w/.test(t) ? '(?:^|[^a-z0-9+#])' : '';
  const endsWord = /\w$/.test(t) ? '(?![a-z0-9#]|\\+\\+)' : '';
  return new RegExp(startsWord + escapeRegex(t) + endsWord, 'i').test(haystack);
}

function stripHtml(html) {
  return String(html || '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'").replace(/&amp;/g, '&')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/[ \t\r\f\v]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

function normalizeKeyPart(s) {
  return String(s || '').toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

function dedupeKey(job) {
  return normalizeKeyPart(job.company) + '|' + normalizeKeyPart(job.title);
}

function isUsLocation(text) {
  const t = text.toLowerCase();
  if (US_PLACES.some((p) => containsTerm(t, p))) return true;
  if (/\bus\b/i.test(text)) return true;
  const state = /,\s*([A-Z]{2})\b/.exec(text);
  return Boolean(state && US_STATES[state[1]]);
}

function isRemoteJob(job) {
  return job.remote === true || /remote|anywhere|worldwide/i.test(String(job.location || ''));
}

function regionMatches(loc, term) {
  const t = term.toLowerCase();
  if (US_ALIASES.includes(t)) return isUsLocation(loc) || GLOBAL_REMOTE.some((g) => containsTerm(loc, g));
  return containsTerm(loc, t);
}

// "Remote, United States" means remote jobs open to the US, plus US jobs; not remote-only-in-LATAM.
function locationMatches(job, terms) {
  if (!terms.length) return true;
  const loc = String(job.location || '');
  const wantsRemote = terms.some((t) => t.toLowerCase() === 'remote');
  const regions = terms.filter((t) => t.toLowerCase() !== 'remote');
  if (!regions.length) return isRemoteJob(job);
  if (regions.some((r) => regionMatches(loc, r))) return true;
  const noRegionGiven = !loc.replace(/remote|anywhere|worldwide|global|[\s\-–,/()|;]/gi, '');
  return wantsRemote && isRemoteJob(job) && noRegionGiven;
}

function workplaceOf(job) {
  const loc = (job.location || '') + ' ' + (job.workplace || '');
  if (/hybrid/i.test(loc)) return 'hybrid';
  if (job.remote === true || /remote|anywhere|worldwide/i.test(loc)) return 'remote';
  if (job.remote === false || /on-?site|in.office/i.test(loc)) return 'onsite';
  return 'unknown';
}

function employmentOf(job) {
  const raw = String(job.employmentType || '').toLowerCase();
  const title = String(job.title || '').toLowerCase();
  for (const key of Object.keys(EMPLOYMENT_ALIASES)) {
    if (EMPLOYMENT_ALIASES[key].some((a) => raw.includes(a))) return key;
  }
  if (/\bintern(ship)?\b/.test(title)) return 'internship';
  if (/\bcontract(or)?\b/.test(title)) return 'contract';
  return 'unknown';
}

function detectSponsorship(text) {
  const t = String(text || '').toLowerCase();
  if (SPONSOR_NO.some((re) => re.test(t))) return 'no';
  if (SPONSOR_YES.some((re) => re.test(t))) return 'yes';
  return 'unknown';
}

function parseMoney(num, suffix) {
  const n = Number(String(num).replace(/,/g, ''));
  if (!isFinite(n)) return null;
  return /k/i.test(suffix || '') ? n * 1000 : n;
}

function parseSalary(text) {
  const t = String(text || '');
  const range = /\$\s?(\d{2,3}(?:,\d{3})*(?:\.\d+)?)\s?(k)?\s*(?:-|–|—|to)\s*\$?\s?(\d{2,3}(?:,\d{3})*(?:\.\d+)?)\s?(k)?/i.exec(t);
  if (range) {
    const max = parseMoney(range[3], range[4]);
    const min = parseMoney(range[1], range[2] || range[4]);
    if (min >= 20000 && max >= min && max < 2000000) return { min, max };
  }
  const single = /\$\s?(\d{2,3}(?:,\d{3})+|\d{2,3}\s?k)\b/i.exec(t);
  if (single) {
    const v = parseMoney(single[1].replace(/\s?k/i, ''), /k/i.test(single[1]) ? 'k' : '');
    if (v >= 20000 && v < 2000000) return { min: v, max: v };
  }
  return null;
}

function parseExperienceYears(text) {
  const t = String(text || '').toLowerCase();
  const re = /(\d{1,2})\s*\+?\s*(?:-|–|to)?\s*(?:\d{1,2}\s*)?\+?\s*years?(?:\s+of)?(?:\s+\w+){0,4}\s+(?:experience|exp\b)/g;
  let m;
  let min = null;
  while ((m = re.exec(t))) {
    const n = Number(m[1]);
    if (n > 0 && n <= 25 && (min === null || n < min)) min = n;
  }
  return min;
}

function normalizeProfile(p) {
  return {
    normalized: true,
    id: p.id,
    name: p.name || 'Untitled profile',
    enabled: p.enabled !== false,
    titleKeywords: splitList(p.titleKeywords),
    skills: splitList(p.skills),
    mustHave: splitList(p.mustHave),
    excludeTitle: splitList(p.excludeTitle),
    excludeText: splitList(p.excludeText),
    locations: splitList(p.locations),
    workplaces: splitList(p.workplaces).map((w) => w.toLowerCase()),
    employmentTypes: splitList(p.employmentTypes).map((w) => w.toLowerCase()),
    minSalary: Number(p.minSalary) || 0,
    maxYears: Number(p.maxYears) || 0,
    sponsorship: p.sponsorship || 'any',
  };
}

// Cheap first pass on fields every list endpoint returns, before fetching full descriptions.
function prefilter(job, profile) {
  const title = job.title || '';
  if (profile.titleKeywords.length && !profile.titleKeywords.some((k) => containsTerm(title, k))) {
    return false;
  }
  if (profile.excludeTitle.some((k) => containsTerm(title, k))) return false;
  if (!locationMatches(job, profile.locations)) return false;
  const wp = workplaceOf(job);
  if (profile.workplaces.length && wp !== 'unknown' && !profile.workplaces.includes(wp)) return false;
  return true;
}

function matchJob(job, profileInput) {
  const profile = profileInput.normalized ? profileInput : normalizeProfile(profileInput);
  const reasons = [];
  if (!prefilter(job, profile)) return { matched: false, reasons: ['title/location'] };

  const text = (job.title || '') + '\n' + (job.description || '') + '\n' + (job.tags || []).join(' ');
  if (profile.excludeText.some((k) => containsTerm(text, k))) return { matched: false, reasons: ['excluded keyword'] };
  if (!profile.mustHave.every((k) => containsTerm(text, k))) return { matched: false, reasons: ['missing must-have'] };

  const employment = employmentOf(job);
  if (profile.employmentTypes.length && employment !== 'unknown' && !profile.employmentTypes.includes(employment)) {
    return { matched: false, reasons: ['employment type'] };
  }

  const salary = job.salaryMax ? { min: job.salaryMin || job.salaryMax, max: job.salaryMax } : parseSalary(job.description);
  if (profile.minSalary && salary && salary.max < profile.minSalary) return { matched: false, reasons: ['salary'] };

  const years = parseExperienceYears(job.description);
  if (profile.maxYears && years !== null && years > profile.maxYears) return { matched: false, reasons: ['experience'] };

  const sponsorship = detectSponsorship(job.description);
  if (profile.sponsorship === 'hide_no' && sponsorship === 'no') return { matched: false, reasons: ['no sponsorship'] };
  if (profile.sponsorship === 'only_yes' && sponsorship !== 'yes') return { matched: false, reasons: ['sponsorship not stated'] };

  const matchedSkills = profile.skills.filter((s) => containsTerm(text, s));
  const skillRatio = profile.skills.length ? matchedSkills.length / profile.skills.length : 1;
  const score = Math.round(100 * (0.4 + 0.6 * skillRatio));

  return {
    matched: true,
    reasons,
    score,
    matchedSkills,
    sponsorship,
    salaryMin: salary ? salary.min : null,
    salaryMax: salary ? salary.max : null,
    years,
    workplace: workplaceOf(job),
    employment,
  };
}
