/** ציור היד ההולוגרפית. אותו ציור משמש לסמן על המסך, לתצוגת המצלמה ולהדגמות בהדרכה. */

const BONES = [
  [0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [0, 17, 18, 19, 20], [5, 9, 13, 17],
];
const TIPS = [4, 8, 12, 16, 20];

/** @param points רשימת {x, y} בפיקסלים של הקנבס. */
export function drawHand(context, points, { closed = false, faint = false, width = 2 } = {}) {
  const color = closed ? '255, 255, 255' : '120, 232, 250';
  const strength = faint ? 0.35 : 1;
  context.save();
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.shadowColor = 'rgba(56, 189, 212, .9)';
  context.shadowBlur = faint ? 0 : 10;
  context.strokeStyle = `rgba(${color}, ${0.8 * strength})`;
  context.lineWidth = width;
  context.beginPath();
  for (const bone of BONES) bone.forEach((index, i) => context[i ? 'lineTo' : 'moveTo'](points[index].x, points[index].y));
  context.stroke();
  context.fillStyle = `rgba(${color}, ${0.95 * strength})`;
  context.beginPath();
  for (const tip of TIPS) {
    context.moveTo(points[tip].x + width * 1.6, points[tip].y);
    context.arc(points[tip].x, points[tip].y, width * 1.6, 0, Math.PI * 2);
  }
  context.fill();
  context.restore();
}

/** הסמן עצמו: הטבעת היא הנקודה שתופסת. */
export function drawAnchor(context, { x, y }, { closed = false, faint = false } = {}) {
  context.save();
  context.strokeStyle = `rgba(255, 255, 255, ${faint ? 0.3 : 0.95})`;
  context.lineWidth = 2;
  context.beginPath();
  context.arc(x, y, closed ? 5 : 10, 0, Math.PI * 2);
  context.stroke();
  if (closed) {
    context.fillStyle = `rgba(255, 255, 255, ${faint ? 0.3 : 1})`;
    context.fill();
  }
  context.restore();
}

/** מתאים את גודל הקנבס לפיקסלים של המסך ומחזיר אותו נקי. */
export function freshCanvas(canvas) {
  const ratio = Math.min(devicePixelRatio || 1, 2);
  const width = Math.round(canvas.clientWidth * ratio);
  const height = Math.round(canvas.clientHeight * ratio);
  if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
  const context = canvas.getContext('2d');
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  return context;
}
