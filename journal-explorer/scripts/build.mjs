#!/usr/bin/env node
// Turns the downloads in .cache/ into the dataset the page loads:
//
//   data/journals.json      names, publishers, open metrics, topics
//   data/vectors.bin        the average and the themes of every journal, as vectors
//   data/details/<id>.json  the page of each journal: articles and citations by
//                           year, who publishes in it, similar journals…
//   private/jcr-metrics.json  impact factors, quartiles and other JCR indicators
//                             by year (NOT published)
//
//   node build.mjs
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { MODEL, quantize } from '../match.js';
import { CACHE, DATA, PRIVATE, config, pool, readJson, writeJson } from './lib.mjs';
import { average, dot, loadJournal, themes } from './vectors.mjs';

const D = MODEL.dims;
const { year, journals } = await readJson(`${CACHE}clarivate.json`);
const sources = await readJson(`${CACHE}openalex-sources.json`);

const built = [];
const seen = new Set();
let read = 0, pending = 0, few = 0;
const started = Date.now();
for (const j of journals) {
  const source = sources[j.id];
  if (!source || seen.has(source.id) || j.issn.some((x) => config.exclude.includes(x))) continue;
  seen.add(source.id);
  const loaded = await loadJournal(source.id);
  if (!loaded) { pending++; continue; }
  if (loaded.fresh && ++read % 50 === 0) console.log(`  read ${read} journals in ${Math.round((Date.now() - started) / 1000)} s`);
  const { papers, vectors } = loaded;
  if (papers.length < config.minPapers) { few++; continue; }

  const { centres, member, count } = themes(vectors, Math.min(config.themesPerJournal, Math.ceil(papers.length / 5)));
  const examples = Array.from({ length: count }, (_, c) => papers
    .map((p, i) => ({ p, sim: member[i] === c ? dot(vectors, i, centres, c) : -1 }))
    .filter((x) => x.sim >= 0)
    .sort((a, b) => b.sim - a.sim)
    .slice(0, 2)
    .map(({ p }) => [p.title, p.doi ?? '', p.year]));

  const all = [average(vectors), centres];
  built.push({ j, source, examples, vectors: all });
}
if (!built.length) throw new Error('No journals to build: run fetch-openalex.mjs first.');

// JCR indicators, in short names because every browser that loads them keeps them.
const jifOf = (v) => (Number.isFinite(parseFloat(v)) ? parseFloat(v) : null);
const categories = [];
const categoryIndex = (name) => (categories.includes(name) ? categories.indexOf(name) : categories.push(name) - 1);
function jcrOf(j) {
  const r = j.report;
  const m = r?.metrics ?? {};
  const list = r?.ranks?.jif?.filter((x) => /^Q[1-4]$/.test(x.quartile)) ?? [];
  const ranks = list.length ? list.map((x) => [x.category, x.quartile, x.rank]) : Object.entries(j.ranks).map(([c, x]) => [c, x.quartile, x.rank]);
  const open = r?.openAccess;
  const items = open ? (open.goldOA ?? 0) + (open.subscription ?? 0) + (open.other ?? 0) : 0;
  return {
    jif: jifOf(j.jif),
    // Web of Science indexes: SCIE, SSCI, AHCI or ESCI (the emerging one).
    index: [...new Set((r?.ranks?.jif ?? []).map((x) => x.edition).filter(Boolean))].sort(),
    // A journal can be in a category twice, once per edition of the index.
    ranks: [...new Map(ranks.sort((a, b) => a[1].localeCompare(b[1])).map((x) => [x[0], x])).values()],
    history: Object.fromEntries(Object.entries(j.history ?? {}).map(([y, h]) => [y, [jifOf(h.jif), Object.entries(h.ranks).map(([c, x]) => [categoryIndex(c), x.quartile, x.rank])]])),
    more: r && {
      jif5: jifOf(m.impactMetrics?.jif5Years), noSelf: jifOf(m.impactMetrics?.jifWithoutSelfCitations), jci: m.impactMetrics?.jci,
      jciRanks: (r.ranks?.jci ?? []).filter((x) => x.rank).map((x) => [x.category, x.quartile, x.rank]),
      immediacy: m.impactMetrics?.immediacyIndex, eigenfactor: m.influenceMetrics?.eigenFactor?.normalized, influence: m.influenceMetrics?.articleInfluence,
      cites: m.impactMetrics?.totalCites, items: m.sourceMetrics?.citableItems?.total,
      cited: m.sourceMetrics?.halfLife?.cited, citing: m.sourceMetrics?.halfLife?.citing,
      gold: items ? Math.round((100 * open.goldOA) / items) : undefined,
      warnings: ['suppressed', 'onHold', 'delisted'].filter((w) => r[w]),
    },
  };
}

const metrics = {};
const list = built.map(({ j, source, vectors }) => {
  metrics[source.id] = jcrOf(j);
  return {
    id: source.id, name: source.name, issn: [...new Set(j.issn)].slice(0, 2), publisher: source.publisher ?? undefined, url: source.url ?? undefined,
    oa: source.oa, doaj: source.doaj,
    citedness: source.citedness == null ? undefined : +source.citedness.toFixed(1),
    topics: source.topics, areas: source.areas,
    vectors: vectors.reduce((n, v) => n + v.length / D, 0),
  };
});

// The journals whose average article is closest to this one's.
function similarTo(i) {
  return built.map((b, n) => [n, n === i ? -1 : dot(built[i].vectors[0], 0, b.vectors[0], 0)])
    .sort((a, b) => b[1] - a[1]).slice(0, 8).map(([n]) => [list[n].id, list[n].name]);
}

await rm(`${DATA}details`, { recursive: true, force: true });
await pool(built, 16, async ({ source, examples }, i) => {
  const { vectors, ...summary } = list[i];
  await writeJson(`${DATA}details/${source.id}.json`, {
    ...summary, updated: new Date().toISOString().slice(0, 10),
    hIndex: source.hIndex, works: source.works, since: source.since, country: source.country, societies: source.societies, lists: source.lists,
    years: source.years, topicCounts: source.topicCounts,
    themes: examples, similar: similarTo(i),
    profile: await readJson(`${CACHE}profiles/${source.id}.json`, null),
  });
});

await mkdir(DATA, { recursive: true });
await writeFile(`${DATA}vectors.bin`, Buffer.concat(built.flatMap((b) => b.vectors.map((v) => Buffer.from(quantize(v).buffer)))));
await writeJson(`${DATA}journals.json`, { updated: new Date().toISOString().slice(0, 10), model: MODEL.name, journals: list });
await writeJson(`${PRIVATE}jcr-metrics.json`, { type: 'jcr-metrics', year, categories, metrics });

console.log(`Built ${list.length} journals. Left out: ${few} with fewer than ${config.minPapers} recent articles, ${pending} not downloaded yet.`);
