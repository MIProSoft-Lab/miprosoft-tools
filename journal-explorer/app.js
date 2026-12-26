// Journal explorer: a list of the journals in data/ to search, filter and sort.
// With an abstract, a small language model that runs in the browser reads it and
// match.js says how well each journal fits.
import { $, INDEXES, accessOf, article, bestRank, el, indexPills, load, setupJcr, share, titleCase } from './common.js';
import { EMBED_OPTIONS, MODEL, paperText, rank } from './match.js';

// The version must be the one in scripts/package.json, so papers and journals
// are read in the same way.
const TRANSFORMERS = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2';
const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/';
const INDEX_KEY = 'journal-explorer-indexes';
const PAGE = 20;

const state = {
  journals: [], vectors: null, jcr: null,
  fits: null, // journal id → { fit, themes }, when there is a paper
  topics: new Set(), excluded: new Set(), shown: PAGE,
};

// Messages about the paper go under its form; the list has its own count.
function say(text, error = false) {
  $('matchStatus').textContent = text;
  $('matchStatus').classList.toggle('error', error);
}

// Lower case and without accents, to compare names.
const fold = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

// [[value, times]], in alphabetical order.
function count(values) {
  const times = new Map();
  for (const v of values) times.set(v, (times.get(v) ?? 0) + 1);
  return [...times].sort((a, b) => a[0].localeCompare(b[0]));
}

function fillSelect(id, entries, label = (v) => v) {
  const chosen = $(id).value;
  $(id).replaceChildren(el('option', { value: '', textContent: 'Any' }),
    ...entries.map(([v, n]) => el('option', { value: v, textContent: `${label(v)} (${n})` })));
  $(id).value = entries.some(([v]) => v === chosen) ? chosen : '';
}

// ---------- Data ----------

const ready = (async () => {
  const [data, buffer] = await Promise.all([load('journals.json'), load('vectors.bin', 'arrayBuffer')]);
  const vectors = new Int8Array(buffer);
  const total = data.journals.reduce((n, j) => n + j.vectors, 0);
  if (data.model !== MODEL.name || vectors.length !== total * MODEL.dims || !data.journals.every((j) => j.areas && j.topics)) {
    throw new Error('The dataset is out of date or incomplete: build it again (see the README).');
  }
  state.journals = data.journals;
  state.vectors = vectors;
  for (const j of data.journals) j.text = fold([j.name, j.publisher, ...j.issn, ...j.topics, ...j.areas].join(' '));
  fillSelect('area', count(data.journals.flatMap((j) => j.areas)));
  fillSelect('publisher', count(data.journals.map((j) => j.publisher).filter(Boolean)).filter(([, n]) => n > 1));
  state.topicNames = new Map(data.journals.flatMap((j) => j.topics).map((t) => [fold(t), t]));
  $('topicNames').append(...[...state.topicNames.values()].sort().map((t) => el('option', { value: t })));
  $('journalNames').append(...data.journals.map((j) => el('option', { value: j.name })));
  $('datasetNote').textContent = `${data.journals.length} journals, updated ${data.updated}. Article data and open metrics: OpenAlex. Check the aims and scope of a journal before you submit.`;
  render();
})();
ready.catch((err) => {
  $('status').textContent = `The journals could not be loaded. ${err.message}`;
  $('status').classList.add('error');
});

let extractor;
function loadModel() {
  extractor ??= (async () => {
    const { pipeline } = await import(TRANSFORMERS);
    return pipeline('feature-extraction', MODEL.name, {
      dtype: MODEL.dtype,
      progress_callback: (p) => {
        if (p.status === 'progress' && p.file?.endsWith('.onnx') && p.total) {
          const bar = $('modelProgress');
          if (bar.hidden) say('Downloading the language model, only this first time…');
          bar.hidden = false;
          bar.value = p.loaded / p.total;
        }
      },
    });
  })();
  extractor.catch(() => { extractor = null; }); // so it can be tried again
  return extractor;
}

// ---------- PDF ----------

