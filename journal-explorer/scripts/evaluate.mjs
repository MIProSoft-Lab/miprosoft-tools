#!/usr/bin/env node
// Measures the matching with papers whose journal is known: some articles of each
// journal are set aside, its themes are computed without them, and we look at
// where their real journal comes in the ranking.
//
//   node evaluate.mjs [papers to test = 1000] [--compare]
//
// A paper could fit several journals, so these numbers are a lower limit.
import { MODEL, quantize, similarities, scoreJournal } from '../match.js';
import { CACHE, config, readJson } from './lib.mjs';
import { average, loadJournal, themes } from './vectors.mjs';

const D = MODEL.dims;
const TESTS = Number(process.argv[2] ?? 1000);
const HELD_OUT = 5;
const { journals } = await readJson(`${CACHE}clarivate.json`);
const sources = await readJson(`${CACHE}openalex-sources.json`);

const entries = [];
const seen = new Set();
for (const j of journals) {
  const id = sources[j.id]?.id;
  if (!id || seen.has(id)) continue;
  seen.add(id);
  const loaded = await loadJournal(id);
  if (!loaded || loaded.papers.length < 20) continue;
  entries.push({ name: sources[j.id].name, software: j.codes.includes('EW'), test: loaded.vectors.slice(0, HELD_OUT * D), train: loaded.vectors.slice(HELD_OUT * D) });
}

// The papers to test, evenly spread over the journals.
const all = entries.flatMap((e, truth) => Array.from({ length: HELD_OUT }, (_, i) => ({ truth, software: e.software, vector: e.test.subarray(i * D, (i + 1) * D) })));
const tests = all.filter((_, i) => Math.floor((i * TESTS) / all.length) !== Math.floor(((i - 1) * TESTS) / all.length));

function run(label, k, weights) {
  const packed = entries.map((e) => [average(e.train), themes(e.train, k).centres].map(quantize));
  const ranks = weights.map(() => []);
  for (const t of tests) {
    const sims = packed.map((parts) => parts.flatMap((v) => similarities(t.vector, v, 0, v.length / D)));
    weights.forEach((w, n) => {
      const scores = sims.map((s) => scoreJournal(s, w).score);
      ranks[n].push(1 + scores.filter((s) => s > scores[t.truth]).length);
    });
  }
  weights.forEach((w, n) => {
    const show = (rs) => [1, 5, 10, 20].map((top) => `top ${top}: ${((100 * rs.filter((r) => r <= top).length) / rs.length).toFixed(0)}%`).join('  ') + `  median position ${rs.slice().sort((a, b) => a - b)[rs.length >> 1]}`;
    console.log(`${label}, weight of the average ${w ?? 'as in match.js'}\n  all (${tests.length}): ${show(ranks[n])}`);
    const sw = ranks[n].filter((_, i) => tests[i].software);
    if (sw.length) console.log(`  software engineering (${sw.length}): ${show(sw)}`);
  });
}

console.log(`${entries.length} journals, ${tests.length} test papers (guessing at random: top 10 = ${(1000 / entries.length).toFixed(1)}%)`);
if (process.argv.includes('--compare')) {
  for (const k of [4, 8, 12]) run(`${k} themes`, k, [0, 0.3, 0.5, 0.7, 1]);
} else run(`${config.themesPerJournal} themes`, config.themesPerJournal, [undefined]);
