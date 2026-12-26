#!/usr/bin/env node
// Downloads what each journal really publishes from OpenAlex (open data, CC0):
// a random sample of its recent articles, its topics and open metrics.
//
//   [OPENALEX_API_KEY=…] node fetch-openalex.mjs [--refresh | --refresh-sources]
//
// --refresh downloads everything again; --refresh-sources, everything but the articles.
//
// Needs .cache/clarivate.json (fetch-clarivate.mjs). Without a key OpenAlex
// allows about 1,000 requests a day, and this takes about five per journal: the script stops when they
// run out and continues from there next time. With a free key
// (https://openalex.org/settings/api) it finishes in one go.
import { existsSync } from 'node:fs';
import { CACHE, client, config, pool, readJson, writeJson } from './lib.mjs';

const API = 'https://api.openalex.org';
const key = process.env.OPENALEX_API_KEY;
const get = client({ interval: 150 });
const query = (path, params) => get(`${API}${path}?${new URLSearchParams({ ...params, ...(key ? { api_key: key } : {}) })}`);
const refresh = process.argv.includes('--refresh');

const { journals } = await readJson(`${CACHE}clarivate.json`);
const sourcesFile = `${CACHE}openalex-sources.json`;
const sources = refresh || process.argv.includes('--refresh-sources') ? {} : await readJson(sourcesFile, {});
const paperFile = (id) => `${CACHE}papers/${id}.json`;
const profileFile = (id) => `${CACHE}profiles/${id}.json`;
const id = (url) => url.split('/').pop();

const fields = 'id,display_name,issn,type,host_organization_name,homepage_url,is_oa,is_in_doaj,summary_stats,topics,works_count,last_publication_year,first_publication_year,country_code,societies,listed_in,counts_by_year';

// The broad areas (OpenAlex subfields) with at least 15% of the journal's
// classified articles, the largest first, and always at least one.
function areasOf(topics) {
  const counts = {};
  for (const t of topics) counts[t.subfield.display_name] = (counts[t.subfield.display_name] ?? 0) + t.count;
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return Object.entries(counts).sort((a, b) => b[1] - a[1])
    .filter(([, n], i) => !i || n / total >= 0.15).slice(0, 4).map(([name]) => name);
}

async function fetchSources() {
  const missing = journals.filter((j) => !sources[j.id]);
  const batches = [];
  for (let i = 0; i < missing.length; i += 40) batches.push(missing.slice(i, i + 40));
  await pool(batches, 4, async (batch) => {
    const issns = [...new Set(batch.flatMap((j) => j.issn.slice(0, 2)))];
    const res = await query('/sources', { filter: `issn:${issns.join('|')}`, per_page: 100, select: fields });
    for (const j of batch) {
      // An ISSN can have leftovers of an old record: keep the one with more works.
      const s = res.results
        .filter((r) => r.type === 'journal' && r.issn?.some((x) => j.issn.includes(x)))
        .sort((a, b) => b.works_count - a.works_count)[0];
      if (!s) continue;
      sources[j.id] = {
        id: id(s.id), name: s.display_name, publisher: s.host_organization_name, url: s.homepage_url,
        oa: s.is_oa, doaj: s.is_in_doaj, citedness: s.summary_stats?.['2yr_mean_citedness'],
        topics: (s.topics ?? []).slice(0, 12).map((t) => t.display_name),
        areas: areasOf(s.topics ?? []),
        topicCounts: (s.topics ?? []).slice(0, 12).map((t) => t.count),
        hIndex: s.summary_stats?.h_index, works: s.works_count, since: s.first_publication_year, country: s.country_code,
        societies: (s.societies ?? []).map((x) => x.organization ?? x.display_name).filter(Boolean),
        lists: s.listed_in ?? [],
        years: (s.counts_by_year ?? []).map((y) => [y.year, y.works_count, y.oa_works_count, y.cited_by_count]).sort((a, b) => a[0] - b[0]),
      };
    }
  });
  await writeJson(sourcesFile, sources);
}

const from = `${new Date().getFullYear() - config.papersFromYears}-01-01`;

function abstractText(index) {
  if (!index) return '';
  const words = [];
  for (const [word, positions] of Object.entries(index)) for (const p of positions) words[p] = word;
  return words.join(' ').replace(/<[^>]+>/g, '').replace(/^\s*abstract[:.\s]*/i, '').slice(0, 1600);
}

async function fetchPapers(journal) {
  const source = sources[journal.id];
  const res = await query('/works', {
    // Entries without references are mostly editorials, covers and calls for papers.
    filter: `primary_location.source.id:${source.id},from_publication_date:${from},type:article|review,language:en,referenced_works_count:>4,is_retracted:false`,
    sample: config.papersPerJournal, seed: 1, per_page: 100,
    select: 'title,abstract_inverted_index,doi,publication_year',
  });
  await writeJson(paperFile(source.id), res.results.filter((w) => w.title).map((w) => ({
    title: w.title.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(),
    abstract: abstractText(w.abstract_inverted_index),
    doi: w.doi?.replace('https://doi.org/', ''),
    year: w.publication_year,
  })));
}

// Who publishes in the journal, on what, and its most cited recent articles.
async function fetchProfile(source) {
  const filter = `primary_location.source.id:${source.id},from_publication_date:${from},type:article|review`;
  const group = async (by, n) => (await query('/works', { filter, group_by: by, per_page: n })).group_by
    .map((g) => [g.key_display_name, g.count]).slice(0, n);
  const [countries, institutions, keywords, cited] = await Promise.all([
    group('authorships.countries', 10), group('authorships.institutions.id', 10), group('keywords.id', 20),
    query('/works', { filter, sort: 'cited_by_count:desc', per_page: 8, select: 'title,doi,cited_by_count,publication_year' }),
  ]);
  await writeJson(profileFile(source.id), {
    from: Number(from.slice(0, 4)), articles: cited.meta.count, countries, institutions, keywords,
    cited: cited.results.filter((w) => w.title).map((w) => [w.title.replace(/<[^>]+>/g, '').trim(), w.doi?.replace('https://doi.org/', '') ?? '', w.publication_year, w.cited_by_count]),
  });
}

try {
  await fetchSources();
  const found = journals.filter((j) => sources[j.id]);
  const todo = found.filter((j) => refresh || !existsSync(paperFile(sources[j.id].id)));
  console.log(`${found.length} of ${journals.length} journals are in OpenAlex; ${todo.length} to download.`);
  let done = 0;
  await pool(todo, 8, async (j) => {
    await fetchPapers(j);
    if (++done % 200 === 0) console.log(`  ${done}/${todo.length}`);
  });
  const profiles = [...new Map(found.map((j) => [sources[j.id].id, sources[j.id]])).values()]
    .filter((s) => refresh || !existsSync(profileFile(s.id)));
  console.log(`${profiles.length} profiles to download.`);
  done = 0;
  await pool(profiles, 6, async (s) => {
    await fetchProfile(s);
    if (++done % 200 === 0) console.log(`  ${done}/${profiles.length}`);
  });
  console.log('All journals downloaded.');
} catch (err) {
  if (!err.budget) throw err;
  console.error('OpenAlex\'s daily free budget is used up. Run this again tomorrow, or set OPENALEX_API_KEY, to continue.');
  process.exitCode = 2;
}