// The title is the text in the largest letters of the first page, and the
// abstract what comes between "Abstract" and the keywords or the introduction.
async function readPdf(file) {
  const pdfjs = await import(`${PDFJS}pdf.min.mjs`);
  pdfjs.GlobalWorkerOptions.workerSrc = `${PDFJS}pdf.worker.min.mjs`;
  const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  let text = '';
  let title = '';
  for (let n = 1; n <= Math.min(3, pdf.numPages); n++) {
    const { items } = await (await pdf.getPage(n)).getTextContent();
    if (n === 1) {
      const size = (i) => Math.round(Math.hypot(i.transform[2], i.transform[3]) * 2) / 2;
      const bySize = new Map();
      // Rotated text is a stamp in the margin, such as arXiv's.
      for (const i of items) if (i.str.trim() && Math.abs(i.transform[1]) < 0.1) bySize.set(size(i), `${bySize.get(size(i)) ?? ''} ${i.str.trim()}`.trim());
      title = [...bySize].sort((a, b) => b[0] - a[0]).map(([, t]) => t).find((t) => t.length > 15 && t.length < 300) ?? '';
    }
    text += items.map((i) => i.str + (i.hasEOL ? '\n' : '')).join('') + '\n';
  }
  await pdf.destroy();
  const flat = text.replace(/(\p{Ll})-\n(\p{Ll})/gu, '$1$2').replace(/\s+/g, ' ');
  const start = flat.match(/\b(?:abstract|a\s?b\s?s\s?t\s?r\s?a\s?c\s?t|summary)\b\s*[:.—–-]*\s*/i);
  let abstract = '';
  if (start) {
    const rest = flat.slice(start.index + start[0].length);
    const end = rest.slice(150).search(/\b(?:key\s?words|index terms|ccs concepts)\b|\b(?:1|I)?\.?\s*(?:Introduction|INTRODUCTION|I NTRODUCTION)\b/i);
    abstract = rest.slice(0, end < 0 ? 1500 : end + 150).trim();
  }
  return { title, abstract };
}

async function usePdf(file) {
  const status = $('fileStatus');
  status.classList.remove('error');
  status.textContent = `Reading ${file.name}…`;
  try {
    const { title, abstract } = await readPdf(file);
    if (title) $('title').value = title;
    if (abstract) $('abstract').value = abstract;
    const missing = [!title && 'title', !abstract && 'abstract'].filter(Boolean).join(' and the ');
    status.textContent = missing ? `The ${missing} could not be found in the PDF: paste it below.` : 'Check that the title and abstract are right.';
  } catch (err) {
    status.classList.add('error');
    status.textContent = `The PDF could not be read (${err.message}). Paste the title and abstract instead.`;
  }
}

$('fileInput').addEventListener('change', (e) => {
  if (e.target.files[0]) usePdf(e.target.files[0]);
  e.target.value = '';
});
for (const type of ['dragover', 'dragleave', 'drop']) {
  $('drop').addEventListener(type, (e) => {
    e.preventDefault();
    $('drop').classList.toggle('over', type === 'dragover');
    if (type === 'drop' && e.dataTransfer.files[0]) usePdf(e.dataTransfer.files[0]);
  });
}

// ---------- Matching ----------

$('paperForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const title = $('title').value.trim();
  const abstract = $('abstract').value.trim();
  if (title.length + abstract.length < 30) return say('Paste the abstract of the paper, or at least write its title.', true);
  $('matchBtn').disabled = true;
  try {
    await ready;
    say('Preparing the language model…');
    const model = await loadModel();
    $('modelProgress').hidden = true;
    say('Reading your paper…');
    const { data } = await model(paperText(title, abstract), EMBED_OPTIONS);
    const ranking = rank(data, state.journals, state.vectors);
    // Similarities have no meaning on their own: show them between those of an
    // average journal and the closest one.
    const top = ranking[0].score;
    const middle = ranking[ranking.length >> 1].score;
    state.fits = new Map(ranking.map((r) => [r.journal.id, {
      score: r.score, themes: r.themes,
      fit: Math.max(0, Math.round((100 * (r.score - middle)) / (top - middle || 1))),
    }]));
    say(abstract ? '' : 'Only the title was used: with the abstract the result is more reliable.');
    $('sort').value = 'fit';
    update();
  } catch (err) {
    say(`The paper could not be matched: ${err.message}`, true);
  } finally {
    $('modelProgress').hidden = true;
    $('matchBtn').disabled = false;
  }
});

