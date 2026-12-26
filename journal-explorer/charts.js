// Small SVG charts for the page of a journal: columns and lines by year. Each one
// has a tooltip, a table with the same numbers, and adapts to its width.
import { el } from './common.js';

const NS = 'http://www.w3.org/2000/svg';
const H = 220, TOP = 14, BOTTOM = 24, LEFT = 44;

function svg(tag, attrs = {}, text) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text != null) node.textContent = text;
  return node;
}

// Round numbers for the axis: about four steps up to at least `max`.
function ticks(max) {
  const raw = (max || 1) / 4;
  const unit = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * unit).find((s) => s >= raw);
  const out = [];
  for (let v = 0; v < max + step * 0.999; v += step) out.push(+v.toPrecision(6));
  return out;
}
const axisNumber = (v) => (v >= 10000 ? `${+(v / 1000).toFixed(1)}K` : v.toLocaleString('en'));

const slot = (i) => `var(--series-${i + 1})`;

function figure({ title, note, xs, series, format, draw, right }) {
  const plot = el('div', { className: 'plot' });
  const tip = el('div', { className: 'tip', hidden: true });
  plot.append(tip);
  const table = el('table', {},
    el('thead', {}, el('tr', {}, el('th', { textContent: 'Year' }), ...series.map((s) => el('th', { textContent: s.name })))),
    el('tbody', {}, ...xs.map((x, i) => el('tr', {}, el('th', { textContent: x }), ...series.map((s) => el('td', { textContent: s.label?.[i] ?? (s.values[i] == null ? '–' : format(s.values[i])) }))))));
  const root = el('figure', { className: 'chart' },
    el('figcaption', {}, el('strong', { textContent: title }), note ? el('span', { textContent: note }) : null),
    series.length > 1 ? el('ul', { className: 'legend' }, ...series.map((s, i) => {
      const key = el('i');
      key.style.background = slot(i);
      return el('li', {}, key, s.name);
    })) : null,
    plot,
    el('details', {}, el('summary', { textContent: 'Show as a table' }), el('div', { className: 'table' }, table)));

  function render(width) {
    plot.querySelector('svg')?.remove();
    const inner = width - LEFT - right;
    const s = svg('svg', { width, height: H, role: 'img', 'aria-label': `${title}. The same numbers are in the table below.` });
    const band = inner / xs.length;
    const x = (i) => LEFT + band * (i + 0.5);
    const mark = draw(s, { x, band, width, y0: H - BOTTOM, height: H - TOP - BOTTOM, left: LEFT, right: width - right });
    // Year labels, skipping some when they do not fit.
    const every = Math.ceil(38 / band);
    xs.forEach((year, i) => {
      if ((xs.length - 1 - i) % every === 0) s.append(svg('text', { x: x(i), y: H - 6, 'text-anchor': 'middle' }, year));
    });
    const show = (i) => {
      tip.replaceChildren(el('strong', { textContent: xs[i] }), ...series.map((serie, n) => {
        const key = el('i');
        key.style.background = slot(n);
        return el('div', {}, series.length > 1 ? key : null, `${series.length > 1 ? `${serie.name}: ` : ''}${serie.label?.[i] ?? (serie.values[i] == null ? 'no data' : format(serie.values[i]))}`);
      }));
      tip.hidden = false;
      const left = x(i) + 12;
      tip.style.left = `${left + tip.offsetWidth > width ? Math.max(0, x(i) - 12 - tip.offsetWidth) : left}px`;
      mark(i);
    };
    s.addEventListener('pointermove', (e) => {
      const i = Math.floor((e.clientX - s.getBoundingClientRect().left - LEFT) / band);
      if (i >= 0 && i < xs.length) show(i);
    });
    s.addEventListener('pointerleave', () => { tip.hidden = true; mark(null); });
    plot.append(s);
  }
  let last = 0;
  new ResizeObserver(([entry]) => {
    const width = Math.round(entry.contentRect.width);
    if (width > 0 && width !== last) render((last = width));
  }).observe(plot);
  return root;
}

function axis(s, { left, right, y0, height }, steps, max, label) {
  for (const t of steps) {
    const y = y0 - (t / max) * height;
    s.append(svg('line', { x1: left, x2: right, y1: y, y2: y, class: t ? 'grid' : 'base' }));
    s.append(svg('text', { x: left - 8, y: y + 4, 'text-anchor': 'end' }, label(t)));
  }
}

