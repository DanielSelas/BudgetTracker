import { describe, expect, it, vi } from 'vitest'

// רוב הבדיקות כאן על פונקציות טהורות, אבל העדכון כותב, ולכן
// Firestore ממוקה כדי לבדוק מה בדיוק נשלח
vi.mock('firebase/firestore', () => ({
  arrayUnion: vi.fn(() => 'arrayUnion'),
  collection: vi.fn(() => ({})),
  deleteDoc: vi.fn(async () => {}),
  deleteField: vi.fn(() => 'deleteField'),
  doc: vi.fn(() => ({})),
  onSnapshot: vi.fn(() => () => {}),
  serverTimestamp: vi.fn(() => null),
  setDoc: vi.fn(async () => {}),
  updateDoc: vi.fn(async () => {}),
}))
vi.mock('../src/lib/firebase', () => ({ db: {} }))

import {
  entryFromTemplate,
  materializedEntryId,
  orderByCharge,
  pendingTemplates,
} from '../src/lib/recurring'

const template = (overrides = {}) => ({
  id: 't1',
  category: 'fixed',
  budgetGroup: 'fixed',
  name: 'שכר דירה',
  plannedAmount: 5500,
  actualAmount: 5500,
  startMonth: '2026-09',
  active: true,
  skipMonths: [],
  ...overrides,
})

describe('materializedEntryId', () => {
  it('יציב וייחודי לכל שילוב של תבנית וחודש', () => {
    expect(materializedEntryId('t1', '2026-09')).toBe('t1__2026-09')
    expect(materializedEntryId('t1', '2026-09')).toBe(materializedEntryId('t1', '2026-09'))
    expect(materializedEntryId('t1', '2026-10')).not.toBe(materializedEntryId('t1', '2026-09'))
  })
})

describe('pendingTemplates', () => {
  it('תבנית פעילה בלי שורה בחודש היא ממתינה', () => {
    expect(pendingTemplates([template()], [], '2026-09')).toHaveLength(1)
  })

  it('לא מייצר שורה פעמיים לאותו חודש', () => {
    const entries = [{ id: 'x', recurringId: 't1' }]
    expect(pendingTemplates([template()], entries, '2026-09')).toHaveLength(0)
  })

  it('לא חל על חודשים שלפני תחילת החיוב', () => {
    expect(pendingTemplates([template()], [], '2026-08')).toHaveLength(0)
    expect(pendingTemplates([template()], [], '2026-10')).toHaveLength(1)
  })

  it('מדלג על חודש שסומן לדילוג', () => {
    const skipped = template({ skipMonths: ['2026-10'] })
    expect(pendingTemplates([skipped], [], '2026-10')).toHaveLength(0)
    expect(pendingTemplates([skipped], [], '2026-11')).toHaveLength(1)
  })

  it('תבנית כבויה לא מייצרת כלום', () => {
    expect(pendingTemplates([template({ active: false })], [], '2026-09')).toHaveLength(0)
  })

  it('עומד גם כששדה הדילוגים חסר', () => {
    const legacy = { ...template(), skipMonths: undefined }
    expect(pendingTemplates([legacy], [], '2026-09')).toHaveLength(1)
  })
})

describe('entryFromTemplate', () => {
  it('גוזר שורה מלאה עם קישור חזרה לתבנית', () => {
    const entry = entryFromTemplate(template(), { month: '2026-10', uid: 'u1' })
    expect(entry).toMatchObject({
      month: '2026-10',
      category: 'fixed',
      budgetGroup: 'fixed',
      name: 'שכר דירה',
      actualAmount: 5500,
      addedBy: 'u1',
      recurringId: 't1',
    })
  })
})

