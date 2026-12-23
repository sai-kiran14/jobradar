// Pure resume-vs-job analysis: no Apps Script services, so it runs under Node tests too.

// "Canonical|alias|alias". Entries starting with "re:" are case-sensitive regexes for ambiguous words.
const SKILL_GROUPS = {
  language: [
    'Python', 'Java', 'JavaScript|js|ecmascript', 'TypeScript', 'Go|golang|re:\\bGo\\b(?!-|\\s+(?:to|ahead|beyond|live|through|over|back|above|for)\\b)',
    'Rust', 'C++|cpp', 'C#|csharp|.net|dotnet|asp.net', 'Ruby', 'PHP', 'Kotlin', 'Swift', 'Scala', 'R|re:\\bR\\b(?![&\'’])',
    'SQL', 'Bash|shell scripting', 'Elixir', 'Dart', 'Objective-C', 'Perl', 'Haskell', 'Clojure', 'Solidity', 'MATLAB',
  ],
  frontend: [
    'React|react.js|reactjs', 'Angular|angularjs', 'Vue|vue.js|vuejs', 'Svelte', 'Next.js|nextjs', 'Redux', 'HTML|html5',
    'CSS|css3', 'Tailwind|tailwindcss', 'Sass|scss', 'Webpack', 'Vite', 'React Native', 'Flutter', 'jQuery', 'Storybook',
  ],
  backend: [
    'Node.js|nodejs|node js', 'Express|express.js|expressjs|re:\\bExpress(?:\\.js)?\\b', 'Spring Boot|springboot|spring framework|spring mvc', 'Django', 'Flask', 'FastAPI',
    'Rails|ruby on rails', 'Laravel', 'NestJS', 'GraphQL', 'REST|restful|rest api|rest apis|re:\\bREST\\b', 'gRPC', 'Microservices|microservice',
    'Hibernate', 'Kafka|apache kafka', 'RabbitMQ', 'Celery', 'WebSockets|websocket',
  ],
  data: [
    'PostgreSQL|postgres', 'MySQL', 'MongoDB|mongo', 'Redis', 'DynamoDB', 'Cassandra', 'Elasticsearch|opensearch', 'SQLite',
    'Oracle', 'SQL Server|mssql', 'Snowflake', 'BigQuery', 'Redshift', 'Databricks', 'Spark|apache spark|pyspark', 'Hadoop',
    'Airflow|apache airflow', 'dbt', 'Kinesis', 'Flink', 'ETL|elt', 'Data Pipelines|data pipeline', 'Pandas', 'NumPy',
    'Tableau', 'Power BI|powerbi', 'Looker',
  ],
  cloud: [
    'AWS|amazon web services|ec2|s3|lambda|ecs|eks|cloudformation', 'GCP|google cloud|google cloud platform', 'Azure|microsoft azure',
    'Docker|containers|containerization', 'Kubernetes|k8s', 'Terraform', 'Ansible', 'Helm', 'CI/CD|ci-cd|continuous integration|continuous delivery|continuous deployment',
    'Jenkins', 'GitHub Actions', 'GitLab CI', 'Linux|unix', 'Serverless', 'Prometheus', 'Grafana', 'Datadog', 'Nginx',
    'Observability|monitoring', 'Cloudflare', 'Vercel', 'Firebase', 'Supabase', 'Heroku',
  ],
  ai: [
    'Machine Learning|ml', 'Deep Learning', 'LLM|llms|large language model|large language models', 'Generative AI|genai|gen ai|generative ai',
    'RAG|retrieval augmented generation|retrieval-augmented generation', 'NLP|natural language processing', 'Computer Vision',
    'PyTorch', 'TensorFlow', 'Keras', 'scikit-learn|sklearn', 'Hugging Face|huggingface|transformers', 'LangChain', 'LlamaIndex',
    'OpenAI|gpt-4|gpt-4o|chatgpt', 'Prompt Engineering|prompting', 'Vector Database|vector databases|pinecone|weaviate|pgvector|faiss|chroma',
    'Fine-tuning|fine tuning|finetuning', 'MLOps', 'Embeddings', 'AI Agents|ai agent|agentic', 'SageMaker', 'Vertex AI', 'Bedrock|amazon bedrock',
    'XGBoost', 'Recommendation Systems|recommender systems', 'Statistics|statistical', 'A/B Testing|ab testing|experimentation',
  ],
  practice: [
    'Git', 'Agile|scrum', 'TDD|test-driven development|test driven development', 'Unit Testing|unit tests|jest|junit|pytest|mocha',
    'End-to-end Testing|e2e|cypress|playwright|selenium', 'System Design|distributed systems', 'Design Patterns', 'OOP|object-oriented|object oriented',
    'Data Structures|algorithms', 'Security|oauth|authentication|owasp', 'Performance Optimization|performance tuning',
    'Code Review|code reviews', 'Mentoring|mentorship', 'Accessibility|a11y|wcag', 'API Design', 'Event-driven|event driven',
    'Caching', 'Scalability|scalable', 'Jira', 'Figma',
  ],
};

