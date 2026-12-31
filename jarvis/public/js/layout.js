/** חישובי הסידור על הלוח. בלי גישה לדף, כדי שאפשר יהיה לבדוק אותם לבד. */

export const MIN_SCALE = 0.6;
export const MAX_SCALE = 2.2;
const COLUMN = 340;
const MAX_COLUMNS = 6;

export const clamp = (value, low, high) => Math.min(Math.max(value, low), high);

export const columnsFor = (width) => clamp(Math.round(width / COLUMN), 1, MAX_COLUMNS);

/**
 * סידור אוטומטי: כל פאנל נכנס לעמודה הפנויה הגבוהה ביותר, מימין לשמאל.
 * @param items רשימה של {id, span, height}
 * @returns {columnWidth, places: Map(id → {x, y, width}), height}
 */
export function arrange(items, { width, gap }) {
  const columns = columnsFor(width);
  const columnWidth = (width - gap * (columns - 1)) / columns;
  const bottoms = new Array(columns).fill(0);
  const places = new Map();
  for (const { id, span, height } of items) {
    const size = Math.min(span, columns);
    let best = 0;
    let top = Infinity;
    for (let start = 0; start + size <= columns; start += 1) {
      const needed = Math.max(...bottoms.slice(start, start + size));
      if (needed < top - 0.5) {
        top = needed;
        best = start;
      }
    }
    const itemWidth = columnWidth * size + gap * (size - 1);
    // עמודה 0 היא הימנית.
    places.set(id, { x: width - best * (columnWidth + gap) - itemWidth, y: top, width: itemWidth });
    for (let i = best; i < best + size; i += 1) bottoms[i] = top + height + gap;
  }
  return { columns, places, height: Math.max(0, Math.max(...bottoms) - gap) };
}

/** משאיר פאנל שהוזז במקום שתמיד אפשר לתפוס אותו ממנו בחזרה. */
export function keepReachable({ x, y, scale }, { width, boardWidth }) {
  const visible = Math.min(120, width * scale * 0.5);
  return { x: clamp(x, visible - width * scale, boardWidth - visible), y: Math.max(0, y), scale };
}

/**
 * תפיסה: זוכרת איפה בדיוק בתוך הפאנל נמצאת היד, כדי שהוא לא יקפוץ אליה.
 * place הוא {x, y, scale} של הפאנל, ונקודות היד הן באותן יחידות.
 */
export function startGrab(place, point) {
  return { inside: { x: (point.x - place.x) / place.scale, y: (point.y - place.y) / place.scale }, scale: place.scale };
}

export function moveGrab(grab, point) {
  return { x: point.x - grab.inside.x * grab.scale, y: point.y - grab.inside.y * grab.scale, scale: grab.scale };
}

const middle = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** תפיסה בשתי ידיים: האמצע ביניהן מזיז, והמרחק ביניהן קובע את הגודל. */
export function startStretch(place, a, b) {
  return { ...startGrab(place, middle(a, b)), distance: Math.max(distance(a, b), 40), startScale: place.scale };
}

export function moveStretch(stretch, a, b) {
  const scale = clamp((stretch.startScale * distance(a, b)) / stretch.distance, MIN_SCALE, MAX_SCALE);
  return moveGrab({ ...stretch, scale }, middle(a, b));
}
