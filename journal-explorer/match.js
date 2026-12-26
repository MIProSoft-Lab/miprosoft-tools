// How a paper is compared with the journals. Used by the page and, so both
// always agree, by the scripts that build and evaluate the dataset.

export const MODEL = { name: 'Xenova/bge-small-en-v1.5', dtype: 'q8', dims: 384 };

export const EMBED_OPTIONS = { pooling: 'cls', normalize: true };

// Title and the beginning of the abstract: what the model reads of a paper.
export const paperText = (title, abstract = '') => `${title.trim()}. ${abstract.trim().slice(0, 1000)}`.trim();

// Vectors are stored as bytes; -127…127 stands for -0.4…0.4, which hardly any
// component of a unit vector of this size goes beyond.
const SCALE = 127 / 0.4;
export function quantize(vector) {
  return Int8Array.from(vector, (v) => Math.max(-127, Math.min(127, Math.round(v * SCALE))));
}

// Similarity of a paper's unit vector to `count` stored vectors from `offset`.
export function similarities(query, vectors, offset, count) {
  const dims = query.length;
  const out = new Array(count);
  for (let i = 0; i < count; i++) {
    let dot = 0, norm = 0;
    const start = (offset + i) * dims;
    for (let d = 0; d < dims; d++) {
      const v = vectors[start + d];
      dot += query[d] * v;
      norm += v * v;
    }
    out[i] = norm ? dot / Math.sqrt(norm) : 0;
  }
  return out;
}

// The first vector of a journal is the average of its articles, and the others
// one per theme it publishes on. The average says whether the journal as a whole
// suits the paper; the closest theme, whether it takes papers like this one.
// scripts/evaluate.mjs --compare measures other values of `weight`.
export function scoreJournal([average, ...themes], weight = 0.5) {
  const order = themes.map((_, i) => i).sort((a, b) => themes[b] - themes[a]);
  return { score: weight * average + (1 - weight) * themes[order[0]], themes: order };
}

// All journals, best first: [{ journal, score, themes }]
export function rank(query, journals, vectors) {
  let offset = 0;
  return journals.map((journal) => {
    const sims = similarities(query, vectors, offset, journal.vectors);
    offset += journal.vectors;
    return { journal, ...scoreJournal(sims) };
  }).sort((a, b) => b.score - a.score);
}
