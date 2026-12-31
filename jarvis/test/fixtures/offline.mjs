// בדיקת ההפעלה לא פונה לאתרי החדשות והשווקים. המסך אמור לעלות גם בלי אינטרנט.
globalThis.fetch = async () => {
  throw new Error('offline check');
};
