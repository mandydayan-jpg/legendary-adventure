export const USER_AGENT = 'Mozilla/5.0 (compatible; JarvisPersonal/1.0)';

/** קורא תשובה עד גודל מרבי, כדי שאתר תקול לא ימלא את הזיכרון. */
export async function readLimited(response, maxBytes) {
  if (!response.body) return new Uint8Array();
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.length;
    if (total > maxBytes) throw new Error('התשובה מהאתר גדולה מדי');
    chunks.push(chunk);
  }
  return new Uint8Array(Buffer.concat(chunks));
}
