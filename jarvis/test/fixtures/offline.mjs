// בדיקת ההפעלה לא פונה לאתרי החדשות והשווקים. המסך אמור לעלות גם בלי אינטרנט.
const online = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (new URL(url).hostname === '127.0.0.1') return online(url, options); // ג׳רוויס שכבר פועל
  throw new Error('offline check');
};
console.log(`Node.js: ${process.execPath}`);
