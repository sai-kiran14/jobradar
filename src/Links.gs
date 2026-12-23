// Pure helpers for search shortcuts and company board parsing.

const LINKEDIN_WORKPLACE = { onsite: '1', remote: '2', hybrid: '3' };
const LINKEDIN_JOB_TYPE = { 'full-time': 'F', contract: 'C', 'part-time': 'P', internship: 'I' };
const LINKEDIN_POSTED = { '1h': 'r3600', '24h': 'r86400', week: 'r604800' };

function encodeParams(params) {
  return Object.keys(params)
    .filter((k) => params[k] !== '' && params[k] !== undefined && params[k] !== null)
    .map((k) => encodeURIComponent(k) + '=' + encodeURIComponent(params[k]))
    .join('&');
}

function searchQuery(profile) {
  const titles = splitList(profile.titleKeywords);
  if (!titles.length) return splitList(profile.skills).slice(0, 3).join(' ');
  return titles.length === 1 ? titles[0] : titles.map((t) => '"' + t + '"').join(' OR ');
}

function primaryLocation(profile) {
  const locs = splitList(profile.locations).filter((l) => l.toLowerCase() !== 'remote');
  return locs[0] || 'United States';
}

function linkedinUrl(profile, posted) {
  const workplaces = splitList(profile.workplaces).map((w) => LINKEDIN_WORKPLACE[w.toLowerCase()]).filter(Boolean);
  const types = splitList(profile.employmentTypes).map((t) => LINKEDIN_JOB_TYPE[t.toLowerCase()]).filter(Boolean);
  return 'https://www.linkedin.com/jobs/search/?' + encodeParams({
    keywords: searchQuery(profile),
    location: primaryLocation(profile),
    f_TPR: LINKEDIN_POSTED[posted || '24h'],
    f_WT: workplaces.join(','),
    f_JT: types.join(','),
    sortBy: 'DD',
  });
}

function indeedUrl(profile) {
  const remoteOnly = splitList(profile.workplaces).map((w) => w.toLowerCase()).join(',') === 'remote';
  return 'https://www.indeed.com/jobs?' + encodeParams({
    q: searchQuery(profile),
    l: remoteOnly ? 'Remote' : primaryLocation(profile),
    fromage: 1,
    sort: 'date',
  });
}

// Accepts "greenhouse:stripe", or a careers URL on Greenhouse, Lever or Ashby.
function parseCompanyBoard(input) {
  const s = String(input || '').trim();
  if (!s) return null;
  const explicit = /^(greenhouse|lever|ashby)\s*:\s*([\w.-]+)$/i.exec(s);
  if (explicit) return { ats: explicit[1].toLowerCase(), slug: explicit[2].toLowerCase() };
  const patterns = [
    ['greenhouse', /(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io\/(?:embed\/job_board\?for=)?([\w.-]+)/i],
    ['greenhouse', /boards-api\.greenhouse\.io\/v1\/boards\/([\w.-]+)/i],
    ['lever', /jobs\.lever\.co\/([\w.-]+)/i],
    ['lever', /api\.lever\.co\/v0\/postings\/([\w.-]+)/i],
    ['ashby', /jobs\.ashbyhq\.com\/([\w.-]+)/i],
    ['ashby', /api\.ashbyhq\.com\/posting-api\/job-board\/([\w.-]+)/i],
  ];
  for (const [ats, re] of patterns) {
    const m = re.exec(s);
    if (m) return { ats, slug: m[1].toLowerCase() };
  }
  return null;
}

function formatBoard(board) {
  return board.ats + ':' + board.slug;
}
