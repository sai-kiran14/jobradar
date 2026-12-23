// Job sources. Each builds request specs and parses responses into a common job shape;
// both halves are pure so they can be tested without Apps Script.

function titleCaseSlug(slug) {
  return String(slug || '').split(/[-_.]/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

function toIso(value) {
  if (value === null || value === undefined || value === '') return '';
  let v = value;
  if (typeof v === 'number') v = v < 1e12 ? v * 1000 : v;
  else if (/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/.test(v)) v += 'Z';
  const d = new Date(v);
  return isNaN(d.getTime()) ? '' : d.toISOString();
}

function usdOnly(min, max, currency) {
  if (currency && String(currency).toUpperCase() !== 'USD') return { salaryMin: null, salaryMax: null };
  const lo = Number(min) || null;
  const hi = Number(max) || lo;
  return { salaryMin: lo || hi, salaryMax: hi };
}

function makeJob(fields) {
  return Object.assign({
    key: fields.source + ':' + fields.sourceId,
    remote: null,
    workplace: '',
    employmentType: '',
    location: '',
    description: '',
    tags: [],
    salaryMin: null,
    salaryMax: null,
    salaryText: '',
    postedAt: '',
    needsDetail: false,
    detailUrl: '',
  }, fields);
}

const SOURCES = {
  remoteok: {
    label: 'Remote OK',
    minIntervalMinutes: 60,
    requests: () => [{ url: 'https://remoteok.com/api' }],
    parse: (data) => (Array.isArray(data) ? data : [])
      .filter((j) => j && j.id && j.position)
      .map((j) => makeJob(Object.assign({
        source: 'remoteok',
        sourceId: String(j.id),
        title: j.position,
        company: j.company || '',
        location: j.location || 'Remote',
        remote: true,
        url: j.url || ('https://remoteok.com/remote-jobs/' + j.slug),
        postedAt: toIso(j.epoch || j.date),
        description: stripHtml(j.description),
        tags: j.tags || [],
      }, usdOnly(j.salary_min, j.salary_max)))),
  },

  remotive: {
    label: 'Remotive',
    // Remotive asks for at most 4 fetches a day.
    minIntervalMinutes: 360,
    requests: () => [{ url: 'https://remotive.com/api/remote-jobs?category=software-dev' }],
    parse: (data) => ((data && data.jobs) || []).map((j) => makeJob({
      source: 'remotive',
      sourceId: String(j.id),
      title: j.title,
      company: j.company_name || '',
      location: j.candidate_required_location || 'Remote',
      remote: true,
      employmentType: j.job_type || '',
      url: j.url,
      postedAt: toIso(j.publication_date),
      description: stripHtml(j.description),
      tags: j.tags || [],
      salaryText: j.salary || '',
    })),
  },

  arbeitnow: {
    label: 'Arbeitnow',
    minIntervalMinutes: 60,
    requests: () => [{ url: 'https://www.arbeitnow.com/api/job-board-api' }],
    parse: (data) => ((data && data.data) || []).map((j) => makeJob({
      source: 'arbeitnow',
      sourceId: j.slug,
      title: j.title,
      company: j.company_name || '',
      location: j.location || '',
      remote: j.remote === true ? true : null,
      employmentType: (j.job_types || []).join(', '),
      url: j.url,
      postedAt: toIso(j.created_at),
      description: stripHtml(j.description),
      tags: j.tags || [],
    })),
  },

  adzuna: {
    label: 'Adzuna',
    minIntervalMinutes: 60,
    requests: (ctx) => {
      if (!ctx.adzunaAppId || !ctx.adzunaAppKey) return [];
      return ctx.profiles.map((p) => {
        const titles = splitList(p.titleKeywords);
        const loc = splitList(p.locations).find((l) => !/^(remote|us|usa|united states)$/i.test(l));
        return {
          url: 'https://api.adzuna.com/v1/api/jobs/' + (ctx.adzunaCountry || 'us') + '/search/1?' + encodeParams({
            app_id: ctx.adzunaAppId,
            app_key: ctx.adzunaAppKey,
            what_or: titles.join(' ') || undefined,
            what_exclude: splitList(p.excludeTitle).join(' ') || undefined,
            where: loc,
            max_days_old: 3,
            sort_by: 'date',
            results_per_page: 50,
            'content-type': 'application/json',
          }),
        };
      });
    },
    parse: (data) => ((data && data.results) || []).map((j) => makeJob(Object.assign({
      source: 'adzuna',
      sourceId: String(j.id),
      title: stripHtml(j.title),
      company: (j.company && j.company.display_name) || '',
      location: (j.location && j.location.display_name) || '',
      remote: /\bremote\b/i.test((j.title || '') + ' ' + (j.description || '')) ? true : null,
      employmentType: [j.contract_time, j.contract_type].filter(Boolean).join(', '),
      url: j.redirect_url,
      postedAt: toIso(j.created),
      description: stripHtml(j.description),
    }, usdOnly(j.salary_min, j.salary_max)))),
  },

  greenhouse: {
    label: 'Greenhouse',
    minIntervalMinutes: 0,
    requests: (ctx) => ctx.boards.filter((b) => b.ats === 'greenhouse').map((b) => ({
      url: 'https://boards-api.greenhouse.io/v1/boards/' + b.slug + '/jobs',
      board: b,
    })),
    parse: (data, req) => ((data && data.jobs) || []).map((j) => {
      const location = (j.location && j.location.name) || '';
      return makeJob({
        source: 'greenhouse',
        sourceId: req.board.slug + '-' + j.id,
        title: j.title,
        company: j.company_name || titleCaseSlug(req.board.slug),
        location,
        remote: /remote/i.test(location) ? true : null,
        url: j.absolute_url,
        postedAt: toIso(j.first_published || j.updated_at),
        needsDetail: true,
        detailUrl: 'https://boards-api.greenhouse.io/v1/boards/' + req.board.slug + '/jobs/' + j.id + '?pay_transparency=true',
      });
    }),
    parseDetail: (data) => {
      const pay = (data && data.pay_input_ranges && data.pay_input_ranges[0]) || null;
      return Object.assign(
        { description: stripHtml(data && data.content) },
        pay ? usdOnly(pay.min_cents / 100, pay.max_cents / 100, pay.currency_type) : {},
      );
    },
  },

  lever: {
    label: 'Lever',
    minIntervalMinutes: 0,
    requests: (ctx) => ctx.boards.filter((b) => b.ats === 'lever').map((b) => ({
      url: 'https://api.lever.co/v0/postings/' + b.slug + '?mode=json',
      board: b,
    })),
    parse: (data, req) => (Array.isArray(data) ? data : []).map((j) => {
      const cats = j.categories || {};
      const lists = (j.lists || []).map((l) => l.text + '\n' + stripHtml(l.content)).join('\n');
      const salary = j.salaryRange && /year|annual/i.test(j.salaryRange.interval || 'year')
        ? usdOnly(j.salaryRange.min, j.salaryRange.max, j.salaryRange.currency)
        : {};
      return makeJob(Object.assign({
        source: 'lever',
        sourceId: req.board.slug + '-' + j.id,
        title: j.text,
        company: titleCaseSlug(req.board.slug),
        location: (cats.allLocations && cats.allLocations.length ? cats.allLocations.join('; ') : cats.location) || '',
        remote: j.workplaceType === 'remote' ? true : (j.workplaceType === 'onsite' ? false : null),
        workplace: j.workplaceType === 'unspecified' ? '' : (j.workplaceType || ''),
        employmentType: cats.commitment || '',
        url: j.hostedUrl,
        postedAt: toIso(j.createdAt),
        description: [j.descriptionPlain, lists, j.additionalPlain].filter(Boolean).join('\n'),
      }, salary));
    }),
  },

  ashby: {
    label: 'Ashby',
    minIntervalMinutes: 0,
    requests: (ctx) => ctx.boards.filter((b) => b.ats === 'ashby').map((b) => ({
      url: 'https://api.ashbyhq.com/posting-api/job-board/' + b.slug + '?includeCompensation=true',
      board: b,
    })),
    parse: (data, req) => ((data && data.jobs) || []).filter((j) => j.isListed !== false).map((j) => {
      const tiers = (j.compensation && j.compensation.compensationTiers) || [];
      const comp = tiers.length
        ? (tiers[0].components || []).find((c) => c.compensationType === 'Salary' && /year/i.test(c.interval || ''))
        : null;
      const extra = (j.secondaryLocations || []).map((l) => l.location).filter(Boolean);
      return makeJob(Object.assign({
        source: 'ashby',
        sourceId: req.board.slug + '-' + j.id,
        title: j.title,
        company: titleCaseSlug(req.board.slug),
        location: [j.location].concat(extra).filter(Boolean).join('; '),
        remote: j.isRemote === true ? true : (j.workplaceType === 'OnSite' ? false : null),
        workplace: j.workplaceType || '',
        employmentType: j.employmentType === 'FullTime' ? 'full-time' : (j.employmentType || ''),
        url: j.jobUrl,
        postedAt: toIso(j.publishedAt),
        description: j.descriptionPlain || stripHtml(j.descriptionHtml),
        salaryText: (j.compensation && j.compensation.scrapeableCompensationSalarySummary) || '',
      }, comp ? usdOnly(comp.minValue, comp.maxValue, comp.currencyCode) : {}));
    }),
  },
};

const DEFAULT_BOARDS = [
  'greenhouse:anthropic', 'greenhouse:databricks', 'greenhouse:figma', 'greenhouse:airbnb',
  'greenhouse:robinhood', 'greenhouse:datadog', 'greenhouse:cloudflare', 'greenhouse:stripe',
  'ashby:openai', 'ashby:ramp', 'ashby:linear', 'ashby:notion', 'ashby:perplexity',
  'lever:palantir',
];