$('clearPaper').addEventListener('click', () => {
  state.fits = null;
  for (const id of ['title', 'abstract']) $(id).value = '';
  $('fileStatus').textContent = '';
  say('');
  update();
});

// ---------- Filters and order ----------

const metricsOf = (j) => state.jcr?.metrics[j.id];
// Its [category, quartile, position] in the chosen category, or in its best one.
function rankOf(j) {
  const category = $('category').value;
  const ranks = metricsOf(j)?.ranks;
  return category ? ranks?.find((r) => r[0] === category) : bestRank(ranks);
}

// Without any index ticked, journals of all of them are listed.
const indexBoxes = () => [...$('indexes').querySelectorAll('input')];
const chosenIndexes = () => indexBoxes().filter((box) => box.checked).map((box) => box.value);

function showChosenIndexes() {
  $('indexesChosen').textContent = chosenIndexes().join(', ') || 'Any';
}

function filterJournals() {
  const words = fold($('search').value).split(/\s+/).filter(Boolean);
  const [area, publisher, access, category] = ['area', 'publisher', 'access', 'category'].map((id) => $(id).value);
  const quartile = Number($('quartile').value);
  const indexes = chosenIndexes();
  return state.journals.filter((j) => {
    if (state.excluded.has(j.id)) return false;
    if (!words.every((w) => j.text.includes(w))) return false;
    if (![...state.topics].every((t) => j.topics.includes(t))) return false;
    if (area && !j.areas.includes(area)) return false;
    if (publisher && j.publisher !== publisher) return false;
    if (access !== 'any' && j.oa !== (access === 'open')) return false;
    if (indexes.length && !indexes.some((x) => metricsOf(j)?.index?.includes(x))) return false;
    if (state.jcr && (category || quartile < 4)) {
      const r = rankOf(j);
      if (!r || Number(r[1][1]) > quartile) return false;
    }
    return true;
  });
}

// What each order compares, the lowest first. Journals without the value go last.
const ORDER = {
  fit: (j) => -state.fits.get(j.id).score,
  // Topics are listed from most to least published.
  topic: (j) => [...state.topics].reduce((sum, t) => sum + j.topics.indexOf(t), 0),
  citedness: (j) => (j.citedness == null ? null : -j.citedness),
  rank: (j) => { const r = rankOf(j); return r ? share(r[2]) : null; },
  jif: (j) => { const jif = metricsOf(j)?.jif; return jif == null ? null : -jif; },
  name: () => 0,
};

function sortJournals(list, by) {
  const keys = new Map(list.map((j) => [j, ORDER[by](j) ?? Infinity]));
  return list.sort((a, b) => {
    const [x, y] = [keys.get(a), keys.get(b)];
    return x === y ? a.name.localeCompare(b.name) : x < y ? -1 : 1;
  });
}

// ---------- List ----------

function topicTags(j) {
  const tag = (t) => {
    const button = el('button', { type: 'button', textContent: t, ariaPressed: String(state.topics.has(t)) });
    button.addEventListener('click', () => toggleTopic(t));
    return el('li', {}, button);
  };
  const list = el('ul', { className: 'tags', ariaLabel: 'Topics' }, ...j.topics.slice(0, 4).map(tag));
  const rest = j.topics.slice(4);
  if (rest.some((t) => state.topics.has(t))) list.append(...rest.map(tag));
  else if (rest.length) {
    const more = el('button', { type: 'button', className: 'more', textContent: `${rest.length} more topics` });
    more.addEventListener('click', () => more.parentNode.replaceWith(...rest.map(tag)));
    list.append(el('li', {}, more));
  }
  return list;
}

