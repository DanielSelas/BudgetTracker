import { describe, expect, it, vi } from 'vitest'

vi.mock('../src/lib/firebase', () => ({ db: {} }))
vi.mock('firebase/firestore', () => ({ writeBatch: vi.fn() }))

const { misfiled } = await import('../src/lib/refile')

const row = (overrides = {}) => ({
  id: 'e1', name: 'קפה', category: 'leisure', actualAmount: 20,
  month: '2026-12', date: '2026-12-05', ...overrides,
})

/**
 * התיקון החד פעמי לרשומות שנכתבו כשהשיוך היה לפי הלוח. עם חיוב ב-10,
 * קנייה מה-5 בדצמבר נכתבה לדצמבר במקום למחזור נובמבר
 */
describe('אילו רשומות יושבות בחודש הלא נכון', () => {
  it('תחילת החודש שייכת למחזור הקודם', () => {
    const [move] = misfiled([row()], 10)
    expect(move.from).toBe('2026-12')
    expect(move.to).toBe('2026-11')
  })

  it('מה שכבר נכון אינו זז', () => {
    expect(misfiled([row({ date: '2026-12-20' })], 10)).toEqual([])
    expect(misfiled([row({ month: '2026-11' })], 10)).toEqual([])
  })

  it('רשומה בלי תאריך אינה ניתנת לשיוך, ולכן נשארת', () => {
    expect(misfiled([row({ date: undefined })], 10)).toEqual([])
  })

  /**
   * שורה מיובאת מגיעה עם חודש החיוב שכתוב בדוח, שורה מתבנית שייכת
   * לחודש שבו התבנית חלה, ושורה מסכמת נגזרת ממקום אחר
   */
  it('מיובאת, מתבנית ומסכמת אינן זזות', () => {
    expect(misfiled([row({ imported: true })], 10)).toEqual([])
    expect(misfiled([row({ recurringId: 'r1' })], 10)).toEqual([])
    expect(misfiled([row({ linkedTripId: 't1' })], 10)).toEqual([])
    expect(misfiled([row({ linkedGoalId: 'g1' })], 10)).toEqual([])
  })

  /**
   * הכנסה היא סכום הבסיס, ולכן הזזה שלה משנה את כל היעדים בשני
   * חודשים. קליטה מהטלפון ממילא אינה יכולה לייצר הכנסה
   */
  it('הכנסה אינה זזה לעולם', () => {
    expect(misfiled([row({ category: 'income', name: 'משכורת' })], 10)).toEqual([])
  })

  it('בלי מועד חיוב אין מה לתקן', () => {
    expect(misfiled([row()], undefined)).toEqual([])
    expect(misfiled([row()], 0)).toEqual([])
  })

  it('גם מעבר שנה', () => {
    const [move] = misfiled([row({ month: '2027-01', date: '2027-01-05' })], 10)
    expect(move.to).toBe('2026-12')
  })

  it('ממוין לפי תאריך, כי ככה קוראים רשימה כזו', () => {
    const moves = misfiled([
      row({ id: 'b', date: '2026-12-08' }),
      row({ id: 'a', date: '2026-12-02' }),
    ], 10)
    expect(moves.map((move) => move.entry.id)).toEqual(['a', 'b'])
  })
})