describe('חיוב קבוע לתקופה', () => {
  const template = (extra = {}) => ({
    id: 'r1', active: true, startMonth: '2026-09', skipMonths: [],
    category: 'fixed', budgetGroup: 'fixed', name: 'שכר דירה',
    plannedAmount: 5200, actualAmount: 5200, ...extra,
  })

  it('בלי סיום ממשיך כמו קודם', async () => {
    const { pendingTemplates } = await import('../src/lib/recurring')
    expect(pendingTemplates([template()], [], '2027-05')).toHaveLength(1)
  })

  it('אחרי חודש הסיום מפסיק להיווצר', async () => {
    const { pendingTemplates } = await import('../src/lib/recurring')
    const rent = template({ endMonth: '2027-08' })
    expect(pendingTemplates([rent], [], '2027-08')).toHaveLength(1)
    expect(pendingTemplates([rent], [], '2027-09')).toHaveLength(0)
  })

  it('חודש הסיום עצמו עדיין נוצר', async () => {
    const { isEnded } = await import('../src/lib/recurring')
    expect(isEnded(template({ endMonth: '2027-08' }), '2027-08')).toBe(false)
    expect(isEnded(template({ endMonth: '2027-08' }), '2027-09')).toBe(true)
    expect(isEnded(template(), '2030-01')).toBe(false)
  })

  it('מספר תשלומים מתורגם לחודש סיום, כולל התשלום הראשון', async () => {
    const { endAfterPayments } = await import('../src/lib/recurring')
    expect(endAfterPayments('2026-09', 1)).toBe('2026-09')
    expect(endAfterPayments('2026-09', 12)).toBe('2027-08')
    expect(endAfterPayments('2026-09', 0)).toBe('')
    expect(endAfterPayments('', 12)).toBe('')
  })

  it('מתריע על מה שנגמר החודש או בחודש הבא בלבד', async () => {
    const { endingSoon } = await import('../src/lib/recurring')
    const list = [
      template({ id: 'a', endMonth: '2026-09' }),
      template({ id: 'b', endMonth: '2026-10' }),
      template({ id: 'c', endMonth: '2026-12' }),
      template({ id: 'd' }),
    ]
    const soon = endingSoon(list, '2026-09')
    expect(soon.map((item) => item.id)).toEqual(['a', 'b'])
    expect(soon[0].endsThisMonth).toBe(true)
    expect(soon[1].endsThisMonth).toBe(false)
  })
})

describe('מה ייגבה בכרטיס', () => {
  const income = (actualAmount) => ({ category: 'income', actualAmount })
  const spend = (actualAmount, recurringId) => ({
    id: `e${actualAmount}`, category: 'fixed', name: 'הוצאה', actualAmount, recurringId,
  })

  it('בלי סימונים הכל נחשב כרטיס', async () => {
    const { upcomingCharge } = await import('../src/lib/recurring')
    const result = upcomingCharge([income(24600), spend(5200), spend(800)], [])
    expect(result.card).toBe(6000)
    expect(result.direct).toBe(0)
  })

  it('חיוב שסומן יורד מהחשבון ואינו נכנס לחיוב האשראי', async () => {
    const { upcomingCharge } = await import('../src/lib/recurring')
    const templates = [{ id: 'rent', offCard: true }, { id: 'gym' }]
    const result = upcomingCharge(
      [income(24600), spend(5200, 'rent'), spend(200, 'gym'), spend(800)],
      templates,
    )
    expect(result.card).toBe(1000)
    expect(result.direct).toBe(5200)
    expect(result.directRows).toHaveLength(1)
  })

  it('הכנסה אינה נספרת כחיוב', async () => {
    const { upcomingCharge } = await import('../src/lib/recurring')
    const result = upcomingCharge([income(24600)], [])
    expect(result.card).toBe(0)
    expect(result.income).toBe(24600)
    expect(result.left).toBe(24600)
  })

  it('השורה התחתונה מקזזת את שניהם', async () => {
    const { upcomingCharge } = await import('../src/lib/recurring')
    const result = upcomingCharge(
      [income(24600), spend(5200, 'rent'), spend(800)],
      [{ id: 'rent', offCard: true }],
    )
    expect(result.left).toBe(24600 - 6000)
  })
})