// Downloaded only when somebody opens them.
function closestArticles(j, { themes }) {
  const list = el('ul');
  const details = el('details', {}, el('summary', { textContent: 'Articles from its themes closest to your paper' }), list);
  details.addEventListener('toggle', async () => {
    try {
      const { themes: examples } = await load(`details/${j.id}.json`);
      list.replaceChildren(...themes.slice(0, 3).flatMap((t) => examples[t] ?? []).slice(0, 4).map(article));
    } catch {
      list.replaceChildren(el('li', { textContent: 'The articles could not be loaded.' }));
    }
  }, { once: true });
  return details;
}

function item(j, position) {
  const facts = el('p', { className: 'facts' });
  const m = metricsOf(j);
  const r = rankOf(j);
  if (m) {
    for (const pill of indexPills(m)) facts.append(pill, ' ');
    facts.append(el('strong', { textContent: [r?.[1], m.jif != null && `JIF ${m.jif}`].filter(Boolean).join(' · ') || 'No JIF' }));
    if (r) facts.append(` (${r[2]} in ${titleCase(r[0])})`);
    facts.append(' · ');
  }
  facts.append([j.publisher, accessOf(j), j.citedness != null && `${j.citedness} citations per article (2 years)`].filter(Boolean).join(' · '));

  const match = state.fits?.get(j.id);
  const remove = el('button', { type: 'button', className: 'link', textContent: 'Ignore', ariaLabel: `Ignore ${j.name}` });
  remove.addEventListener('click', () => exclude(j));
  return el('li', {},
    el('span', { className: 'position', textContent: position }),
    el('div', { className: 'journal' },
      el('h3', {}, el('a', { href: `journal.html?id=${j.id}`, textContent: j.name })),
      facts,
      el('p', { className: 'facts', textContent: `${j.areas.join(' · ')} · ISSN ${j.issn.join(', ')}` }),
      topicTags(j),
      match ? closestArticles(j, match) : null),
    el('div', { className: 'fit' },
      match ? el('span', { textContent: `Fit ${match.fit}` }) : null,
      match ? el('meter', { min: 0, max: 100, value: match.fit, title: '100 is the closest journal to this paper, and 0 an average one' }) : null,
      remove));
}

function render() {
  let list = filterJournals();
  const total = list.length;
  const closest = state.fits ? Number($('closest').value) : 0;
  if (closest) list = sortJournals(list, 'fit').slice(0, closest);
  list = sortJournals(list, $('sort').value);
  $('list').replaceChildren(...list.slice(0, state.shown).map((j, i) => item(j, i + 1)));
  $('moreBtn').hidden = list.length <= state.shown;
  $('status').textContent = !total ? 'No journal passes the filters.'
    : list.length < total ? `The ${list.length} closest of ${total} journals`
      : `${total} ${total === 1 ? 'journal' : 'journals'}`;
}

// After any change: only offers the orders that make sense, and starts at the top.
function update() {
  const have = { paper: !!state.fits, jcr: !!state.jcr, topic: state.topics.size > 0 };
  for (const option of $('sort').options) {
    if (option.dataset.needs) option.hidden = option.disabled = !have[option.dataset.needs];
  }
  if ($('sort').selectedOptions[0]?.disabled ?? true) $('sort').value = have.paper ? 'fit' : 'citedness';
  $('closestLabel').hidden = $('clearPaper').hidden = !have.paper;
  state.shown = PAGE;
  if (state.journals.length) render();
}

