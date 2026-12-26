// The page of a journal: open data from data/details/ and, when the JCR file is
// loaded in this browser, its Clarivate indicators.
import { bars, columns, lines } from './charts.js';
import { $, accessOf, article, bestRank, el, indexPills, isEmerging, httpUrl, link, load, setupJcr, share, titleCase } from './common.js';

const id = new URLSearchParams(location.search).get('id') ?? '';
const THIS_YEAR = new Date().getFullYear();
let journal = null;
let jcr = null;

const number = (v, digits = 0) => v.toLocaleString('en', { maximumFractionDigits: digits });
const signed = (v) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${number(Math.abs(v), 1)}`;
const region = (code) => { try { return new Intl.DisplayNames('en', { type: 'region' }).of(code); } catch { return code; } };

const section = (title, note, ...children) => el('section', { className: 'block' },
  el('h2', { textContent: title }), note ? el('p', { className: 'hint', textContent: note }) : null, ...children);
const columnsOf = (...children) => el('div', { className: 'two' }, ...children);
const tile = (label, value, detail) => el('li', {}, el('span', { textContent: label }), el('strong', { textContent: value }), detail ? el('small', { textContent: detail }) : null);

// ---------- Header ----------

const LISTS = {
  ccf: ['China Computer Federation', { a: 'A', b: 'B', c: 'C' }],
  abdc: ['ABDC (business, Australia)', { 'a-star': 'A*', a: 'A', b: 'B', c: 'C' }],
  jufo: ['JUFO (Finland)', { 1: 'level 1', 2: 'level 2', 3: 'level 3' }],
  norway: ['Norwegian register', { 1: 'level 1', 2: 'level 2' }],
};

function lists(j) {
  const out = [];
  for (const [key, [name, levels]] of Object.entries(LISTS)) {
    const level = j.lists.find((l) => l.startsWith(`${key}-`))?.slice(key.length + 1);
    if (levels[level]) out.push(`${name}: ${levels[level]}`);
  }
  if (j.doaj) out.push('DOAJ');
  if (j.lists.includes('medline')) out.push('MEDLINE');
  return out;
}

function renderHead(j) {
  document.title = `${j.name} · MIProSoft tools`;
  const url = httpUrl(j.url);
  const facts = [accessOf(j), j.publisher, j.country && region(j.country), j.since && `since ${j.since}`, `ISSN ${j.issn.join(', ')}`].filter(Boolean);
  const other = lists(j);
  $('head').replaceChildren(...[
    el('div', { className: 'journal-head' },
      el('div', {},
        el('h1', { textContent: j.name }),
        el('p', { className: 'lead', textContent: facts.join(' · ') })),
      url ? Object.assign(link(url, 'Journal website'), { className: 'button' }) : null),
    j.societies.length ? el('p', { className: 'facts', textContent: `Society: ${j.societies.join(', ')}` }) : null,
    other.length ? el('p', { className: 'facts' }, el('strong', { textContent: 'Also ranked or indexed in: ' }), other.join(' · ')) : null,
  ].filter(Boolean));
}

// ---------- JCR ----------

const WARNINGS = {
  suppressed: 'Clarivate suppressed its impact factor in the last JCR, usually because of anomalous citations.',
  onHold: 'It was on hold in the last JCR while Clarivate reviewed it.',
  delisted: 'It has been removed from the Web of Science Core Collection.',
};

function jcrBlock(m) {
  const years = Object.keys(m.history ?? {}).map(Number).sort((a, b) => a - b);
  const more = m.more ?? {};
  const parts = [];

  if (years.length > 1) {
    const from = years[0];
    const xs = Array.from({ length: jcr.year - from + 1 }, (_, i) => from + i);
    const jif = lines({ title: 'Impact factor', xs, format: (v) => number(v, 1), series: [{ name: 'JIF', values: xs.map((y) => m.history[y]?.[0] ?? null) }] });

    // How high it is in each category: 100 would be the first journal.
    const byCategory = new Map();
    xs.forEach((y, i) => {
      for (const [c, quartile, rank] of m.history[y]?.[1] ?? []) {
        if (!byCategory.has(c)) byCategory.set(c, { name: titleCase(jcr.categories[c]), values: xs.map(() => null), label: xs.map(() => 'no data') });
        const serie = byCategory.get(c);
        serie.values[i] = 100 * (1 - share(rank) + 0.5 / Number(rank.split('/')[1]));
        serie.label[i] = `${quartile} (${rank})`;
      }
    });
    const last = (s) => s.values.findLast((v) => v != null) ?? 0;
    const series = [...byCategory.values()].sort((a, b) => (b.values.at(-1) != null) - (a.values.at(-1) != null) || last(b) - last(a)).slice(0, 4);
    parts.push(columnsOf(jif, series.length ? lines({
      title: series.length > 1 ? 'Position in its categories' : `Position in ${series[0].name}`, note: 'Higher is better. The table has the exact positions.', xs, series, quartiles: true, format: (v) => number(v),
    }) : null));
  } else if (!m.history) {
    parts.push(el('p', { className: 'notice', textContent: 'The JCR file in this browser is an old one, without the evolution by year. Ask for the new jcr-metrics.json and load it from the journal explorer.' }));
  }

  const rows = [
    ['Impact factor without self-citations', more.noSelf != null && `${more.noSelf}${m.jif ? ` (${number(Math.max(0, 100 * (1 - more.noSelf / m.jif)))}% self-citations)` : ''}`],
    ['5-year impact factor', more.jif5],
    ['Journal Citation Indicator', more.jci != null && `${more.jci} (1 is the average of its field)`],
    ['Immediacy index', more.immediacy],
    ['Article influence score', more.influence],
    ['Normalised Eigenfactor', more.eigenfactor != null && number(more.eigenfactor, 2)],
    ['Citations received in the year', more.cites != null && number(more.cites)],
    ['Articles and reviews in the year', more.items != null && number(more.items)],
    ['Gold open access, last 3 years', more.gold != null && `${more.gold}%`],
    ['Half of the citations it receives are to articles of the last', more.cited != null && `${more.cited} years`],
  ].filter(([, v]) => v != null && v !== false);
  const position = el('table', {}, el('thead', {}, el('tr', {}, ...['Category', 'By impact factor', 'By JCI'].map((t) => el('th', { textContent: t })))),
    el('tbody', {}, ...m.ranks.map(([c, q, r]) => {
      const j = more.jciRanks?.find((x) => x[0] === c);
      return el('tr', {}, el('th', { textContent: titleCase(c) }), el('td', { textContent: `${q} (${r})` }), el('td', { textContent: j ? `${j[1]} (${j[2]})` : '–' }));
    })));
  parts.push(columnsOf(
    el('div', { className: 'table' }, el('h3', { textContent: `Positions in ${jcr.year}` }), position),
    rows.length ? el('div', { className: 'table' }, el('h3', { textContent: `Other indicators in ${jcr.year}` }), el('table', {}, el('tbody', {}, ...rows.map(([k, v]) => el('tr', {}, el('th', { textContent: k }), el('td', { textContent: v })))))) : null));
  return section('Impact', `Journal Citation Reports ${jcr.year} (Clarivate).`, ...parts);
}

// ---------- Page ----------

function tiles(j, m) {
  const out = [];
  if (m) {
    const before = m.history?.[jcr.year - 1]?.[0];
    const best = bestRank(m.ranks);
    if (m.index?.length) out.push(tile('Index', isEmerging(m) ? 'ESCI' : m.index.join(', '), isEmerging(m) ? 'Emerging: does not count for accreditations' : 'Web of Science'));
    out.push(tile(`Impact factor ${jcr.year}`, m.jif ?? 'None', m.jif != null && before != null ? `${signed(m.jif - before)} since ${jcr.year - 1}` : ''));
    if (best) out.push(tile('Best quartile', best[1], `${best[2]} in ${titleCase(best[0])}`));
  }
  if (j.citedness != null) out.push(tile('Citations per article', number(j.citedness, 1), 'OpenAlex, 2 years'));
  if (j.hIndex != null) out.push(tile('h-index', number(j.hIndex), 'OpenAlex, all years'));
  const year = j.years.find(([y]) => y === THIS_YEAR - 1);
  if (year) out.push(tile(`Published in ${year[0]}`, number(year[1]), 'documents of any type'));
  return el('ul', { className: 'tiles' }, ...out);
}

function activity(j) {
  const first = Math.max(THIS_YEAR - 10, j.years[0]?.[0] ?? THIS_YEAR);
  const years = j.years.filter(([y]) => y >= first && y <= THIS_YEAR);
  if (years.length < 2) return null;
  const xs = years.map(([y]) => y);
  return section('Activity', `Open data from OpenAlex. ${THIS_YEAR} is still incomplete.`,
    columnsOf(
      columns({ title: 'Documents published', note: 'Includes editorials and the like.', xs, series: [
        { name: 'Open access', values: years.map((y) => y[2]) },
        { name: 'Closed', values: years.map((y) => Math.max(0, y[1] - y[2])) },
      ] }),
      columns({ title: 'Citations received', note: 'By all its articles, in each year.', xs, series: [{ name: 'Citations', values: years.map((y) => y[3]) }] })));
}

function content(j) {
  const topics = j.topics.map((t, i) => {
    const a = el('a', { href: `./?topic=${encodeURIComponent(t)}`, textContent: t, title: 'See the journals on this topic' });
    return [a, j.topicCounts[i]];
  });
  const p = j.profile;
  return section('What it publishes', '',
    columnsOf(
      el('div', {}, el('h3', { textContent: 'Topics' }), el('p', { className: 'hint', textContent: 'Articles of all years. Click one to see the journals that share it.' }), bars(topics)),
      el('div', {},
        p?.keywords.length ? el('div', {}, el('h3', { textContent: `Keywords since ${p.from}` }), el('ul', { className: 'words' }, ...p.keywords.map(([k, n]) => el('li', {}, k, el('span', { textContent: ` ${n}` }))))) : null,
        el('h3', { textContent: 'Typical recent articles, one per theme' }),
        el('ul', { className: 'articles' }, ...j.themes.map((t) => t[0]).filter(Boolean).map(article)))),
    p?.cited.length ? el('div', {}, el('h3', { textContent: `Most cited since ${p.from}` }),
      el('ol', { className: 'articles' }, ...p.cited.map(([title, doi, year, n]) => {
        const li = article([title, doi, year]);
        li.append(el('span', { className: 'hint', textContent: ` ${number(n)} citations` }));
        return li;
      }))) : null);
}

function authors({ profile: p }) {
  if (!p?.countries.length) return null;
  return section('Who publishes in it', `Articles and reviews since ${p.from} (${number(p.articles)}). An article counts once for each country or institution of its authors.`,
    columnsOf(
      el('div', {}, el('h3', { textContent: 'Countries' }), bars(p.countries)),
      el('div', {}, el('h3', { textContent: 'Institutions' }), bars(p.institutions))));
}

function similar(j) {
  return section('Similar journals', 'Those whose recent articles are closest to the ones of this journal.',
    el('ul', { className: 'similar' }, ...j.similar.map(([other, name]) => {
      const m = jcr?.metrics[other];
      const best = bestRank(m?.ranks);
      const detail = [best?.[1], m?.jif != null && `JIF ${m.jif}`].filter(Boolean).join(' · ');
      return el('li', {}, el('a', { href: `journal.html?id=${other}`, textContent: name }), detail ? el('span', { textContent: detail }) : null, el('div', {}, ...indexPills(m).flatMap((pill) => [pill, ' '])));
    })));
}

function render() {
  if (!journal) return;
  const m = jcr?.metrics[journal.id];
  const emerging = isEmerging(m) ? [el('p', { className: 'notice warning', textContent: '⚠ Emerging journal: it is in the Emerging Sources Citation Index (ESCI). It has an impact factor and quartiles, but does not count for accreditations.' })] : [];
  const warnings = (m?.more?.warnings ?? []).map((w) => el('p', { className: 'notice warning', textContent: `⚠ ${WARNINGS[w]}` }));
  $('body').replaceChildren(...[
    ...emerging, ...warnings, tiles(journal, m), m && jcrBlock(m), activity(journal), content(journal), authors(journal), similar(journal),
    el('p', { className: 'hint', textContent: `Open data: OpenAlex, updated ${journal.updated}. Check the aims and scope on the journal's website before you submit.` }),
  ].filter(Boolean));
}

setupJcr((value) => { jcr = value; render(); });

try {
  if (!/^S\d+$/.test(id)) throw new Error('no journal in the address');
  journal = await load(`details/${id}.json`);
  renderHead(journal);
  render();
} catch (err) {
  $('head').replaceChildren(el('h1', { textContent: 'Journal not found' }), el('p', { className: 'lead' }, `It could not be loaded (${err.message}). `, el('a', { href: './', textContent: 'Go to the journal explorer' })));
}