describe('ציר הזמן של החיובים הקרובים', () => {
  const at = (iso) => new Date(iso)

  it('התאריך הקרוב של יום בחודש, וגלישה לחודש הבא כשהוא כבר עבר', async () => {
    const { nextOccurrence, formatDay } = await import('../src/lib/upcoming')
    expect(formatDay(nextOccurrence(10, at('2026-09-05T08:00:00')))).toBe('10.9')
    expect(formatDay(nextOccurrence(2, at('2026-09-05T08:00:00')))).toBe('2.10')
    // היום עצמו עדיין נחשב קרוב, ולא נדחה בחודש
    expect(formatDay(nextOccurrence(5, at('2026-09-05T08:00:00')))).toBe('5.9')
    expect(nextOccurrence(31, at('2026-09-05T08:00:00'))).toBeNull()
  })

  it('חיוב שעובר בכרטיס אינו אירוע נפרד, כי הוא כבר בחיוב האשראי', async () => {
    const { buildTimeline } = await import('../src/lib/upcoming')
    const events = buildTimeline({
      templates: [{ id: 'gym', active: true, dueDay: 5, name: 'חדר כושר', actualAmount: 200 }],
      cardTotal: 12230,
      billingDay: 2,
      today: at('2026-09-03T08:00:00'),
    })
    expect(events.map((event) => event.id)).toEqual(['card'])
  })

  it('מסדר לפי תאריך ומסמן הכנסה כחיובית', async () => {
    const { buildTimeline } = await import('../src/lib/upcoming')
    const events = buildTimeline({
      templates: [
        { id: 'rent', active: true, dueDay: 1, offCard: true, name: 'שכר דירה', actualAmount: 5200 },
        { id: 'pay', active: true, dueDay: 10, category: 'income', name: 'משכורת', actualAmount: 24600 },
      ],
      cardTotal: 12230,
      billingDay: 2,
      today: at('2026-09-03T08:00:00'),
    })
    expect(events.map((event) => event.name)).toEqual(['משכורת', 'שכר דירה', 'חיוב האשראי'])
    expect(events[0].amount).toBe(24600)
    expect(events[1].amount).toBe(-5200)
  })

  it('הנקודה הקשה היא השפל בציר, לא הסכום הכולל', async () => {
    const { peakRequirement } = await import('../src/lib/upcoming')
    const events = [
      { id: 'a', name: 'שכר דירה', amount: -5200, when: new Date('2026-10-01') },
      { id: 'b', name: 'אשראי', amount: -12230, when: new Date('2026-10-02') },
      { id: 'c', name: 'משכורת', amount: 24600, when: new Date('2026-10-10') },
    ]
    const peak = peakRequirement(events)
    expect(peak.needed).toBe(17430)
    expect(peak.at.name).toBe('אשראי')
  })

  it('כשההכנסה קודמת, לא צריך להחזיק כלום מראש', async () => {
    const { peakRequirement } = await import('../src/lib/upcoming')
    const peak = peakRequirement([
      { id: 'c', name: 'משכורת', amount: 24600, when: new Date('2026-10-01') },
      { id: 'b', name: 'אשראי', amount: -12230, when: new Date('2026-10-02') },
    ])
    expect(peak.needed).toBe(0)
  })
})

describe('עדכון חיוב קבוע', () => {
  it('ריק מנקה את השדה במקום להשאיר את הערך הישן', async () => {
    const firestore = await import('firebase/firestore')
    const { updateTemplate } = await import('../src/lib/recurring')
    firestore.updateDoc.mockClear()

    await updateTemplate('b1', 'r1', {
      actualAmount: 5400, offCard: false, dueDay: 0, endMonth: '',
    })

    const [, changes] = firestore.updateDoc.mock.calls[0]
    expect(changes.actualAmount).toBe(5400)
    // deleteField ולא השמטה: השמטה הייתה משאירה את הערך הקודם
    expect(changes.offCard).toBeDefined()
    expect(changes.dueDay).toBeDefined()
    expect(changes.endMonth).toBeDefined()
    expect(firestore.deleteField).toHaveBeenCalledTimes(3)
  })

  it('ערכים אמיתיים נשמרים כמו שהם', async () => {
    const firestore = await import('firebase/firestore')
    const { updateTemplate } = await import('../src/lib/recurring')
    firestore.updateDoc.mockClear()
    firestore.deleteField.mockClear()

    await updateTemplate('b1', 'r1', {
      actualAmount: 5400, offCard: true, dueDay: 1, endMonth: '2027-08',
    })

    const [, changes] = firestore.updateDoc.mock.calls[0]
    expect(changes).toMatchObject({
      actualAmount: 5400, offCard: true, dueDay: 1, endMonth: '2027-08',
    })
    expect(firestore.deleteField).not.toHaveBeenCalled()
  })
})

