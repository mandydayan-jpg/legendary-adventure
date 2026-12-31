/** מוריד סימני עיצוב מתשובה של ה-AI, כי היא מוצגת ומוקראת כטקסט רגיל. */
export function plainText(text) {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\[([^\]\n]+)\]\((?:https?:\/\/)[^)\s]+\)/g, '$1')
    .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, '$2')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/^[ \t]*(?:#{1,6}|[-*•])[ \t]+/gm, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const MAX_SEGMENT = 180;

/** מחלק תשובה למשפטים קצרים. כל קטע הוא כתובית אחת, והוא גם מה שמוקרא ברגע הזה. */
export function toSegments(text) {
  const segments = [];
  for (const sentence of text.split(/(?<=[.!?…])\s+|\n+/).map((part) => part.trim()).filter(Boolean)) {
    const last = segments.at(-1);
    if (last && last.text.length + sentence.length < MAX_SEGMENT) last.text += ` ${sentence}`;
    else segments.push({ panel: null, text: sentence });
  }
  return segments;
}
