// Text → vectors, and vectors → themes, for the build and the evaluation.
import { existsSync } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { pipeline } from '@huggingface/transformers';
import { EMBED_OPTIONS, MODEL, paperText } from '../match.js';
import { CACHE, readJson } from './lib.mjs';

const D = MODEL.dims;
let extractor;
export async function embed(texts) {
  extractor ??= await pipeline('feature-extraction', MODEL.name, { dtype: MODEL.dtype });
  // Batches of texts of similar length waste less time on padding.
  const order = texts.map((_, i) => i).sort((a, b) => texts[a].length - texts[b].length);
  const out = new Float32Array(texts.length * D);
  for (let i = 0; i < order.length; i += 16) {
    const batch = order.slice(i, i + 16);
    const { data } = await extractor(batch.map((j) => texts[j]), EMBED_OPTIONS);
    batch.forEach((j, n) => out.set(data.subarray(n * D, (n + 1) * D), j * D));
  }
  return out;
}

// The papers downloaded for a journal and their vectors, computed once and
// again only when the papers have been downloaded again.
export async function loadJournal(id) {
  const file = `${CACHE}papers/${id}.json`;
  if (!existsSync(file)) return null;
  const papers = await readJson(file);
  const cached = `${CACHE}vectors/${id}.bin`;
  if (existsSync(cached) && (await stat(cached)).mtimeMs > (await stat(file)).mtimeMs) {
    const buf = await readFile(cached);
    return { papers, vectors: new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)) };
  }
  const vectors = await embed(papers.map((p) => paperText(p.title, p.abstract)));
  await mkdir(`${CACHE}vectors`, { recursive: true });
  await writeFile(cached, vectors);
  return { papers, vectors, fresh: true };
}

export const dot = (a, i, b, j) => {
  let s = 0;
  for (let d = 0; d < D; d++) s += a[i * D + d] * b[j * D + d];
  return s;
};

// The average of the vectors, as a unit vector.
export function average(vectors) {
  const sum = new Float32Array(D);
  for (let i = 0; i < vectors.length; i++) sum[i % D] += vectors[i];
  const norm = Math.sqrt(dot(sum, 0, sum, 0));
  return sum.map((v) => v / norm);
}

// Spherical k-means. Starts from the most central paper and then from those
// farthest from the themes so far, so the same papers always give the same themes.
export function themes(vectors, k) {
  const n = vectors.length / D;
  k = Math.min(k, n);
  const centres = new Float32Array(k * D);
  const mean = new Float32Array(D);
  for (let i = 0; i < n; i++) for (let d = 0; d < D; d++) mean[d] += vectors[i * D + d];
  const closest = new Float32Array(n).fill(-Infinity);
  for (let c = 0; c < k; c++) {
    let pick = 0, best = Infinity;
    for (let i = 0; i < n; i++) {
      const s = c ? closest[i] : -dot(vectors, i, mean, 0);
      if (s < best) { best = s; pick = i; }
    }
    centres.set(vectors.subarray(pick * D, (pick + 1) * D), c * D);
    for (let i = 0; i < n; i++) closest[i] = Math.max(closest[i], dot(vectors, i, centres, c));
  }
  const member = new Int32Array(n);
  for (let round = 0; round < 15; round++) {
    let changed = false;
    for (let i = 0; i < n; i++) {
      let best = 0, bestSim = -Infinity;
      for (let c = 0; c < k; c++) {
        const s = dot(vectors, i, centres, c);
        if (s > bestSim) { bestSim = s; best = c; }
      }
      if (member[i] !== best) { member[i] = best; changed = true; }
    }
    if (round && !changed) break;
    const sums = new Float32Array(k * D);
    for (let i = 0; i < n; i++) for (let d = 0; d < D; d++) sums[member[i] * D + d] += vectors[i * D + d];
    for (let c = 0; c < k; c++) {
      const norm = Math.sqrt(dot(sums, c, sums, c));
      if (norm) for (let d = 0; d < D; d++) centres[c * D + d] = sums[c * D + d] / norm;
    }
  }
  return { centres, member, count: k };
}
