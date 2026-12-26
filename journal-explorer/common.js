// Shared by the explorer (app.js) and the page of each journal (journal.js).

const JCR_KEY = 'journal-explorer-jcr';
const BANNER_KEY = 'journal-explorer-jcr-banner';

export const $ = (id) => document.getElementById(id);

// Elements are always filled as text: titles come from outside databases.
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c != null && c !== ''));
  return node;
}

export const link = (href, text) => el('a', { href, target: '_blank', rel: 'noopener', textContent: text });
export const httpUrl = (url) => (/^https?:\/\//.test(url ?? '') ? url : null);
export const article = ([title, doi, year]) => el('li', {}, doi ? link(`https://doi.org/${encodeURI(doi)}`, title) : title, ` (${year})`);
export const titleCase = (s) => s.toLowerCase().replace(/[a-z]+/g, (w, i) => (i && /^(and|of|the|in|for)$/.test(w) ? w : w[0].toUpperCase() + w.slice(1)));

export async function load(file, type = 'json') {
  const res = await fetch(`data/${file}`);
  if (!res.ok) throw new Error(`data/${file}: ${res.status}`);
  return res[type]();
}

export const accessOf = (j) => (j.oa ? 'Open access' : 'Subscription');

// "15/147" → 0.10: how far down the category it is.
export function share(position) {
  const [place, total] = position.split('/').map(Number);
  return place / total;
}
// Of [[category, quartile, position]], the one in which the journal is highest.
export const bestRank = (ranks = []) => ranks.reduce((best, r) => (!best || share(r[2]) < share(best[2]) ? r : best), undefined);

// The Web of Science indexes a journal can be in. Those in the emerging one have an
// impact factor and quartiles too, but do not count for accreditations.
export const INDEXES = {
  SCIE: 'Science Citation Index Expanded',
  SSCI: 'Social Sciences Citation Index',
  AHCI: 'Arts & Humanities Citation Index',
  ESCI: 'Emerging Sources Citation Index: it does not count for accreditations',
};
export const isEmerging = (metrics) => !!metrics?.index?.includes('ESCI');
export const indexPills = (metrics) => (metrics?.index ?? []).map((x) => el('span', {
  className: `pill ${x === 'ESCI' ? 'emerging' : ''}`, textContent: x === 'ESCI' ? 'Emerging (ESCI)' : x, title: INDEXES[x] ?? '',
}));

// ---------- JCR metrics: licensed, so never published with the page ----------

// Wires the banner and the controls to load the file jcr-metrics.json, and calls
// onChange with its contents, or null, now and every time it changes.
export function setupJcr(onChange) {
  const set = (jcr) => {
    $('jcrBanner').hidden = !!jcr || localStorage.getItem(BANNER_KEY) === 'dismissed';
    $('jcrError').textContent = '';
    onChange(jcr);
  };
  const use = async (file) => {
    let jcr;
    try {
      jcr = JSON.parse(await file.text());
    } catch { /* handled below */ }
    if (jcr?.type !== 'jcr-metrics') {
      $('jcrBanner').hidden = false;
      $('jcrError').textContent = `${file.name} is not the right file: choose jcr-metrics.json.`;
      return;
    }
    set(jcr);
    try {
      localStorage.setItem(JCR_KEY, JSON.stringify(jcr));
    } catch {
      $('jcrBanner').hidden = false;
      $('jcrError').textContent = 'The file is loaded, but this browser could not save it: you will have to load it again next time.';
    }
  };
  $('jcrInput').addEventListener('change', (e) => {
    if (e.target.files[0]) use(e.target.files[0]);
    e.target.value = '';
  });
  $('jcrLoad').addEventListener('click', () => $('jcrInput').click());
  for (const type of ['dragover', 'dragleave', 'drop']) {
    $('jcrBanner').addEventListener(type, (e) => {
      e.preventDefault();
      $('jcrBanner').classList.toggle('over', type === 'dragover');
      if (type === 'drop' && e.dataTransfer.files[0]) use(e.dataTransfer.files[0]);
    });
  }
  $('jcrDismiss').addEventListener('click', () => {
    localStorage.setItem(BANNER_KEY, 'dismissed');
    $('jcrBanner').hidden = true;
  });
  $('jcrRemove')?.addEventListener('click', () => {
    localStorage.removeItem(JCR_KEY);
    localStorage.removeItem(BANNER_KEY);
    set(null);
  });
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(JCR_KEY)); } catch { /* start without it */ }
  set(saved);
}
