/**
 * מה היד עושה, לפי 21 הנקודות שהמנוע מחזיר לכל יד.
 * הספים נקבעו לפי מדידה על כ-500 תמונות של ידיים אמיתיות, ולא לפי ניחוש.
 * כל המידות הן יחסיות לגודל כף היד, ולכן המרחק מהמצלמה לא משנה.
 */

// פשיטת אצבעות: ביד פתוחה 1.33 ומעלה, באגרוף 1.25 ומטה.
const FIST_CLOSE = 1.2;
const FIST_OPEN = 1.35;
// מרחק אגודל ואצבע: בצביטה עד 0.2, ביד פתוחה 0.53 ומעלה.
const PINCH_CLOSE = 0.25;
const PINCH_OPEN = 0.42;

const WRIST = 0;
const THUMB_TIP = 4;
const INDEX_TIP = 8;
const KNUCKLES = [5, 9, 13, 17];

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** כמה כל אצבע פשוטה: המרחק של קצה האצבע מכף היד, ביחס למרחק של הבסיס שלה. */
export function fingerExtension(world) {
  return KNUCKLES.map((base) => distance(world[WRIST], world[base + 3]) / distance(world[WRIST], world[base]));
}

const flat = (a, b, aspect) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);

/** גודל כף היד בתמונה. נבחרת המידה הגדולה, כי יד שמצביעה אל המצלמה נראית קצרה. */
export function palmSize(points, aspect) {
  return Math.max(flat(points[WRIST], points[9], aspect), flat(points[WRIST], points[5], aspect), flat(points[5], points[17], aspect) * 1.4) || 1;
}

/** המרחק בין האגודל לאצבע במישור התמונה. aspect הוא היחס בין רוחב התמונה לגובה שלה. */
export function pinchDistance(points, aspect) {
  return flat(points[THUMB_TIP], points[INDEX_TIP], aspect) / palmSize(points, aspect);
}

/**
 * האם היד סגורה: אגרוף, או אגודל ואצבע שנפגשים.
 * כשהאצבעות מקופלות אי אפשר להבדיל בביטחון בין צביטה לאגרוף, ולכן שום פעולה לא תלויה
 * בהבדל. pinched משמש רק את ההדרכה.
 * @param closed האם היד כבר הייתה סגורה. כדי לשחרר צריך לפתוח יותר ממה שצריך כדי לתפוס,
 * ולכן רעד קטן לא מפיל את מה שמחזיקים.
 */
export function readPose({ points, world }, { aspect, closed = false }) {
  const extension = fingerExtension(world);
  const mean = extension.reduce((sum, value) => sum + value, 0) / extension.length;
  const [index] = extension;
  const pinch = pinchDistance(points, aspect);
  const fist = closed ? Math.max(mean, index) < FIST_OPEN : mean < FIST_CLOSE && index < FIST_CLOSE + 0.05;
  return { closed: fist || pinch < (closed ? PINCH_OPEN : PINCH_CLOSE), pinched: pinch < PINCH_CLOSE };
}

/**
 * הנקודה שאיתה מצביעים. היא מחוברת לגב כף היד ולא לקצות האצבעות,
 * ולכן הסמן לא קופץ כשסוגרים את היד.
 */
export function anchor(points) {
  const reach = 0.2;
  const base = { x: (points[5].x + points[9].x) / 2, y: (points[5].y + points[9].y) / 2 };
  return { x: base.x + (base.x - points[WRIST].x) * reach, y: base.y + (base.y - points[WRIST].y) * reach };
}
