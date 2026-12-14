import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * הגדרת האחסון נבדקת כאן כי היא נכשלת רק על השרת.
 *
 * הבילד המקומי עובר בלי לגעת בקובץ הזה, ולכן טעות בו מתגלה רק
 * כשהפריסה נכשלת, והאפליקציה נשארת בגרסה קודמת בלי שאיש שם לב.
 * זה בדיוק מה שקרה כשהוספתי מפתח "//" כהערה: ל-JSON אין הערות.
 */
const config = JSON.parse(readFileSync('vercel.json', 'utf8'))

const REWRITE_KEYS = ['source', 'destination', 'permanent', 'has', 'missing', 'statusCode']
const HEADER_KEYS = ['source', 'headers', 'has', 'missing']

describe('vercel.json', () => {
  it('לכללי הניתוב יש רק מפתחות מוכרים', () => {
    for (const rule of config.rewrites || []) {
      expect(Object.keys(rule).filter((key) => !REWRITE_KEYS.includes(key))).toEqual([])
    }
  })

  it('ולכללי הכותרות', () => {
    for (const rule of config.headers || []) {
      expect(Object.keys(rule).filter((key) => !HEADER_KEYS.includes(key))).toEqual([])
    }
  })

  it('כל נתיב מגיע ל-index.html חוץ מהקבצים עצמם', () => {
    const [rule] = config.rewrites
    const pattern = new RegExp(`^${rule.source}$`)
    expect(pattern.test('/')).toBe(true)
    expect(pattern.test('/some/deep/route')).toBe(true)
    // קובץ שנמחק בפריסה חדשה צריך להחזיר 404 ולא דף HTML שמתחזה לקוד
    expect(pattern.test('/assets/index-abc123.js')).toBe(false)
  })

  /**
   * פונקציית השרת חייבת להישאר מחוץ לניתוב. בלי ההחרגה הקריאה
   * ליועץ הייתה מקבלת את index.html במקום תשובה, וזה נראה כמו
   * שגיאת פענוח ולא כמו ניתוב שגוי.
   */
  it('נקודות השרת אינן נבלעות בניתוב', () => {
    const [rule] = config.rewrites
    const pattern = new RegExp(`^${rule.source}$`)
    expect(pattern.test('/api/chat')).toBe(false)
    expect(pattern.test('/api/capture')).toBe(false)
  })
})

/**
 * שרשרת האימות של firebase-admin, שנשברה רק אצל וורסל.
 *
 * `firebase-admin/auth` מגיע ל-`jwks-rsa`, שעושה `require('jose')`,
 * ו-jose מגרסה 6 הוא ESM בלבד. מקומית זה עבר כי שם המודול נטען כ-ESM
 * אמיתי, ואצל וורסל הפונקציה נקראת כ-CommonJS וקרסה בטעינה עצמה,
 * לפני שורת קוד אחת שלנו. התוצאה הייתה 500 במקום 503, גם על GET.
 *
 * לכן jose נעול ל-5 ב-overrides, שבו המודול נטען גם כ-CommonJS.
 *
 * הבדיקה אינה משחזרת את הקריסה, ואי אפשר לשחזר אותה כאן: הרצת
 * הבדיקות מקומית היא על Node 26, שמתיר require של ESM, ולכן גם jose 6
 * עובר בה. הכשל קיים רק על Node 22, שזה מה שרץ אצל וורסל וב-CI.
 * לכן נבדקת הגרסה שנפתרה בפועל, שהיא הדבר היחיד שנכון בכל סביבה.
 */
describe('firebase-admin/auth נטען גם כ-CommonJS', () => {
  it('הגרסה שנפתרה היא 5 ולא 6', async () => {
    const { createRequire } = await import('node:module')
    const { resolve } = await import('node:path')
    // דרך jwks-rsa עצמו: jose אינו בהכרח ב-node_modules העליון
    const from = createRequire(resolve('node_modules/jwks-rsa/src/utils.js'))
    const jose = JSON.parse(readFileSync(from.resolve('jose/package.json'), 'utf8'))
    expect(Number(jose.version.split('.')[0])).toBe(5)
  })

  it('והנעילה עצמה קיימת, אחרת jose יחזור ל-6 בהתקנה הבאה', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
    expect(pkg.overrides?.jose).toBeTruthy()
  })

  it('ושתי הפונקציות ש-jwks-rsa צורך קיימות בה', async () => {
    const { createRequire } = await import('node:module')
    const { resolve } = await import('node:path')
    // נתיב מוחלט ולא import.meta.url: תחת jsdom הוא כתובת http
    const from = createRequire(resolve('node_modules/jwks-rsa/src/utils.js'))
    const jose = from('jose')
    expect(typeof jose.importJWK).toBe('function')
    expect(typeof jose.exportSPKI).toBe('function')
  })
})
