import { $, h, svg } from './dom.js';
import { price, time } from './format.js';

const WIDTH = 120;
const HEIGHT = 32;
const PAD = 3;

function showTooltip(x, y, value, label) {
  const tooltip = $('tooltip');
  tooltip.replaceChildren(h('b', { class: 'num', dir: 'auto' }, value), h('span', null, label));
  tooltip.hidden = false;
  const box = tooltip.getBoundingClientRect();
  tooltip.style.left = `${Math.min(Math.max(8, x - box.width / 2), innerWidth - box.width - 8)}px`;
  tooltip.style.top = `${Math.max(8, y - box.height - 12)}px`;
}
const hideTooltip = () => {
  $('tooltip').hidden = true;
};

/**
 * קו המחיר של יום המסחר. הקו המקווקו הוא הסגירה הקודמת.
 * הציר האופקי הוא יום המסחר לפי זמן אמיתי: עד הסגירה הקו נגמר בשעה הנוכחית, והפסקה נראית כהפסקה.
 */
export function sparkline(quote, kind) {
  const { points, previousClose, dayEnd } = quote;
  if (points.length < 2) return h('span', { class: 'no-chart' }, 'אין גרף');
  const values = points.map((point) => point.price);
  const low = Math.min(...values, previousClose ?? Infinity);
  const high = Math.max(...values, previousClose ?? -Infinity);
  const from = points[0].time;
  const last = points.at(-1).time;
  const span = Math.max(last, dayEnd ?? 0) - from || 1;
  const x = (at) => ((at - from) / span) * WIDTH;
  const y = (value) => (high === low ? HEIGHT / 2 : HEIGHT - PAD - ((value - low) / (high - low)) * (HEIGHT - PAD * 2));
  const line = points.map((point, i) => `${i ? 'L' : 'M'}${x(point.time).toFixed(2)} ${y(point.price).toFixed(2)}`).join('');

  const cursor = svg('line', { class: 'cursor', y1: 0, y2: HEIGHT, x1: 0, x2: 0 });
  const chart = svg(
    'svg',
    { class: 'spark', viewBox: `0 0 ${WIDTH} ${HEIGHT}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' },
    svg('path', { class: 'area', d: `${line}L${x(last).toFixed(2)} ${HEIGHT}L0 ${HEIGHT}Z` }),
    ...(previousClose ? [svg('line', { class: 'base', x1: 0, x2: WIDTH, y1: y(previousClose), y2: y(previousClose) })] : []),
    svg('path', { class: 'line', d: line }),
    cursor,
  );
  chart.addEventListener('pointermove', (event) => {
    const box = chart.getBoundingClientRect();
    const at = from + ((event.clientX - box.left) / box.width) * span;
    const nearest = points.reduce((best, point) => (Math.abs(point.time - at) < Math.abs(best.time - at) ? point : best));
    cursor.setAttribute('x1', x(nearest.time));
    cursor.setAttribute('x2', x(nearest.time));
    chart.classList.add('hover');
    showTooltip(box.left + (x(nearest.time) / WIDTH) * box.width, box.top, price({ ...quote, price: nearest.price }, kind), time(nearest.time));
  });
  chart.addEventListener('pointerleave', () => {
    chart.classList.remove('hover');
    hideTooltip();
  });
  return chart;
}

/** טבעת של חלק מתוך שלם. */
export function ring(percent, label, detail) {
  const radius = 30;
  const length = 2 * Math.PI * radius;
  const known = percent !== null && percent !== undefined;
  return h(
    'div',
    { class: `ring${percent >= 90 ? ' high' : ''}` },
    svg(
      'svg',
      { viewBox: '0 0 72 72', 'aria-hidden': 'true' },
      svg('circle', { class: 'track', cx: 36, cy: 36, r: radius }),
      ...(known ? [svg('circle', { class: 'fill', cx: 36, cy: 36, r: radius, 'stroke-dasharray': `${(length * percent) / 100} ${length}`, transform: 'rotate(-90 36 36)' })] : []),
    ),
    h('b', { class: 'num', dir: 'ltr' }, known ? `${Math.round(percent)}%` : '—'),
    h('span', { class: 'ring-label' }, label),
    h('span', { class: 'ring-detail' }, known ? detail : 'אין נתון'),
  );
}