$('moreBtn').addEventListener('click', () => { state.shown += PAGE; render(); });
for (const id of ['area', 'publisher', 'access', 'quartile', 'category', 'indexes', 'sort', 'closest']) $(id).addEventListener('change', update);
$('search').addEventListener('input', update);
// The indexes that count for somebody do not change from one visit to the next.
$('indexes').addEventListener('change', () => {
  localStorage.setItem(INDEX_KEY, chosenIndexes().join());
  showChosenIndexes();
});
// The list closes like that of a select: with a click outside, Escape or on leaving it.
const indexList = $('indexes').querySelector('details');
document.addEventListener('click', (e) => { if (!indexList.contains(e.target)) indexList.open = false; });
indexList.addEventListener('focusout', (e) => { if (e.relatedTarget && !indexList.contains(e.relatedTarget)) indexList.open = false; });
indexList.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !indexList.open) return;
  indexList.open = false;
  indexList.querySelector('summary').focus();
});
$('resetBtn').addEventListener('click', () => {
  for (const id of ['search', 'area', 'publisher', 'category']) $(id).value = '';
  $('access').value = 'any';
  $('quartile').value = '4';
  for (const box of indexBoxes()) box.checked = false;
  showChosenIndexes();
  localStorage.removeItem(INDEX_KEY);
  state.topics.clear();
  state.excluded.clear();
  renderChips();
  update();
});

// ---------- Topics chosen and journals ignored ----------

function toggleTopic(topic) {
  if (!state.topics.delete(topic)) state.topics.add(topic);
  renderChips();
  update();
}

function exclude(journal) {
  state.excluded.add(journal.id);
  renderChips();
  render(); // stays where it was in the list
}

function renderChips() {
  const chip = (text, label, remove) => {
    const button = el('button', { type: 'button', textContent: `${text} ×`, ariaLabel: label });
    button.addEventListener('click', remove);
    return el('li', {}, button);
  };
  $('topics').replaceChildren(...[...state.topics].map((t) => chip(t, `Remove the topic ${t}`, () => toggleTopic(t))));
  $('excluded').replaceChildren(...state.journals.filter((j) => state.excluded.has(j.id)).map((j) =>
    chip(j.name, `Bring back ${j.name}`, () => { state.excluded.delete(j.id); renderChips(); render(); })));
}

$('topicInput').addEventListener('change', (e) => {
  const topic = state.topicNames?.get(fold(e.target.value.trim()));
  if (!topic) return;
  e.target.value = '';
  if (!state.topics.has(topic)) toggleTopic(topic);
});

$('excludeInput').addEventListener('change', (e) => {
  const name = fold(e.target.value.trim());
  const journal = state.journals.find((j) => fold(j.name) === name);
  if (!journal) return;
  e.target.value = '';
  exclude(journal);
});

// ---------- JCR metrics ----------

setupJcr((jcr) => {
  state.jcr = jcr;
  document.querySelector('.jcr-only').hidden = !jcr;
  $('jcrRemove').hidden = !jcr;
  $('jcrStatus').textContent = jcr
    ? `Journal Citation Reports ${jcr.year} (Clarivate), saved in this browser only.`
    : 'Upload a data file with metrics for richer journal information';
  fillSelect('category', count(Object.values(jcr?.metrics ?? {}).flatMap((m) => m.ranks.map((r) => r[0]))), titleCase);
  // Files made before the index was added do not have it.
  const saved = (localStorage.getItem(INDEX_KEY) ?? '').split(',');
  const times = new Map(count(Object.values(jcr?.metrics ?? {}).flatMap((m) => m.index ?? [])));
  $('indexes').hidden = !times.size;
  $('indexOptions').replaceChildren(...Object.entries(INDEXES).filter(([x]) => times.has(x)).map(([x, name]) =>
    el('label', { title: name }, el('input', { type: 'checkbox', value: x, checked: saved.includes(x) }), ` ${x === 'ESCI' ? 'ESCI, emerging' : x} (${times.get(x)})`)));
  showChosenIndexes();
  if (!jcr) $('quartile').value = '4';
  update();
});

// journal.html links here with ?topic=…
ready.then(() => {
  const params = new URLSearchParams(location.search);
  const topic = state.topicNames.get(fold(params.get('topic') ?? ''));
  if (topic) toggleTopic(topic);
}).catch(() => {});
