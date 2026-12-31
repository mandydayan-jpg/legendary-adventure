import js from '@eslint/js';
import globals from 'globals';

/** בדיקה אוטומטית של הקוד: שמות שלא קיימים, קוד מת ודפוסים שמובילים לתקלות. */

// שמות כלליים של הדפדפן שקל להתבלבל ביניהם לבין משתנה שנשכח.
const CONFUSING = ['blur', 'close', 'event', 'external', 'find', 'focus', 'length', 'name', 'open', 'origin', 'parent', 'print', 'scroll', 'status', 'stop', 'top'];

export default [
  { ignores: ['node_modules/'] },
  js.configs.recommended,
  {
    rules: {
      eqeqeq: 'error',
      'no-control-regex': 'off', // תווים נסתרים נחסמים בכוונה בשמות קבצים ובכתובות
      'no-restricted-globals': ['error', ...CONFUSING],
      'no-var': 'error',
      'prefer-const': 'error',
    },
  },
  { files: ['server/**', 'test/**'], languageOptions: { globals: globals.node } },
  { files: ['public/**', 'test/screen/**'], languageOptions: { globals: globals.browser } },
  { files: ['public/js/ears-worklet.js'], languageOptions: { globals: globals.audioWorklet } },
  { files: ['**/*.cjs'], languageOptions: { sourceType: 'commonjs', globals: globals.node } },
];
