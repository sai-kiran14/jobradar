const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ctx = vm.createContext({ console });
for (const file of ['Match.gs', 'Links.gs', 'Sources.gs', 'Pipeline.gs', 'Resume.gs']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8'), ctx, { filename: file });
}

module.exports = vm.runInContext(`({
  matchJob, prefilter, normalizeProfile, detectSponsorship, parseSalary, parseExperienceYears,
  locationMatches, workplaceOf, employmentOf, stripHtml, dedupeKey, splitList,
  linkedinUrl, indeedUrl, parseCompanyBoard, SOURCES, toIso,
  analyzeResume, extractSkills, jobSkills, sectionLines, resumeYears, degreeLevel, coreTitle,
})`, ctx);

module.exports.fixture = (name) =>
  JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', name + '.json'), 'utf8'));
