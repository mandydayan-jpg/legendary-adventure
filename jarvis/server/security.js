import { randomBytes, timingSafeEqual } from 'node:crypto';

const COOKIE = 'jarvis_session';

/**
 * המערכת יכולה להפעיל את המחשב, ולכן חשוב שרק המסך שלה יוכל לפנות אליה.
 * אתר זדוני שפתוח בדפדפן יכול לנסות לשלוח בקשות ל-localhost, ולכן נבדקים:
 *  1. Host    - חוסם DNS rebinding.
 *  2. Cookie  - מפתח אקראי שנוצר בכל הפעלה, SameSite=Strict.
 *  3. Origin  - כל בקשה שמשנה משהו חייבת להגיע מהמסך של המערכת.
 */
export function createSecurity({ port }) {
  const token = randomBytes(32).toString('base64url');
  const hosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);
  const origins = new Set([...hosts].map((host) => `http://${host}`));

  function readCookie(req) {
    for (const part of (req.headers.cookie || '').split(';')) {
      const separator = part.indexOf('=');
      if (separator > 0 && part.slice(0, separator).trim() === COOKIE) return part.slice(separator + 1).trim();
    }
    return '';
  }

  function hasValidCookie(req) {
    const given = Buffer.from(readCookie(req));
    const expected = Buffer.from(token);
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  return {
    baseline(req, res, next) {
      if (!hosts.has(req.headers.host)) {
        res.status(403).json({ error: 'forbidden_host' });
        return;
      }
      res.set({
        'Content-Security-Policy': [
          "default-src 'none'",
          // wasm-unsafe-eval מתיר רק להריץ את מנוע זיהוי הידיים (WebAssembly) שמגיע מהמחשב עצמו.
          "script-src 'self' 'wasm-unsafe-eval'",
          "style-src 'self' 'unsafe-inline'",
          "font-src 'self'",
          "img-src 'self' https: data:",
          "media-src 'self'",
          // המסך וזיהוי הידיים לא יכולים לשלוח שום דבר לשרת אחר, גם אם ספרייה חיצונית תנסה.
          "connect-src 'self'",
          "worker-src 'self'",
          "manifest-src 'self'",
          "base-uri 'none'",
          "form-action 'none'",
          "frame-ancestors 'none'",
        ].join('; '),
        'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=(), payment=(), usb=(), serial=(), hid=()',
        'X-Frame-Options': 'DENY',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Cross-Origin-Opener-Policy': 'same-origin',
      });
      next();
    },

    issueCookie(req, res, next) {
      res.append('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict`);
      next();
    },

    requireSession(req, res, next) {
      if (!hasValidCookie(req)) {
        res.status(401).json({ error: 'session_required' });
        return;
      }
      const site = req.headers['sec-fetch-site'];
      const safeMethod = req.method === 'GET' || req.method === 'HEAD';
      const foreign = site && site !== 'same-origin' && site !== 'none';
      if (foreign || (!safeMethod && !origins.has(req.headers.origin))) {
        res.status(403).json({ error: 'forbidden_origin' });
        return;
      }
      next();
    },
  };
}
