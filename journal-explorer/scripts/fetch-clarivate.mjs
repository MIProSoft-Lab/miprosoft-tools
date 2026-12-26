#!/usr/bin/env node
// Lists the journals of the JCR categories in config.json, with their impact
// factor and quartiles of the last years, from the Web of Science Journals API.
//
//   CLARIVATE_API_KEY=… node fetch-clarivate.mjs [--refresh]
//
// Writes .cache/clarivate.json, which is not committed: JCR metrics are licensed
// data. Past years, journal records (ISSN, publisher) and reports are kept between
// runs; --refresh downloads the records and the last year again.
import { CACHE, client, config, pool, readJson, writeJson } from './lib.mjs';

const key = process.env.CLARIVATE_API_KEY;
if (!key) {
  console.error('Set CLARIVATE_API_KEY (in the environment or in .env at the root of the repo).');
  process.exit(1);
}
const API = 'https://api.clarivate.com/apis/wos-journals/v1';
// The API allows 5 requests per second (its x-ratelimit-limit-second header): stay at 4.
const get = client({ interval: 250, headers: { 'X-ApiKey': key, Accept: 'application/json' } });

const file = `${CACHE}clarivate.json`;
const recordsFile = `${CACHE}clarivate-records.json`;
const records = process.argv.includes('--refresh') ? {} : await readJson(recordsFile, {});
const codes = Object.keys(config.jcrCategories);
const wanted = new Set(Object.values(config.jcrCategories).map((c) => c.toUpperCase()));

const list = (params) => get(`${API}/journals?${new URLSearchParams(params)}`);

// The JCR of year Y comes out in June of Y+1: take the last one published.
let year = new Date().getFullYear() - 1;
while (!(await list({ categoryCode: codes[0], jcrYear: year, limit: 1 }))?.metadata?.total) {
  if (--year < new Date().getFullYear() - 3) throw new Error('No JCR year found');
}

// Asking by quartile and JIF makes the lists include both, which saves one
// request per journal and year.
async function fetchYear(jcrYear) {
  const found = {};
  await pool(['Q1', 'Q2', 'Q3', 'Q4'].flatMap((q) => codes.map((c) => [q, c])), 4, async ([jifQuartile, categoryCode]) => {
    for (let page = 1, total = 1; (page - 1) * 50 < total; page++) {
      const res = await list({ categoryCode, jcrYear, jif: 'gte:0', jifQuartile, limit: 50, page });
      total = res?.metadata?.total ?? 0;
      for (const hit of res?.hits ?? []) {
        const j = (found[hit.id] ??= { name: hit.name, jif: null, ranks: {}, codes: [] });
        j.jif = hit.metrics?.impactMetrics?.jif ?? j.jif;
        if (!j.codes.includes(categoryCode)) j.codes.push(categoryCode);
        for (const r of hit.ranks?.jif ?? []) {
          if (/^Q[1-4]$/.test(r.quartile)) j.ranks[r.category] = { quartile: r.quartile, rank: r.rank };
        }
      }
    }
  });
  return found;
}

// Past years do not change, so they are downloaded only once.
const yearsFile = `${CACHE}clarivate-years.json`;
const saved = await readJson(yearsFile, {});
const sameCategories = saved.codes === codes.join();
const years = sameCategories ? saved.years : {};
if (process.argv.includes('--refresh')) delete years[year];
for (let y = year; y > year - config.jcrYears; y--) {
  if (years[y]) continue;
  years[y] = await fetchYear(y);
  console.log(`  JCR ${y}: ${Object.keys(years[y]).length} journals`);
  await writeJson(yearsFile, { codes: codes.join(), years });
}
const journals = new Map(Object.entries(years[year]).map(([id, j]) => [id, { id, ...j }]));
console.log(`JCR ${year}: ${journals.size} journals in ${codes.length} categories.`);

// A journal that has changed its name has another record for the earlier years:
// they are told apart by their ISSN.
const everyId = new Set(Object.values(years).flatMap((y) => Object.keys(y)));
const missing = [...everyId].filter((id) => !records[id]);
let done = 0;
try {
  await pool(missing, 6, async (id) => {
    const r = await get(`${API}/journals/${encodeURIComponent(id)}`);
    if (r) records[id] = { issn: [r.issn, r.eIssn, ...(r.previousIssn ?? [])].filter(Boolean), publisher: r.publisher?.name };
    if (++done % 250 === 0) {
      console.log(`  ${done}/${missing.length} journal records`);
      await writeJson(recordsFile, records);
    }
  });
} finally {
  await writeJson(recordsFile, records); // so the next run continues from here
}

// The full report of the last year: more indicators and every category.
const reportsFile = `${CACHE}clarivate-reports.json`;
const reports = await readJson(reportsFile, {});
const toReport = [...journals.keys()].filter((id) => reports[id]?.year !== year);
done = 0;
try {
  await pool(toReport, 6, async (id) => {
    const r = await get(`${API}/journals/${encodeURIComponent(id)}/reports/year/${year}`);
    if (r) reports[id] = { year, suppressed: r.suppressed, onHold: r.onHold, delisted: r.delisted, metrics: r.metrics, ranks: r.ranks, sourceData: r.sourceData, openAccess: r.journalProfile?.citableItems };
    if (++done % 250 === 0) {
      console.log(`  ${done}/${toReport.length} reports`);
      await writeJson(reportsFile, reports);
    }
  });
} finally {
  await writeJson(reportsFile, reports);
}

const byIssn = new Map();
for (const id of journals.keys()) for (const x of records[id]?.issn ?? []) byIssn.set(x, id);
const history = {};
for (const [y, found] of Object.entries(years)) {
  for (const [id, { jif, ranks }] of Object.entries(found)) {
    const now = journals.has(id) ? id : (records[id]?.issn ?? []).map((x) => byIssn.get(x)).find(Boolean);
    // Only the configured categories: the lists do not always include the others.
    const own = Object.fromEntries(Object.entries(ranks).filter(([c]) => wanted.has(c)));
    if (now && !(history[now]?.[y] && id !== now)) (history[now] ??= {})[y] = { jif, ranks: own };
  }
}

// Journals of the first categories in config.json come first.
const priority = (j) => Math.min(...j.codes.map((c) => codes.indexOf(c)));
const out = [...journals.values()]
  .filter((j) => records[j.id]?.issn.length)
  .map((j) => ({ ...j, ...records[j.id], history: history[j.id], report: reports[j.id] }))
  .sort((a, b) => priority(a) - priority(b) || a.id.localeCompare(b.id));
await writeJson(file, { year, journals: out });
console.log(`Wrote .cache/clarivate.json: ${out.length} journals.`);
