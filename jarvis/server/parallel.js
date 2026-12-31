/** מריץ worker על כל הפריטים, עם מגבלה על מספר הפעולות שרצות יחד. */
export async function runLimited(items, limit, worker) {
  const queue = [...items];
  const lanes = Array.from({ length: Math.min(limit, queue.length) }, async () => {
    while (queue.length) await worker(queue.shift());
  });
  await Promise.all(lanes);
}