describe('חיוב שאינו חודשי', () => {
  /**
   * ארנונה יורדת כל חודשיים. עד עכשיו כל חיוב קבוע היה חודשי, ולכן
   * היא הייתה מופיעה גם בחודשים שבהם אינה יורדת.
   */
  const arnona = { startMonth: '2025-01', everyMonths: 2, active: true, id: 'arnona' }

  it('חל בחודש הפתיחה ואחר כך לפי הקצב', async () => {
    const { runsInMonth } = await import('../src/lib/model')
    expect(runsInMonth(arnona, '2025-01')).toBe(true)
    expect(runsInMonth(arnona, '2025-02')).toBe(false)
    expect(runsInMonth(arnona, '2025-03')).toBe(true)
    expect(runsInMonth(arnona, '2025-12')).toBe(false)
    expect(runsInMonth(arnona, '2026-01')).toBe(true)
  })

  it('לא חל לפני חודש הפתיחה', async () => {
    const { runsInMonth } = await import('../src/lib/model')
    expect(runsInMonth(arnona, '2024-11')).toBe(false)
  })

  it('תבנית חודשית ממשיכה לחול בכל חודש', async () => {
    const { runsInMonth } = await import('../src/lib/model')
    const rent = { startMonth: '2025-01', active: true }
    expect(runsInMonth(rent, '2025-02')).toBe(true)
    expect(runsInMonth({ ...rent, everyMonths: 1 }, '2025-02')).toBe(true)
  })

  it('רק חודש שבו החיוב חל ממתין ליצירה', async () => {
    const { pendingTemplates } = await import('../src/lib/recurring')
    expect(pendingTemplates([arnona], [], '2025-03').map((t) => t.id)).toEqual(['arnona'])
    expect(pendingTemplates([arnona], [], '2025-04')).toEqual([])
  })

  it('התיאור בעברית ולא "כל 2 חודשים"', async () => {
    const { intervalLabel } = await import('../src/lib/model')
    expect(intervalLabel(1)).toBe('כל חודש')
    expect(intervalLabel(2)).toBe('כל חודשיים')
    expect(intervalLabel(3)).toBe('כל 3 חודשים')
  })
})

describe('סדר השורות בכרטיס', () => {
  const row = (id, recurringId) => ({ id, name: id, recurringId })
  const due = (id, dueDay) => ({ id, dueDay })

  /**
   * שכר דירה נפל באמצע הרשימה כי הסדר הגיע ממזהה המסמך, כלומר מהשם.
   * מה שהחודש כבר מחויב בו עומד למעלה, ומה שהוקלד ביד אחריו.
   */
  it('חיוב מתבנית עולה לראש הרשימה', () => {
    const ordered = orderByCharge([
      row('ארנונה'), row('שכר דירה', 'r1'), row('תיקון דוד'), row('ביטוח', 'r2'),
    ])
    expect(ordered.map((entry) => entry.id))
      .toEqual(['שכר דירה', 'ביטוח', 'ארנונה', 'תיקון דוד'])
  })

  /** היום שבו הכסף יוצא הוא הסדר שבו החודש באמת קורה */
  it('הקבועות מסודרות לפי היום בחודש ולא לפי השם', () => {
    const ordered = orderByCharge(
      [row('אינטרנט', 'r1'), row('שכר דירה', 'r2'), row('ביטוח', 'r3')],
      [due('r1', 10), due('r2', 1), due('r3', 5)],
    )
    expect(ordered.map((entry) => entry.id)).toEqual(['שכר דירה', 'ביטוח', 'אינטרנט'])
  })

  it('חיוב בלי יום נקוב יושב אחרי אלה שיש להם', () => {
    const ordered = orderByCharge(
      [row('בלי יום', 'r1'), row('עם יום', 'r2')],
      [due('r2', 15)],
    )
    expect(ordered.map((entry) => entry.id)).toEqual(['עם יום', 'בלי יום'])
  })

  it('בלי תבניות הסדר עדיין קבועות קודם', () => {
    const ordered = orderByCharge([row('א'), row('ב', 'r1')])
    expect(ordered.map((entry) => entry.id)).toEqual(['ב', 'א'])
  })

  it('בתוך כל קבוצה הסדר נשאר כשהיה', () => {
    const ordered = orderByCharge([row('ב'), row('א'), row('ג')])
    expect(ordered.map((entry) => entry.id)).toEqual(['ב', 'א', 'ג'])
  })

  it('הרשימה המקורית אינה משתנה', () => {
    const list = [row('א'), row('ב', 'r1')]
    orderByCharge(list)
    expect(list.map((entry) => entry.id)).toEqual(['א', 'ב'])
  })
})