const SKILL_BULLETS = {
  language: 'Built [feature or service] in {skill}, [result such as faster load, fewer errors, revenue].',
  frontend: 'Built [screen or component] with {skill}, improving [speed / conversion / accessibility] by [X%].',
  backend: 'Designed and shipped [API or service] using {skill}, handling [N requests/users] with [latency or uptime].',
  data: 'Modeled and queried data in {skill} for [use case], cutting [query time / cost] by [X%].',
  cloud: 'Deployed and ran [service] on {skill}, reducing [deploy time / cost / incidents] by [X].',
  ai: 'Applied {skill} to [problem], reaching [accuracy / quality metric] for [N users].',
  practice: 'Introduced {skill} on the team, which [reduced bugs / sped up reviews / raised coverage to X%].',
};

const SKILLS = (function buildSkills() {
  const out = [];
  Object.keys(SKILL_GROUPS).forEach((group) => {
    SKILL_GROUPS[group].forEach((entry) => {
      // A trailing "|re:..." is a case-sensitive regex (it may contain "|"); the bare name is then too ambiguous to use.
      const reAt = entry.indexOf('|re:');
      const parts = (reAt >= 0 ? entry.slice(0, reAt) : entry).split('|');
      const name = parts[0];
      const regexes = reAt >= 0 ? [new RegExp(entry.slice(reAt + 4))] : [];
      const aliases = reAt >= 0 ? parts.slice(1) : parts;
      out.push({ name, group, aliases, regexes });
    });
  });
  return out;
}());

function skillIn(text, skill) {
  return skill.aliases.some((a) => containsTerm(text, a)) || skill.regexes.some((re) => re.test(text));
}

function extractSkills(text) {
  const t = String(text || '');
  return SKILLS.filter((s) => skillIn(t, s)).map((s) => s.name);
}