// One column per year; with two or more series they are stacked.
export function columns({ title, note, xs, series, format = (v) => v.toLocaleString('en') }) {
  const totals = xs.map((_, i) => series.reduce((sum, s) => sum + (s.values[i] ?? 0), 0));
  const steps = ticks(Math.max(...totals));
  const max = steps.at(-1);
  return figure({ title, note, xs, series, format, right: 8, draw(s, box) {
    axis(s, box, steps, max, axisNumber);
    const w = Math.min(24, box.band * 0.65);
    const groups = xs.map((_, i) => {
      const g = svg('g');
      let base = box.y0;
      const filled = series.map((serie, n) => [n, ((serie.values[i] ?? 0) / max) * box.height]).filter(([, h]) => h > 0);
      filled.forEach(([n, full], at) => {
        const h = Math.max(1, full - (at ? 2 : 0)); // 2px between stacked parts
        const bottom = base - (at ? 2 : 0);
        const r = at === filled.length - 1 ? Math.min(4, h) : 0;
        const x = box.x(i) - w / 2;
        g.append(svg('path', { fill: slot(n), d: `M${x},${bottom}v${-(h - r)}q0,${-r} ${r},${-r}h${w - 2 * r}q${r},0 ${r},${r}v${h - r}z` }));
        base -= full;
      });
      s.append(g);
      return g;
    });
    return (active) => groups.forEach((g, i) => g.setAttribute('opacity', active == null || i === active ? 1 : 0.45));
  } });
}

// Lines by year. With `quartiles`, the axis goes from 0 to 100 and shows Q1 to Q4.
export function lines({ title, note, xs, series, format, quartiles }) {
  const steps = quartiles ? [0, 25, 50, 75, 100] : ticks(Math.max(...series.flatMap((s) => s.values.filter((v) => v != null))));
  const max = steps.at(-1);
  return figure({ title, note, xs, series, format, right: series.length > 1 ? 14 : 44, draw(s, box) {
    axis(s, box, steps, max, quartiles ? () => '' : axisNumber);
    if (quartiles) {
      ['Q4', 'Q3', 'Q2', 'Q1'].forEach((q, i) => s.append(svg('text', { x: box.left - 8, y: box.y0 - ((i + 0.5) / 4) * box.height + 4, 'text-anchor': 'end' }, q)));
    }
    const y = (v) => box.y0 - (v / max) * box.height;
    const cross = svg('line', { y1: box.y0 - box.height, y2: box.y0, class: 'cross', visibility: 'hidden' });
    s.append(cross);
    const dots = series.map((serie, n) => {
      let d = '';
      serie.values.forEach((v, i) => { if (v != null) d += `${serie.values[i - 1] == null ? 'M' : 'L'}${box.x(i)},${y(v)}`; });
      s.append(svg('path', { d, class: 'line', stroke: slot(n) }));
      return serie.values.map((v, i) => {
        if (v == null) return null;
        const dot = svg('circle', { cx: box.x(i), cy: y(v), r: 4, fill: slot(n), class: 'dot' });
        s.append(dot);
        return dot;
      });
    });
    if (series.length === 1) {
      const i = series[0].values.findLastIndex((v) => v != null);
      if (i >= 0) s.append(svg('text', { x: box.x(i) + 9, y: y(series[0].values[i]) + 4, class: 'value' }, series[0].label?.[i].split(' ')[0] ?? format(series[0].values[i])));
    }
    return (active) => {
      cross.setAttribute('visibility', active == null ? 'hidden' : 'visible');
      if (active != null) for (const k of ['x1', 'x2']) cross.setAttribute(k, box.x(active));
      for (const list of dots) list.forEach((dot, i) => dot?.setAttribute('r', i === active ? 6 : 4));
    };
  } });
}

// Names with a bar and their number: [[name, value]].
export function bars(rows, format = (v) => v.toLocaleString('en')) {
  const max = Math.max(...rows.map(([, v]) => v));
  return el('ul', { className: 'bars' }, ...rows.map(([name, value]) => {
    const bar = el('i');
    bar.style.width = `${(100 * value) / max}%`;
    return el('li', {}, el('span', {}, name), el('b', { textContent: format(value) }), el('div', {}, bar));
  }));
}