const REQUIRED_HEADING = /(requirements?|qualifications?|what you(?:'|’)?(?:ll)? (?:need|bring|have)|must[- ]haves?|you have|about you|you(?:'|’)re|minimum|basic|required|skills|experience|who you are|you will need|we(?:'|’)re looking for)/i;
const PREFERRED_HEADING = /(nice[- ]to[- ]have|preferred|bonus|plus|ideal(?:ly)?|extra credit|stand out|desired|good to have)/i;
const OTHER_HEADING = /(benefits|perks|compensation|salary|about (?:us|the company|the team)|who we are|our (?:mission|values|culture)|equal opportunity|what we offer|why join|location|pay range)/i;

// Splits a posting into required / preferred / other lines by its headings and phrasing.
function sectionLines(text) {
  const lines = String(text || '').split(/\n+/).map((l) => l.trim()).filter(Boolean);
  let current = 'other';
  return lines.map((line) => {
    const shortLine = line.length <= 70 && line.split(/\s+/).length <= 9;
    const isHeading = shortLine && (/[:：]$/.test(line) || !/[.!?,;]$/.test(line)) && !SKILLS.some((s) => skillIn(line, s));
    if (isHeading) {
      if (PREFERRED_HEADING.test(line)) current = 'preferred';
      else if (OTHER_HEADING.test(line)) current = 'other';
      else if (REQUIRED_HEADING.test(line)) current = 'required';
    }
    let section = current;
    if (/(nice to have|is a plus|are a plus|a bonus|preferred|bonus points|ideally)/i.test(line)) section = 'preferred';
    else if (/(required|must have|you have|minimum of|at least \d)/i.test(line) && section === 'other') section = 'required';
    return { line, section };
  });
}

function jobSkills(text) {
  const sections = sectionLines(text);
  const rank = { required: 3, preferred: 2, other: 1 };
  const found = {};
  SKILLS.forEach((s) => {
    let best = null;
    let count = 0;
    sections.forEach(({ line, section }) => {
      if (skillIn(line, s)) {
        count++;
        if (!best || rank[section] > rank[best]) best = section;
      }
    });
    if (best) found[s.name] = { name: s.name, group: s.group, importance: best === 'other' ? 'mentioned' : best, count };
  });
  return Object.values(found);
}

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };

// Estimates years of work from date ranges like "Jan 2019 – Present" or "2018 - 2021", merging overlaps.
function resumeYears(text, now) {
  const nowDate = now ? new Date(now) : new Date();
  const month = '(?:(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\\.?\\s+|(\\d{1,2})/)?';
  const re = new RegExp(month + '((?:19|20)\\d\\d)\\s*(?:-|–|—|to)\\s*(?:' + month + '((?:19|20)\\d\\d)|(present|current|now|today))', 'gi');
  const ranges = [];
  let m;
  while ((m = re.exec(String(text || '')))) {
    const sm = m[1] ? MONTHS[m[1].toLowerCase().slice(0, 4)] ?? MONTHS[m[1].toLowerCase().slice(0, 3)] : (m[2] ? Number(m[2]) - 1 : 0);
    const start = new Date(Number(m[3]), sm || 0, 1).getTime();
    let end;
    if (m[7]) end = nowDate.getTime();
    else {
      const em = m[4] ? MONTHS[m[4].toLowerCase().slice(0, 4)] ?? MONTHS[m[4].toLowerCase().slice(0, 3)] : (m[5] ? Number(m[5]) - 1 : 11);
      end = new Date(Number(m[6]), em, 28).getTime();
    }
    if (end > start && end - start < 45 * 365 * 86400000) ranges.push([start, end]);
  }
  if (!ranges.length) return null;
  ranges.sort((a, b) => a[0] - b[0]);
  let total = 0;
  let [cs, ce] = ranges[0];
  ranges.slice(1).forEach(([s, e]) => {
    if (s <= ce) ce = Math.max(ce, e);
    else { total += ce - cs; cs = s; ce = e; }
  });
  total += ce - cs;
  return Math.round((total / (365.25 * 86400000)) * 10) / 10;
}

const DEGREES = [
  ['phd', /\b(ph\.?d|doctorate|doctoral)\b/i],
  ['master', /\b(master'?s|m\.?s\.?|msc|m\.?eng|mba)\b/i],
  ['bachelor', /\b(bachelor'?s|b\.?s\.?|b\.?a\.?|bsc|b\.?tech|b\.?e\.?|undergraduate degree)\b/i],
];
const DEGREE_RANK = { bachelor: 1, master: 2, phd: 3 };

function degreeLevel(text, onlyRequired) {
  const source = onlyRequired
    ? sectionLines(text).filter((l) => l.section === 'required' && /degree|bachelor|master|ph\.?d|b\.?s|m\.?s/i.test(l.line)).map((l) => l.line).join('\n')
    : String(text || '');
  for (const [level, re] of DEGREES.slice().reverse()) {
    if (re.test(source)) return level;
  }
  return null;
}

const STOPWORDS = new Set(('a an and or the to of in on for with by at from as is are be will you your we our us this that these those it its ' +
  'role team work working years year experience strong ability skills knowledge understanding including such using use ' +
  'etc plus nice have has must should can may who what how about across within new build building help ' +
  'company job position candidate candidates opportunity benefits salary equal employer status preferred required').split(' '));

const ROLE_WORDS = new Set(('developer developers engineer engineers engineering architect manager senior junior lead staff principal back front end ' +
  'full stack mobile web remote team teams product products customer customers business client clients platform services service ' +
  'design data cloud systems system tools technology technologies application applications software hardware our no yes ' +
  'bachelor master degree computer science university office hybrid onsite').split(' '));

// Notable terms in the requirement lines that the resume never mentions (tools outside the skill list).
function otherTerms(jobText, resumeText, knownSkills) {
  const reqText = sectionLines(jobText).filter((l) => l.section !== 'other').map((l) => l.line).join('\n');
  const counts = {};
  (reqText.match(/\b[A-Z][A-Za-z0-9+#.]*(?: [A-Z][A-Za-z0-9+#.]*)?\b/g) || []).forEach((w) => {
    const term = w.replace(/[.]+$/, '');
    const low = term.toLowerCase();
    if (term.length < 2 || STOPWORDS.has(low) || /^\d+$/.test(term)) return;
    if (low.split(' ').some((x) => ROLE_WORDS.has(x) || STOPWORDS.has(x))) return;
    counts[term] = (counts[term] || 0) + 1;
  });
  const known = new Set(knownSkills.map((s) => s.toLowerCase()));
  return Object.keys(counts)
    .filter((t) => !known.has(t.toLowerCase()) && !containsTerm(resumeText, t) && !SKILLS.some((s) => skillIn(t, s)))
    .filter((t) => /[+#]|\.[a-z]|[a-z][A-Z]/.test(t) || /^[A-Z][A-Z0-9]{1,6}$/.test(t) || (counts[t] >= 2 && t.includes(' ')))
    .sort((a, b) => counts[b] - counts[a])
    .slice(0, 8);
}

function coreTitle(title) {
  return String(title || '')
    .replace(/\(.*?\)|,.*$|\s[-–—|]\s.*$/g, ' ')
    .replace(/\b(senior|sr\.?|junior|jr\.?|staff|principal|lead|ii|iii|iv|i|head of|associate|mid-level|entry level)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function analyzeResume(resumeText, jobText, jobTitle, opts) {
  const options = opts || {};
  const resume = String(resumeText || '');
  const required = jobSkills(jobText);
  const have = new Set(extractSkills(resume));
  const weight = { required: 3, preferred: 1.5, mentioned: 1 };
  const order = { required: 0, preferred: 1, mentioned: 2 };
  const sortSkills = (a, b) => order[a.importance] - order[b.importance] || b.count - a.count;
  const matched = required.filter((s) => have.has(s.name)).sort(sortSkills);
  const missing = required.filter((s) => !have.has(s.name)).sort(sortSkills);

  const total = required.reduce((n, s) => n + weight[s.importance], 0);
  const got = matched.reduce((n, s) => n + weight[s.importance], 0);
  let score = total ? Math.round((100 * got) / total) : 0;

  const jobYears = parseExperienceYears(jobText);
  const yearsHave = resumeYears(resume, options.now);
  if (jobYears && yearsHave !== null && yearsHave + 1 < jobYears) score = Math.max(0, score - Math.min(20, Math.round((jobYears - yearsHave) * 5)));

  const degreeNeeded = degreeLevel(jobText, true);
  const degreeHave = degreeLevel(resume, false);
  const title = coreTitle(jobTitle);
  const titleInResume = title ? containsTerm(resume, title) : null;

  const suggestions = [];
  const reqMissing = missing.filter((s) => s.importance === 'required');
  const prefMissing = missing.filter((s) => s.importance === 'preferred');
  const reqTotal = required.filter((s) => s.importance === 'required').length;

  if (reqTotal && reqMissing.length / reqTotal > 0.5) {
    suggestions.push({ kind: 'fit', text: 'Your resume shows fewer than half of the required skills (' +
      (reqTotal - reqMissing.length) + ' of ' + reqTotal + '). Tailor it heavily, or weigh whether this role fits.' });
  }
  const poorFit = reqTotal && reqMissing.length / reqTotal > 0.5;
  reqMissing.slice(0, poorFit ? 3 : 5).forEach((s) => {
    suggestions.push({ kind: 'skill', skill: s.name, text: s.name + ' is listed as a requirement. If you have used it, add it to your Skills section and to a bullet, for example: "' +
      SKILL_BULLETS[s.group].replace('{skill}', s.name) + '"' });
  });
  if (prefMissing.length) {
    suggestions.push({ kind: 'preferred', text: 'Nice-to-haves you could mention if true: ' + prefMissing.slice(0, 6).map((s) => s.name).join(', ') + '.' });
  }
  const mentionedMissing = missing.filter((s) => s.importance === 'mentioned');
  if (mentionedMissing.length && !reqMissing.length) {
    suggestions.push({ kind: 'mentioned', text: 'The posting also mentions ' + mentionedMissing.slice(0, 6).map((s) => s.name).join(', ') +
      '. If you have worked with any of them, name them in your Skills section or a bullet.' });
  }
  if (title && titleInResume === false) {
    suggestions.push({ kind: 'title', text: 'Add a headline or summary line with "' + title + '" so recruiters and applicant tracking systems see the match at a glance.' });
  }
  if (jobYears && yearsHave !== null && yearsHave + 1 < jobYears) {
    suggestions.push({ kind: 'years', text: 'The posting asks for ' + jobYears + '+ years; your dated roles add up to about ' + yearsHave +
      '. Lead with scope and impact (team size, users, revenue) and include internships or freelance work if relevant.' });
  } else if (jobYears && yearsHave === null) {
    suggestions.push({ kind: 'years', text: 'The posting asks for ' + jobYears + '+ years. Make sure every role shows its dates (for example "Jan 2021 – Present").' });
  }
  if (degreeNeeded && (!degreeHave || DEGREE_RANK[degreeHave] < DEGREE_RANK[degreeNeeded])) {
    suggestions.push({ kind: 'degree', text: 'The posting asks for a ' + degreeNeeded + "'s degree" + (degreeHave ? '; your resume shows a ' + degreeHave + "'s" : " and your resume doesn't list one") +
      '. If you have it, add it to Education; if not, highlight equivalent experience.' });
  }
  const matchedRequired = matched.filter((s) => s.importance === 'required');
  if (matchedRequired.length) {
    suggestions.push({ kind: 'strength', text: 'Move your strongest matches near the top of your most recent role: ' +
      matchedRequired.slice(0, 4).map((s) => s.name).join(', ') + '.' });
  }
  if (required.length && !suggestions.length) {
    suggestions.push({ kind: 'ok', text: 'Your resume already covers what this posting asks for. Reuse a few of its exact phrases in your summary so the match is obvious.' });
  }
  if (!required.length) {
    suggestions.push({ kind: 'info', text: 'No specific technical skills were found in this description, so the score is not meaningful. Compare it by hand.' });
  }

  return {
    score,
    matched,
    missing,
    otherTerms: otherTerms(jobText, resume, required.map((s) => s.name)),
    years: { job: jobYears, resume: yearsHave },
    degree: { job: degreeNeeded, resume: degreeHave },
    title: { title, inResume: titleInResume },
    suggestions,
  };
}
