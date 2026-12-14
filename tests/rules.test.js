import { readFileSync } from 'node:fs'
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { doc, getDoc, setDoc, updateDoc, deleteDoc, writeBatch, serverTimestamp, Timestamp } from 'firebase/firestore'

const OWNER = 'owner-uid'
const PARTNER = 'partner-uid'
const STRANGER = 'stranger-uid'
const BUDGET = 'budget-1'

let testEnv

const future = () => Timestamp.fromMillis(Date.now() + 60 * 60 * 1000)
const past = () => Timestamp.fromMillis(Date.now() - 1000)

function entry(overrides = {}) {
  return {
    category: 'fixed',
    budgetGroup: 'fixed',
    name: 'שכר דירה',
    plannedAmount: 5000,
    actualAmount: 5000,
    month: '2026-09',
    addedBy: OWNER,
    ...overrides,
  }
}

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'budgettracker-rules-test',
    firestore: { host: '127.0.0.1', port: 8080, rules: readFileSync('firestore.rules', 'utf8') },
  })
})

afterAll(() => testEnv?.cleanup())

beforeEach(async () => {
  await testEnv.clearFirestore()
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore()
    await setDoc(doc(db, 'budgets', BUDGET), { name: 'משפחתי', ownerUid: OWNER, type: 'household' })
    await setDoc(doc(db, 'budgets', BUDGET, 'members', OWNER), { uid: OWNER, role: 'owner' })
  })
})

const as = (uid) => testEnv.authenticatedContext(uid).firestore()
// הכלל משווה מייל מול הטוקן, ולכן צריך הקשר שיש בו מייל
const asEmail = (uid, email) => testEnv.authenticatedContext(uid, { email }).firestore()
const anon = () => testEnv.unauthenticatedContext().firestore()

describe('budgets', () => {
  it('חבר קורא את התקציב, זר לא', async () => {
    await assertSucceeds(getDoc(doc(as(OWNER), 'budgets', BUDGET)))
    await assertFails(getDoc(doc(as(STRANGER), 'budgets', BUDGET)))
    await assertFails(getDoc(doc(anon(), 'budgets', BUDGET)))
  })

  it('יצירת תקציב רק עם ownerUid של עצמך', async () => {
    await assertSucceeds(
      setDoc(doc(as(PARTNER), 'budgets', 'b2'), { name: 'שלי', ownerUid: PARTNER, type: 'household' }),
    )
    await assertFails(
      setDoc(doc(as(PARTNER), 'budgets', 'b3'), { name: 'גניבה', ownerUid: OWNER, type: 'household' }),
    )
  })

  it('אי אפשר לחטוף בעלות על תקציב קיים', async () => {
    await assertFails(
      updateDoc(doc(as(OWNER), 'budgets', BUDGET), { ownerUid: STRANGER }),
    )
  })

  it('רק הבעלים מוחק תקציב', async () => {
    await assertFails(deleteDoc(doc(as(STRANGER), 'budgets', BUDGET)))
    await assertSucceeds(deleteDoc(doc(as(OWNER), 'budgets', BUDGET)))
  })
})

describe('invites', () => {
  async function seedInvite(code, data = {}) {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'invites', code), {
        budgetId: BUDGET,
        createdBy: OWNER,
        active: true,
        expiresAt: future(),
        ...data,
      })
    })
  }

  it('רק חבר בתקציב יוצר הזמנה', async () => {
    await assertSucceeds(
      setDoc(doc(as(OWNER), 'invites', 'CODE1'), {
        budgetId: BUDGET, createdBy: OWNER, active: true, expiresAt: future(),
      }),
    )
    await assertFails(
      setDoc(doc(as(STRANGER), 'invites', 'CODE2'), {
        budgetId: BUDGET, createdBy: STRANGER, active: true, expiresAt: future(),
      }),
    )
  })

  it('אי אפשר ליצור הזמנה שכבר פגה', async () => {
    await assertFails(
      setDoc(doc(as(OWNER), 'invites', 'CODE3'), {
        budgetId: BUDGET, createdBy: OWNER, active: true, expiresAt: past(),
      }),
    )
  })

  it('אי אפשר לסרוק את רשימת ההזמנות', async () => {
    await seedInvite('CODE4')
    const { getDocs, collection } = await import('firebase/firestore')
    await assertFails(getDocs(collection(as(STRANGER), 'invites')))
  })

  it('הצטרפות עם קוד תקף מצרפת את המזמין ומכבה את הקוד', async () => {
    await seedInvite('GOODCODE')
    const db = as(PARTNER)
    const batch = writeBatch(db)
    batch.set(doc(db, 'budgets', BUDGET, 'members', PARTNER), {
      uid: PARTNER, role: 'member', inviteCode: 'GOODCODE',
    })
    batch.set(doc(db, 'users', PARTNER, 'memberships', BUDGET), { budgetId: BUDGET })
    batch.update(doc(db, 'invites', 'GOODCODE'), { active: false, usedBy: PARTNER })
    await assertSucceeds(batch.commit())

    await assertSucceeds(getDoc(doc(as(PARTNER), 'budgets', BUDGET)))
  })

  it('קוד שנוצל כבר לא מצרף', async () => {
    await seedInvite('USEDCODE', { active: false })
    await assertFails(
      setDoc(doc(as(PARTNER), 'budgets', BUDGET, 'members', PARTNER), {
        uid: PARTNER, role: 'member', inviteCode: 'USEDCODE',
      }),
    )
  })

  it('קוד שפג תוקפו לא מצרף', async () => {
    await seedInvite('OLDCODE', { expiresAt: past() })
    await assertFails(
      setDoc(doc(as(PARTNER), 'budgets', BUDGET, 'members', PARTNER), {
        uid: PARTNER, role: 'member', inviteCode: 'OLDCODE',
      }),
    )
  })

  it('קוד של תקציב אחר לא מצרף לתקציב הזה', async () => {
    await seedInvite('OTHERCODE', { budgetId: 'some-other-budget' })
    await assertFails(
      setDoc(doc(as(PARTNER), 'budgets', BUDGET, 'members', PARTNER), {
        uid: PARTNER, role: 'member', inviteCode: 'OTHERCODE',
      }),
    )
  })

  it('בלי קוד בכלל אי אפשר להצטרף', async () => {
    await assertFails(
      setDoc(doc(as(STRANGER), 'budgets', BUDGET, 'members', STRANGER), {
        uid: STRANGER, role: 'member',
      }),
    )
  })

  it('אי אפשר לצרף מישהו אחר עם קוד תקף', async () => {
    await seedInvite('GOODCODE')
    await assertFails(
      setDoc(doc(as(PARTNER), 'budgets', BUDGET, 'members', STRANGER), {
        uid: STRANGER, role: 'member', inviteCode: 'GOODCODE',
      }),
    )
  })

  it('אי אפשר להחיות הזמנה שכובתה', async () => {
    await seedInvite('DEADCODE', { active: false })
    await assertFails(updateDoc(doc(as(OWNER), 'invites', 'DEADCODE'), { active: true }))
  })

  it('אי אפשר להאריך תוקף של הזמנה קיימת', async () => {
    await seedInvite('CODE5')
    await assertFails(
      updateDoc(doc(as(OWNER), 'invites', 'CODE5'), {
        active: false,
        expiresAt: Timestamp.fromMillis(Date.now() + 999999999),
      }),
    )
  })
})

describe('members', () => {
  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'budgets', BUDGET, 'members', PARTNER), {
        uid: PARTNER, role: 'member',
      })
    })
  })

  it('חבר עוזב את עצמו', async () => {
    await assertSucceeds(deleteDoc(doc(as(PARTNER), 'budgets', BUDGET, 'members', PARTNER)))
  })

  it('הבעלים מסיר חבר, חבר לא מסיר את הבעלים', async () => {
    await assertFails(deleteDoc(doc(as(PARTNER), 'budgets', BUDGET, 'members', OWNER)))
    await assertSucceeds(deleteDoc(doc(as(OWNER), 'budgets', BUDGET, 'members', PARTNER)))
  })

  // הבעלים כן יכול, כי מחיקת תקציב מוחקת את מסמך החבר שלו באותה כתיבה
  it('הבעלים יכול להסיר את מסמך החבר של עצמו', async () => {
    await assertSucceeds(deleteDoc(doc(as(OWNER), 'budgets', BUDGET, 'members', OWNER)))
  })
})

describe('memberships index', () => {
  it('כל אחד כותב וקורא רק את העץ של עצמו', async () => {
    await assertSucceeds(
      setDoc(doc(as(PARTNER), 'users', PARTNER, 'memberships', BUDGET), { budgetId: BUDGET }),
    )
    await assertFails(
      setDoc(doc(as(STRANGER), 'users', PARTNER, 'memberships', BUDGET), { budgetId: BUDGET }),
    )
    await assertFails(getDoc(doc(as(STRANGER), 'users', PARTNER, 'memberships', BUDGET)))
  })
})

describe('entries', () => {
  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'budgets', BUDGET, 'entries', 'e1'), entry())
    })
  })

  it('חבר קורא וכותב, זר לא', async () => {
    await assertSucceeds(getDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'e1')))
    await assertFails(getDoc(doc(as(STRANGER), 'budgets', BUDGET, 'entries', 'e1')))
    await assertFails(setDoc(doc(as(STRANGER), 'budgets', BUDGET, 'entries', 'e2'), entry({ addedBy: STRANGER })))
  })

  it('addedBy חייב להיות המשתמש עצמו', async () => {
    await assertFails(setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'e3'), entry({ addedBy: PARTNER })))
  })

  it('דוחה קטגוריה לא חוקית', async () => {
    await assertFails(setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'e4'), entry({ category: 'crypto' })))
  })

  it('מקבל סכום שלילי, כי זיכוי הוא הוצאה שקוזזה', async () => {
    await assertSucceeds(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'e5'), entry({ actualAmount: -150 })),
    )
  })

  it('אבל מתוכנן שלילי עדיין נדחה, כי תכנון שלילי חסר משמעות', async () => {
    await assertFails(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'e5b'), entry({ plannedAmount: -1 })),
    )
  })

  it('דוחה פורמט חודש שגוי', async () => {
    await assertFails(setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'e6'), entry({ month: '2026-9' })))
    await assertFails(setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'e7'), entry({ month: 'ספטמבר' })))
  })

  it('דוחה סכום כמחרוזת', async () => {
    await assertFails(setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'e8'), entry({ actualAmount: '5000' })))
  })


  it('אי אפשר לשנות מי הזין את הרשומה', async () => {
    await assertFails(updateDoc(doc(as(PARTNER), 'budgets', BUDGET, 'entries', 'e1'), { addedBy: PARTNER }))
  })

  // בלי בדיקה כזו אפשר לשבור עדכון לגמרי ולא לשים לב, כי כל השאר מאמתות דחיות
  it('חבר יכול לעדכן סכום של שורה קיימת', async () => {
    await assertSucceeds(updateDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'e1'), { actualAmount: 6000 }))
  })
})

describe('entries query (list)', () => {
  it('חבר יכול להריץ את שאילתת החודש כשאין עדיין רשומות', async () => {
    const { getDocs, collection, query, where } = await import('firebase/firestore')
    await assertSucceeds(
      getDocs(query(
        collection(as(OWNER), 'budgets', BUDGET, 'entries'),
        where('budgetId', '==', BUDGET),
        where('month', '==', '2026-09'),
      )),
    )
  })

  it('חבר יכול להריץ את שאילתת החודש כשיש רשומות', async () => {
    const { getDocs, collection, query, where, setDoc: set } = await import('firebase/firestore')
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await set(doc(context.firestore(), 'budgets', BUDGET, 'entries', 'q1'), entry())
    })
    await assertSucceeds(
      getDocs(query(
        collection(as(OWNER), 'budgets', BUDGET, 'entries'),
        where('budgetId', '==', BUDGET),
        where('month', '==', '2026-09'),
      )),
    )
  })

  it('זר לא יכול להריץ את אותה שאילתה', async () => {
    const { getDocs, collection, query, where } = await import('firebase/firestore')
    await assertFails(
      getDocs(query(
        collection(as(STRANGER), 'budgets', BUDGET, 'entries'),
        where('budgetId', '==', BUDGET),
        where('month', '==', '2026-09'),
      )),
    )
  })
})

describe('recurring templates', () => {
  const template = (overrides = {}) => ({
    category: 'fixed',
    budgetGroup: 'fixed',
    name: 'שכר דירה',
    plannedAmount: 5500,
    actualAmount: 5500,
    startMonth: '2026-09',
    active: true,
    skipMonths: [],
    createdBy: OWNER,
    ...overrides,
  })

  it('חבר יוצר וקורא תבנית, זר לא', async () => {
    await assertSucceeds(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'recurring', 't1'), template()),
    )
    await assertFails(
      setDoc(doc(as(STRANGER), 'budgets', BUDGET, 'recurring', 't2'), template({ createdBy: STRANGER })),
    )
    await assertFails(getDoc(doc(as(STRANGER), 'budgets', BUDGET, 'recurring', 't1')))
  })

  it('דוחה תבנית עם קטגוריה או חודש לא חוקיים', async () => {
    await assertFails(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'recurring', 't3'), template({ category: 'x' })),
    )
    await assertFails(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'recurring', 't4'), template({ startMonth: '2026-9' })),
    )
  })

  it('אי אפשר להזיז את חודש ההתחלה של תבנית קיימת', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'budgets', BUDGET, 'recurring', 't5'), template())
    })
    await assertFails(
      updateDoc(doc(as(OWNER), 'budgets', BUDGET, 'recurring', 't5'), { startMonth: '2026-01' }),
    )
    await assertSucceeds(
      updateDoc(doc(as(OWNER), 'budgets', BUDGET, 'recurring', 't5'), { skipMonths: ['2026-10'] }),
    )
  })

  it('אפשר לכבות תבנית', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'budgets', BUDGET, 'recurring', 't6'), template())
    })
    await assertSucceeds(
      updateDoc(doc(as(OWNER), 'budgets', BUDGET, 'recurring', 't6'), { active: false }),
    )
  })
})

describe('רשומת שארית', () => {
  it('מתקבלת כקטגוריה חוקית', async () => {
    await assertSucceeds(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'u1'), entry({
        category: 'unplanned', budgetGroup: 'none', name: 'תיקון רכב', actualAmount: 1500,
      })),
    )
  })

  it('עדיין דוחה קטגוריה מומצאת', async () => {
    await assertFails(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'u2'), entry({ category: 'misc', budgetGroup: 'none' })),
    )
  })
})

describe('סוגי תקציב ותאריכים', () => {
  it('יצירת תקציב מחייבת סוג חוקי', async () => {
    await assertSucceeds(
      setDoc(doc(as(PARTNER), 'budgets', 't-ok'), {
        name: 'יוון', ownerUid: PARTNER, type: 'trip', frame: 12000,
      }),
    )
    await assertFails(
      setDoc(doc(as(PARTNER), 'budgets', 't-bad'), {
        name: 'יוון', ownerUid: PARTNER, type: 'vacation', frame: 12000,
      }),
    )
  })

  it('טיול חייב מסגרת מספרית', async () => {
    await assertFails(
      setDoc(doc(as(PARTNER), 'budgets', 't-noframe'), {
        name: 'יוון', ownerUid: PARTNER, type: 'trip',
      }),
    )
    await assertFails(
      setDoc(doc(as(PARTNER), 'budgets', 't-strframe'), {
        name: 'יוון', ownerUid: PARTNER, type: 'trip', frame: '12000',
      }),
    )
  })

  it('אי אפשר לשנות סוג של תקציב קיים', async () => {
    await assertFails(updateDoc(doc(as(OWNER), 'budgets', BUDGET), { type: 'trip' }))
  })

  // תקציבים שנוצרו לפני שהיה שדה type חייבים להישאר ניתנים לעדכון
  it('תקציב ישן בלי שדה type עדיין ניתן לעדכון', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'budgets', 'legacy'), { name: 'ישן', ownerUid: OWNER })
      await setDoc(doc(db, 'budgets', 'legacy', 'members', OWNER), { uid: OWNER, role: 'owner' })
    })
    await assertSucceeds(updateDoc(doc(as(OWNER), 'budgets', 'legacy'), { name: 'ישן ומעודכן' }))
  })

  it('מקבל קטגוריות טיול', async () => {
    await assertSucceeds(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'tr1'), entry({
        category: 'lodging', budgetGroup: 'none', name: 'מלון', date: '2026-09-04',
      })),
    )
  })

  // החודש שאחרי מותר מאז שמחזור חיוב נכנס לתמונה, ולכן המקרה שנבדק
  // כאן הוא מה שעדיין אינו מחזור: חודשיים משם
  it('תאריך שלא מתיישב עם החודש נדחה', async () => {
    await assertFails(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'tr2'), entry({
        category: 'lodging', budgetGroup: 'none', month: '2026-09', date: '2026-11-04',
      })),
    )
  })

  it('תאריך בפורמט שגוי נדחה', async () => {
    await assertFails(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'tr3'), entry({
        category: 'lodging', budgetGroup: 'none', date: '04/09/2026',
      })),
    )
  })

  it('רשומה בלי תאריך עדיין תקפה', async () => {
    await assertSucceeds(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'tr4'), entry({ category: 'fixed' })),
    )
  })
})

describe('שורה מסכמת של טיול', () => {
  const rollup = (overrides = {}) => entry({
    category: 'unplanned',
    budgetGroup: 'none',
    name: 'טיול: יוון',
    actualAmount: 4650,
    linkedTripId: 'trip-1',
    ...overrides,
  })

  it('חבר בתקציב הבית יכול לכתוב אותה', async () => {
    await assertSucceeds(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'trip_trip-1__2026-09'), rollup()),
    )
  })

  it('מי שאינו חבר בתקציב הבית לא יכול', async () => {
    await assertFails(
      setDoc(doc(as(STRANGER), 'budgets', BUDGET, 'entries', 'trip_trip-1__2026-09'), rollup({ addedBy: STRANGER })),
    )
  })

  it('שותף אחר יכול לעדכן את הסכום בלי לגעת במי שיצר', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'budgets', BUDGET, 'entries', 'trip_trip-1__2026-09'), rollup())
      await setDoc(doc(db, 'budgets', BUDGET, 'members', PARTNER), { uid: PARTNER, role: 'member' })
    })
    await assertSucceeds(
      updateDoc(doc(as(PARTNER), 'budgets', BUDGET, 'entries', 'trip_trip-1__2026-09'), { actualAmount: 5000 }),
    )
    await assertFails(
      updateDoc(doc(as(PARTNER), 'budgets', BUDGET, 'entries', 'trip_trip-1__2026-09'), { addedBy: PARTNER }),
    )
  })
})

describe('רישום מכשירים להתראות', () => {
  const TOKEN = 'fcm-token-abc123'

  it('כל אחד כותב וקורא רק את המכשירים של עצמו', async () => {
    await assertSucceeds(
      setDoc(doc(as(OWNER), 'users', OWNER, 'devices', TOKEN), { token: TOKEN }),
    )
    await assertSucceeds(getDoc(doc(as(OWNER), 'users', OWNER, 'devices', TOKEN)))
    await assertFails(getDoc(doc(as(PARTNER), 'users', OWNER, 'devices', TOKEN)))
    await assertFails(
      setDoc(doc(as(PARTNER), 'users', OWNER, 'devices', TOKEN), { token: TOKEN }),
    )
  })

  it('אנונימי לא נוגע בכלל', async () => {
    await assertFails(getDoc(doc(anon(), 'users', OWNER, 'devices', TOKEN)))
  })

  it('אפשר להסיר מכשיר של עצמך', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users', OWNER, 'devices', TOKEN), { token: TOKEN })
    })
    await assertFails(deleteDoc(doc(as(PARTNER), 'users', OWNER, 'devices', TOKEN)))
    await assertSucceeds(deleteDoc(doc(as(OWNER), 'users', OWNER, 'devices', TOKEN)))
  })
})

describe('עדכון שם החבר', () => {
  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'budgets', BUDGET, 'members', PARTNER), {
        uid: PARTNER, role: 'member',
      })
    })
  })

  it('אפשר להשלים את השם של עצמך', async () => {
    await assertSucceeds(
      updateDoc(doc(as(PARTNER), 'budgets', BUDGET, 'members', PARTNER), { displayName: 'נועה' }),
    )
  })

  it('אי אפשר לשנות שם של מישהו אחר', async () => {
    await assertFails(
      updateDoc(doc(as(PARTNER), 'budgets', BUDGET, 'members', OWNER), { displayName: 'נועה' }),
    )
  })

  it('אי אפשר להפוך את עצמך לבעלים דרך העדכון הזה', async () => {
    await assertFails(
      updateDoc(doc(as(PARTNER), 'budgets', BUDGET, 'members', PARTNER), {
        displayName: 'נועה', role: 'owner',
      }),
    )
  })

  it('אי אפשר להחליף זהות במסמך החבר', async () => {
    await assertFails(
      updateDoc(doc(as(PARTNER), 'budgets', BUDGET, 'members', PARTNER), {
        displayName: 'נועה', uid: OWNER,
      }),
    )
  })

  it('שם ארוך מדי נדחה', async () => {
    await assertFails(
      updateDoc(doc(as(PARTNER), 'budgets', BUDGET, 'members', PARTNER), {
        displayName: 'א'.repeat(61),
      }),
    )
  })
})

describe('קריאת מסמך שאינו קיים', () => {
  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'budgets', BUDGET, 'entries', 'קיים'), entry())
    })
  })

  // בלי זה, יצירת שורה מסכמת של טיול נכשלת: הלקוח בודק אם היא קיימת,
  // והכלל נשבר על מסמך שטרם נוצר
  it('חבר יכול לבדוק אם שורה קיימת בלי שזה ייחשב הפרה', async () => {
    await assertSucceeds(getDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'לא-קיים')))
  })

  it('זר עדיין לא קורא שורה שכן קיימת', async () => {
    await assertFails(getDoc(doc(as(STRANGER), 'budgets', BUDGET, 'entries', 'קיים')))
  })
})

describe('מחיקת תקציב', () => {
  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'budgets', BUDGET, 'entries', 'e1'), entry())
    })
  })

  it('הבעלים מוחק את התקציב ואת מה שתלוי בו', async () => {
    const db = as(OWNER)
    const batch = writeBatch(db)
    batch.delete(doc(db, 'budgets', BUDGET, 'entries', 'e1'))
    batch.delete(doc(db, 'users', OWNER, 'memberships', BUDGET))
    batch.delete(doc(db, 'budgets', BUDGET, 'members', OWNER))
    batch.delete(doc(db, 'budgets', BUDGET))
    await assertSucceeds(batch.commit())
  })

  it('מי שאינו הבעלים לא מוחק את התקציב', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'budgets', BUDGET, 'members', PARTNER), {
        uid: PARTNER, role: 'member',
      })
    })
    await assertFails(deleteDoc(doc(as(PARTNER), 'budgets', BUDGET)))
  })
})

describe('שורה מסכמת מקצה לקצה', () => {
  // מדמה בדיוק את מה ש-syncRollup עושה: בודק אם קיימת, ואז יוצר
  it('יצירה של שורה מסכמת חדשה עוברת', async () => {
    const db = as(OWNER)
    const ref = doc(db, 'budgets', BUDGET, 'entries', 'trip_abc__2026-09')

    const existing = await getDoc(ref)
    expect(existing.exists()).toBe(false)

    await assertSucceeds(setDoc(ref, {
      budgetId: BUDGET,
      month: '2026-09',
      category: 'unplanned',
      budgetGroup: 'none',
      name: 'טיול: איטליה',
      plannedAmount: 0,
      actualAmount: 5000,
      note: '',
      addedBy: OWNER,
      linkedTripId: 'abc',
    }))

    const after = await getDoc(ref)
    expect(after.data().actualAmount).toBe(5000)
  })
})

describe('מטרת חיסכון', () => {
  it('יצירה מחייבת סכום יעד מספרי', async () => {
    await assertSucceeds(
      setDoc(doc(as(PARTNER), 'budgets', 'g-ok'), {
        name: 'רכב', ownerUid: PARTNER, type: 'goal', frame: 20000,
      }),
    )
    await assertFails(
      setDoc(doc(as(PARTNER), 'budgets', 'g-bad'), {
        name: 'רכב', ownerUid: PARTNER, type: 'goal',
      }),
    )
  })

  it('מקבל הפקדה ומשיכה כקטגוריות', async () => {
    await assertSucceeds(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'g1'), entry({
        category: 'deposit', budgetGroup: 'none', name: 'הפקדה',
      })),
    )
    await assertSucceeds(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'g2'), entry({
        category: 'withdrawal', budgetGroup: 'none', name: 'משיכה',
      })),
    )
  })
})

describe('שורה מסכמת של מטרת חיסכון', () => {
  const rollup = (overrides = {}) => entry({
    category: 'fund',
    budgetGroup: 'savings',
    name: 'חיסכון: רכב חדש',
    plannedAmount: 0,
    actualAmount: 1500,
    linkedTripId: 'goal-1',
    ...overrides,
  })

  it('חבר בתקציב הבית יכול לכתוב אותה לקרן', async () => {
    await assertSucceeds(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'trip_goal-1__2026-09'), rollup()),
    )
  })

  it('עדכון הסכום בלי לגעת במי שיצר', async () => {
    const ref = doc(as(OWNER), 'budgets', BUDGET, 'entries', 'trip_goal-1__2026-09')
    await setDoc(ref, rollup())
    await assertSucceeds(updateDoc(ref, { actualAmount: 2500 }))
  })
})

describe('קישור תקציב מסגרת בדיעבד', () => {
  it('חבר יכול להוסיף קישור לתקציב קיים', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'budgets', 'goal-1'), {
        name: 'רכב', ownerUid: OWNER, type: 'goal', frame: 20000, linkedBudgetId: null,
      })
      await setDoc(doc(db, 'budgets', 'goal-1', 'members', OWNER), { uid: OWNER, role: 'owner' })
    })
    await assertSucceeds(
      updateDoc(doc(as(OWNER), 'budgets', 'goal-1'), { linkedBudgetId: BUDGET }),
    )
    await assertFails(
      updateDoc(doc(as(STRANGER), 'budgets', 'goal-1'), { linkedBudgetId: BUDGET }),
    )
  })
})

describe('קיבוץ שורות בתוך קטגוריה', () => {
  it('שם קיבוץ תקין מתקבל', async () => {
    await assertSucceeds(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'g-ok'), entry({ groupKey: 'קניות בסופר' })),
    )
  })

  it('רשומה בלי קיבוץ ממשיכה לעבוד', async () => {
    await assertSucceeds(setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'g-none'), entry()))
  })

  it('שם ריק או ארוך מדי נדחה', async () => {
    await assertFails(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'g-empty'), entry({ groupKey: '' })),
    )
    await assertFails(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'g-long'), entry({ groupKey: 'א'.repeat(41) })),
    )
  })

  it('שם שאינו מחרוזת נדחה', async () => {
    await assertFails(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'g-num'), entry({ groupKey: 7 })),
    )
  })
})

describe('שמות קבוצות שנשמרים על התקציב', () => {
  it('רשימה קצרה מתקבלת', async () => {
    await assertSucceeds(
      updateDoc(doc(as(OWNER), 'budgets', BUDGET), { groupNames: ['סופר', 'דלק'] }),
    )
  })

  // בלי תקרה זהו מקום אחסון חופשי על מסמך שכל חבר כותב אליו
  it('רשימה ארוכה מדי נדחית', async () => {
    const many = Array.from({ length: 31 }, (_, index) => `ק${index}`)
    await assertFails(updateDoc(doc(as(OWNER), 'budgets', BUDGET), { groupNames: many }))
  })

  it('מה שאינו רשימה נדחה', async () => {
    await assertFails(
      updateDoc(doc(as(OWNER), 'budgets', BUDGET), { groupNames: 'סופר' }),
    )
  })

  it('זר אינו כותב כלום', async () => {
    await assertFails(
      updateDoc(doc(as(STRANGER), 'budgets', BUDGET), { groupNames: ['סופר'] }),
    )
  })
})

/**
 * מחזור חיוב אינו חודש בלוח. עם חיוב ב-10, מחזור נובמבר רץ עד 10.12,
 * ולכן קנייה מה-5 בדצמבר שייכת לנובמבר ונכתבת אליו
 */
describe('תאריך שנופל במחזור של החודש שלפניו', () => {
  it('תחילת דצמבר נכתבת למחזור נובמבר', async () => {
    await assertSucceeds(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'd-cycle'),
        entry({ month: '2026-11', date: '2026-12-05' })),
    )
  })

  it('וגם מעבר שנה', async () => {
    await assertSucceeds(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'd-year'),
        entry({ month: '2026-12', date: '2027-01-05' })),
    )
  })

  it('אותו חודש ממשיך לעבוד', async () => {
    await assertSucceeds(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'd-same'),
        entry({ month: '2026-11', date: '2026-11-20' })),
    )
  })

  // שני חודשים משם זו טעות ולא מחזור
  it('חודשיים קדימה נדחה', async () => {
    await assertFails(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'd-far'),
        entry({ month: '2026-11', date: '2027-01-05' })),
    )
  })

  it('וגם תאריך שקודם לחודש', async () => {
    await assertFails(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'd-back'),
        entry({ month: '2026-12', date: '2026-11-20' })),
    )
  })

  it('וגם דצמבר אל ינואר של אותה שנה', async () => {
    await assertFails(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'd-wrap'),
        entry({ month: '2026-12', date: '2026-01-05' })),
    )
  })
})

/**
 * ההעברה בפועל: כתיבה למזהה חדש ומחיקה של הישן, כי המזהה נושא את
 * החודש. נבדק כאן כי זה מה שמסך השיוך מריץ על נתונים אמיתיים
 */
describe('העברת רשומה לחודש אחר', () => {
  const move = (db, from, to, data) => {
    const batch = writeBatch(db)
    batch.set(doc(db, 'budgets', BUDGET, 'entries', to), data)
    batch.delete(doc(db, 'budgets', BUDGET, 'entries', from))
    return batch.commit()
  }

  it('רשומה שלי עוברת', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'budgets', BUDGET, 'entries', '2026-12_leisure_a'),
        entry({ month: '2026-12', date: '2026-12-05' }),
      )
    })
    await assertSucceeds(move(
      as(OWNER), '2026-12_leisure_a', '2026-11_leisure_b',
      entry({ month: '2026-11', date: '2026-12-05' }),
    ))
  })

  /**
   * המקרה שבאמת מסוכן: שורה שהשותף אישר. מי שהזין חייב להישמר,
   * אחרת ההעברה הייתה מייחסת לי את מה שהוא הזין, ובאצווה אחת
   * נכשלות מאתיים שורות יחד עם השורה הזו
   */
  it('וגם רשומה שהשותף הזין, בלי לגנוב לו אותה', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'budgets', BUDGET, 'members', PARTNER), { uid: PARTNER, role: 'member' })
      await setDoc(
        doc(db, 'budgets', BUDGET, 'entries', '2026-12_leisure_p'),
        entry({ month: '2026-12', date: '2026-12-05', addedBy: PARTNER }),
      )
    })
    await assertSucceeds(move(
      as(OWNER), '2026-12_leisure_p', '2026-11_leisure_q',
      entry({ month: '2026-11', date: '2026-12-05', addedBy: PARTNER }),
    ))
  })

  it('אבל לא אל מי שאינו בתקציב', async () => {
    await assertFails(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'm-stranger'),
        entry({ month: '2026-11', date: '2026-12-05', addedBy: STRANGER })),
    )
  })
})

describe('מתי הרשומה נכנסה לאפליקציה', () => {
  it('חותמת זמן מתקבלת', async () => {
    await assertSucceeds(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'a-ok'), entry({ addedAt: past() })),
    )
  })

  // לשורות שנכתבו לפני השדה אין אותו, ולעולם לא יהיה
  it('רשומה בלי חותמת ממשיכה לעבוד', async () => {
    await assertSucceeds(setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'a-none'), entry()))
  })

  it('מה שאינו חותמת נדחה', async () => {
    await assertFails(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'a-str'), entry({ addedAt: '2026-11-11' })),
    )
    await assertFails(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'a-num'), entry({ addedAt: 1762819200 })),
    )
  })
})

describe('רשומות כתת אוסף של התקציב', () => {
  const nested = (id) => doc(as(OWNER), 'budgets', BUDGET, 'entries', id)
  // התקציב בנתיב, ולכן אינו שדה במסמך
  const item = (overrides = {}) => {
    const base = entry(overrides)
    delete base.budgetId
    return base
  }

  it('חבר בתקציב כותב וקורא', async () => {
    await assertSucceeds(setDoc(nested('n1'), item()))
    await assertSucceeds(getDoc(nested('n1')))
  })

  it('מי שאינו חבר נחסם בשני הכיוונים', async () => {
    const his = doc(as(STRANGER), 'budgets', BUDGET, 'entries', 'n2')
    await assertFails(setDoc(his, item({ addedBy: STRANGER })))
    await assertFails(getDoc(his))
  })

  it('הולידציה נשמרה', async () => {
    await assertFails(setDoc(nested('n3'), item({ category: 'crypto' })))
    await assertFails(setDoc(nested('n4'), item({ plannedAmount: -1 })))
    await assertFails(setDoc(nested('n5'), item({ month: 'ספטמבר' })))
    await assertFails(setDoc(nested('n6'), item({ date: '2026-08-02' })))
    await assertFails(setDoc(nested('n7'), item({ groupKey: '' })))
  })

  it('תאריך שמתיישב עם החודש מתקבל', async () => {
    await assertSucceeds(setDoc(nested('n8'), item({ date: '2026-09-02' })))
  })

  it('אי אפשר לזייף מי הזין, לא ביצירה ולא בעדכון', async () => {
    await assertFails(setDoc(nested('n9'), item({ addedBy: PARTNER })))
    await setDoc(nested('n10'), item())
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'budgets', BUDGET, 'members', PARTNER), {
        uid: PARTNER, role: 'member',
      })
    })
    const asPartner = doc(as(PARTNER), 'budgets', BUDGET, 'entries', 'n10')
    await assertSucceeds(updateDoc(asPartner, { actualAmount: 6000 }))
    await assertFails(updateDoc(asPartner, { addedBy: PARTNER }))
  })

  it('קריאה של מסמך שאינו קיים אינה נכשלת', async () => {
    await assertSucceeds(getDoc(nested('אין-כזה')))
  })

  it('שורה מסכמת של טיול נכתבת לתת האוסף של תקציב הבית', async () => {
    await assertSucceeds(setDoc(nested('trip_t1__2026-09'), item({
      category: 'unplanned', budgetGroup: 'none', name: 'טיול: יוון', linkedTripId: 't1',
    })))
  })
})

describe('מיגרציה: העתקת רשומות של שותף', () => {
  it('חבר מעתיק רשומה שהשותף הזין, ושומר על מי שהזין אותה', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'budgets', BUDGET, 'members', PARTNER), {
        uid: PARTNER, role: 'member',
      })
    })
    const body = entry({ addedBy: PARTNER })
    delete body.budgetId
    // זה בדיוק מה שהמיגרציה עושה: הבעלים כותב שורה של השותף
    await assertSucceeds(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'copied'), body),
    )
  })
})

describe('מיגרציה: אצווה גדולה', () => {
  it('אצווה של 150 רשומות משני מחברים עוברת', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'budgets', BUDGET, 'members', PARTNER), {
        uid: PARTNER, role: 'member',
      })
    })

    // כל כתיבה גוררת בדיקת חברות, ולכן זו גם בדיקה שהאצווה לא חורגת
    // ממספר הגישות למסמכים שמותר בכלל אחד
    const db = as(OWNER)
    const batch = writeBatch(db)
    for (let index = 0; index < 150; index += 1) {
      const body = entry({ addedBy: index % 2 ? PARTNER : OWNER, name: `שורה ${index}` })
      delete body.budgetId
      batch.set(doc(db, 'budgets', BUDGET, 'entries', `bulk-${index}`), body)
    }
    await assertSucceeds(batch.commit())
  })

  it('אי אפשר לייחס רשומה למי שאינו חבר בתקציב', async () => {
    const body = entry({ addedBy: STRANGER })
    delete body.budgetId
    await assertFails(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'forged'), body),
    )
  })
})

describe('מועד חיוב', () => {
  const household = (overrides = {}) => ({
    name: 'הבית', ownerUid: PARTNER, type: 'household', ...overrides,
  })

  it('יום תקין מתקבל, וגם היעדר השדה', async () => {
    await assertSucceeds(setDoc(doc(as(PARTNER), 'budgets', 'b-10'), household({ billingDay: 10 })))
    await assertSucceeds(setDoc(doc(as(PARTNER), 'budgets', 'b-none'), household()))
  })

  it('יום שאינו קיים בכל חודש נדחה', async () => {
    await assertFails(setDoc(doc(as(PARTNER), 'budgets', 'b-31'), household({ billingDay: 31 })))
    await assertFails(setDoc(doc(as(PARTNER), 'budgets', 'b-0'), household({ billingDay: 0 })))
    await assertFails(setDoc(doc(as(PARTNER), 'budgets', 'b-str'), household({ billingDay: '10' })))
  })

  it('חבר יכול לשנות אותו אחר כך', async () => {
    await assertSucceeds(updateDoc(doc(as(OWNER), 'budgets', BUDGET), { billingDay: 15 }))
    await assertFails(updateDoc(doc(as(OWNER), 'budgets', BUDGET), { billingDay: 31 }))
  })
})

describe('סכום בסיס מתוכנן', () => {
  it('מספר אי שלילי מתקבל, וגם היעדר השדה', async () => {
    await assertSucceeds(setDoc(doc(as(PARTNER), 'budgets', 'b-base'), {
      name: 'הבית', ownerUid: PARTNER, type: 'household', baseAmount: 20000,
    }))
    await assertSucceeds(updateDoc(doc(as(OWNER), 'budgets', BUDGET), { baseAmount: 0 }))
  })

  it('סכום שלילי או טקסט נדחים', async () => {
    await assertFails(updateDoc(doc(as(OWNER), 'budgets', BUDGET), { baseAmount: -1 }))
    await assertFails(updateDoc(doc(as(OWNER), 'budgets', BUDGET), { baseAmount: '20000' }))
  })
})

describe('יחסי החלוקה והיסטוריית התוכנית', () => {
  it('שלושה יחסים בין 0 ל-1 מתקבלים', async () => {
    await assertSucceeds(updateDoc(doc(as(OWNER), 'budgets', BUDGET), {
      ratios: { fixed: 0.4, leisure: 0.4, savings: 0.2 },
    }))
    await assertSucceeds(updateDoc(doc(as(OWNER), 'budgets', BUDGET), {
      ratios: { fixed: 0.5, leisure: 0.3, savings: 0.2 },
    }))
  })

  it('יחס שלילי, מעל 1 או טקסט נדחה', async () => {
    for (const ratios of [
      { fixed: -0.1, leisure: 0.9, savings: 0.2 },
      { fixed: 1.4, leisure: 0, savings: 0 },
      { fixed: '0.5', leisure: 0.3, savings: 0.2 },
    ]) {
      await assertFails(updateDoc(doc(as(OWNER), 'budgets', BUDGET), { ratios }))
    }
    await assertFails(updateDoc(doc(as(OWNER), 'budgets', BUDGET), { ratios: 'חצי' }))
  })

  it('היסטוריה נשמרת, אבל לא כמקום אחסון חופשי', async () => {
    await assertSucceeds(updateDoc(doc(as(OWNER), 'budgets', BUDGET), {
      planHistory: [
        { from: '0000-00', baseAmount: 20000, ratios: { fixed: 0.5, leisure: 0.3, savings: 0.2 } },
        { from: '2026-11', baseAmount: 22000, ratios: { fixed: 0.4, leisure: 0.4, savings: 0.2 } },
      ],
    }))
    const many = Array.from({ length: 61 }, (unused, index) => ({ from: `20${index}-01` }))
    await assertFails(updateDoc(doc(as(OWNER), 'budgets', BUDGET), { planHistory: many }))
    await assertFails(updateDoc(doc(as(OWNER), 'budgets', BUDGET), { planHistory: 'כלום' }))
  })

  it('זר אינו יכול לשנות את החלוקה', async () => {
    await assertFails(updateDoc(doc(as(STRANGER), 'budgets', BUDGET), {
      ratios: { fixed: 0.9, leisure: 0.05, savings: 0.05 },
    }))
  })
})

describe('הפקדה מהיתרה', () => {
  it('הדגל מתקבל כשהוא אמת', async () => {
    const body = entry({ category: 'fund', budgetGroup: 'savings', fromRemainder: true })
    delete body.budgetId
    await assertSucceeds(setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'r1'), body))
  })

  it('שקר או ערך שאינו בוליאני נדחים', async () => {
    for (const value of [false, 'true', 1]) {
      const body = entry({ category: 'fund', budgetGroup: 'savings', fromRemainder: value })
      delete body.budgetId
      await assertFails(setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'r2'), body))
    }
  })
})

describe('הוצאה חד פעמית', () => {
  it('הדגל מתקבל כשהוא אמת, עם הערה', async () => {
    const body = entry({ oneOff: true, note: 'ניתוח לכלבה' })
    delete body.budgetId
    await assertSucceeds(setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'o1'), body))
  })

  it('שקר או ערך שאינו בוליאני נדחים', async () => {
    for (const value of [false, 'true', 1]) {
      const body = entry({ oneOff: value })
      delete body.budgetId
      await assertFails(setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'o2'), body))
    }
  })

  it('הערה ארוכה מדי נדחית', async () => {
    const body = entry({ note: 'א'.repeat(201) })
    delete body.budgetId
    await assertFails(setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'o3'), body))
  })
})

describe('פרופיל משתמש', () => {
  it('כותבים רק את הפרופיל של עצמכם', async () => {
    await assertSucceeds(setDoc(doc(as(OWNER), 'users', OWNER), { displayName: 'דניאל', tone: 'a1' }))
    await assertFails(setDoc(doc(as(OWNER), 'users', PARTNER), { displayName: 'נועה' }))
  })

  it('שותף יכול לקרוא פרופיל, אחרת לא היה רואה מי הזין שורה', async () => {
    await setDoc(doc(as(OWNER), 'users', OWNER), { displayName: 'דניאל', tone: 'a1' })
    await assertSucceeds(getDoc(doc(as(PARTNER), 'users', OWNER)))
  })

  it('אי אפשר לסרוק את כל המשתמשים', async () => {
    const { getDocs, collection } = await import('firebase/firestore')
    await assertFails(getDocs(collection(as(STRANGER), 'users')))
  })

  it('שם ארוך מדי או גוון שאינו מחרוזת נדחים', async () => {
    await assertFails(setDoc(doc(as(OWNER), 'users', OWNER), { displayName: 'א'.repeat(61) }))
    await assertFails(setDoc(doc(as(OWNER), 'users', OWNER), { displayName: 'דניאל', tone: 7 }))
  })

  it('מי שאינו מחובר לא קורא ולא כותב', async () => {
    const anon = testEnv.unauthenticatedContext().firestore()
    await assertFails(getDoc(doc(anon, 'users', OWNER)))
    await assertFails(setDoc(doc(anon, 'users', OWNER), { displayName: 'זר' }))
  })
})

describe('יצירת תקציב עם מזהה קריא', () => {
  it('מזהה קריא מתקבל כמו כל מזהה אחר', async () => {
    await assertSucceeds(setDoc(doc(as(PARTNER), 'budgets', 'trip_איטליה_qkmubg'), {
      name: 'איטליה', ownerUid: PARTNER, type: 'trip', frame: 5000, linkedBudgetId: null,
    }))
  })

  it('שדה rekeyedFrom אינו מפריע לוולידציה', async () => {
    await assertSucceeds(setDoc(doc(as(PARTNER), 'budgets', 'household_הבית_x1'), {
      name: 'הבית', ownerUid: PARTNER, type: 'household',
      billingDay: 10, baseAmount: 20000, rekeyedFrom: 'oldRandomId',
    }))
  })
})

describe('מייל לקריאה אנושית', () => {
  const MAIL = 'partner@example.com'

  it('הבעלים שומר את המייל שלו על התקציב', async () => {
    await assertSucceeds(setDoc(doc(asEmail(PARTNER, MAIL), 'budgets', 'b-mail'), {
      name: 'הבית', ownerUid: PARTNER, type: 'household', ownerEmail: MAIL,
    }))
  })

  it('אי אפשר לשתול מייל של מישהו אחר', async () => {
    await assertFails(setDoc(doc(asEmail(PARTNER, MAIL), 'budgets', 'b-fake'), {
      name: 'הבית', ownerUid: PARTNER, type: 'household',
      ownerEmail: 'someone.else@example.com',
    }))
  })

  it('תקציב בלי השדה ממשיך לעבוד', async () => {
    await assertSucceeds(updateDoc(doc(as(OWNER), 'budgets', BUDGET), { name: 'הבית שלנו' }))
  })

  it('חבר שומר את המייל שלו במסמך החברות', async () => {
    const mine = 'owner@example.com'
    await assertSucceeds(updateDoc(doc(asEmail(OWNER, mine), 'budgets', BUDGET, 'members', OWNER), {
      displayName: 'דניאל', email: mine,
    }))
    await assertFails(updateDoc(doc(asEmail(OWNER, mine), 'budgets', BUDGET, 'members', OWNER), {
      displayName: 'דניאל', email: 'someone.else@example.com',
    }))
  })
})

describe('רשימת חברים לתצוגה', () => {
  it('חבר מעדכן את הרשימה', async () => {
    await assertSucceeds(updateDoc(doc(as(OWNER), 'budgets', BUDGET), {
      memberEmails: ['a@example.com', 'b@example.com'],
    }))
  })

  it('רשימה ארוכה מדי או שאינה רשימה נדחות', async () => {
    await assertFails(updateDoc(doc(as(OWNER), 'budgets', BUDGET), {
      memberEmails: Array.from({ length: 21 }, (_, i) => `u${i}@example.com`),
    }))
    await assertFails(updateDoc(doc(as(OWNER), 'budgets', BUDGET), {
      memberEmails: 'a@example.com',
    }))
  })

  it('מי שאינו חבר לא נוגע בה', async () => {
    await assertFails(updateDoc(doc(as(STRANGER), 'budgets', BUDGET), {
      memberEmails: ['hacker@example.com'],
    }))
  })
})

describe('סיום לחיוב קבוע', () => {
  const template = (extra = {}) => ({
    category: 'fixed', budgetGroup: 'fixed', name: 'שכר דירה',
    plannedAmount: 5200, actualAmount: 5200, startMonth: '2026-09',
    active: true, skipMonths: [], createdBy: OWNER, ...extra,
  })

  it('חודש סיום תקין מתקבל, וגם היעדרו', async () => {
    await assertSucceeds(setDoc(doc(as(OWNER), 'budgets', BUDGET, 'recurring', 't1'),
      template({ endMonth: '2027-08' })))
    await assertSucceeds(setDoc(doc(as(OWNER), 'budgets', BUDGET, 'recurring', 't2'),
      template()))
  })

  it('סיום לפני ההתחלה או בפורמט שגוי נדחה', async () => {
    await assertFails(setDoc(doc(as(OWNER), 'budgets', BUDGET, 'recurring', 't3'),
      template({ endMonth: '2026-08' })))
    await assertFails(setDoc(doc(as(OWNER), 'budgets', BUDGET, 'recurring', 't4'),
      template({ endMonth: 'אוגוסט' })))
  })
})

describe('חיוב שיורד ישירות מהחשבון', () => {
  const template = (extra = {}) => ({
    category: 'fixed', budgetGroup: 'fixed', name: 'שכר דירה',
    plannedAmount: 5200, actualAmount: 5200, startMonth: '2026-09',
    active: true, skipMonths: [], createdBy: OWNER, ...extra,
  })

  it('הדגל מתקבל כשהוא אמת, וגם כשאינו קיים', async () => {
    await assertSucceeds(setDoc(doc(as(OWNER), 'budgets', BUDGET, 'recurring', 'o1'),
      template({ offCard: true })))
    await assertSucceeds(setDoc(doc(as(OWNER), 'budgets', BUDGET, 'recurring', 'o2'),
      template()))
  })

  it('שקר או ערך שאינו בוליאני נדחים', async () => {
    await assertFails(setDoc(doc(as(OWNER), 'budgets', BUDGET, 'recurring', 'o3'),
      template({ offCard: false })))
    await assertFails(setDoc(doc(as(OWNER), 'budgets', BUDGET, 'recurring', 'o4'),
      template({ offCard: 'yes' })))
  })
})

describe('שורה מיובאת', () => {
  const imported = (extra = {}) => {
    const base = entry({ date: '2026-09-03', groupKey: 'שופרסל דיל', imported: true, ...extra })
    delete base.budgetId
    return base
  }

  it('נכתבת כמו כל שורה, עם תאריך שמתיישב עם החודש', async () => {
    await assertSucceeds(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'imp_1'), imported()),
    )
  })

  it('תאריך שאינו מתיישב עם החודש נדחה גם בייבוא', async () => {
    await assertFails(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'imp_2'),
        imported({ date: '2026-08-03' })),
    )
  })

  it('הדגל חייב להיות אמת אם הוא קיים', async () => {
    await assertFails(
      setDoc(doc(as(OWNER), 'budgets', BUDGET, 'entries', 'imp_3'),
        imported({ imported: false })),
    )
  })
})

describe('הוצאה ממתינה בתיבה', () => {
  const capture = (overrides = {}) => ({
    name: 'סופר',
    amount: 50,
    date: '2026-11-11',
    source: 'shortcut',
    createdBy: OWNER,
    ...overrides,
  })

  const at = (uid, itemId) => doc(as(uid), 'budgets', BUDGET, 'inbox', itemId)

  it('חבר קולט וקורא; זר לא נוגע', async () => {
    await assertSucceeds(setDoc(at(OWNER, 'cap_1'), capture()))
    await assertSucceeds(getDoc(at(OWNER, 'cap_1')))
    await assertFails(getDoc(at(STRANGER, 'cap_1')))
    await assertFails(setDoc(at(STRANGER, 'cap_2'), capture({ createdBy: STRANGER })))
  })

  it('סכום חייב להיות חיובי', async () => {
    await assertFails(setDoc(at(OWNER, 'cap_3'), capture({ amount: 0 })))
    await assertFails(setDoc(at(OWNER, 'cap_4'), capture({ amount: -5 })))
    await assertFails(setDoc(at(OWNER, 'cap_5'), capture({ amount: '50' })))
  })

  it('תאריך בפורמט מלא בלבד', async () => {
    await assertFails(setDoc(at(OWNER, 'cap_6'), capture({ date: '2026-11' })))
  })

  it('הניחוש הוא הוצאה ולא הכנסה', async () => {
    await assertSucceeds(
      setDoc(at(OWNER, 'cap_7'), capture({ suggestedCategory: 'leisure' })),
    )
    await assertFails(
      setDoc(at(OWNER, 'cap_8'), capture({ suggestedCategory: 'income' })),
    )
  })

  it('אי אפשר לייחס קליטה למישהו אחר', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'budgets', BUDGET, 'members', PARTNER),
        { uid: PARTNER, role: 'member' },
      )
    })
    await assertFails(setDoc(at(OWNER, 'cap_9'), capture({ createdBy: PARTNER })))
  })

  it('אישור הוא כתיבה אחת: הרשומה נכתבת והשורה הממתינה נמחקת', async () => {
    await assertSucceeds(setDoc(at(OWNER, 'cap_10'), capture()))
    const db = as(OWNER)
    const batch = writeBatch(db)
    batch.set(doc(db, 'budgets', BUDGET, 'entries', 'from_cap_10'), entry({
      category: 'leisure',
      budgetGroup: 'leisure',
      name: 'סופר',
      month: '2026-11',
      date: '2026-11-11',
      plannedAmount: 0,
      actualAmount: 50,
    }))
    batch.delete(doc(db, 'budgets', BUDGET, 'inbox', 'cap_10'))
    await assertSucceeds(batch.commit())
  })

  it('שותף מאשר או מתעלם ממה שנקלט בטלפון השני', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'budgets', BUDGET, 'members', PARTNER), { uid: PARTNER, role: 'member' })
      await setDoc(doc(db, 'budgets', BUDGET, 'inbox', 'cap_11'), capture())
    })
    await assertSucceeds(getDoc(at(PARTNER, 'cap_11')))
    await assertSucceeds(deleteDoc(at(PARTNER, 'cap_11')))
  })
})

describe('אסימון הקליטה', () => {
  const token = (value) => ({
    name: 'משפחתי', ownerUid: OWNER, type: 'household', captureToken: value,
  })

  it('חבר קובע אסימון באורך הנכון', async () => {
    await assertSucceeds(
      setDoc(doc(as(OWNER), 'budgets', BUDGET), token('a'.repeat(32))),
    )
  })

  it('אורך אחר נדחה, אחרת זה שדה טקסט חופשי על מסמך משותף', async () => {
    await assertFails(setDoc(doc(as(OWNER), 'budgets', BUDGET), token('a'.repeat(31))))
    await assertFails(setDoc(doc(as(OWNER), 'budgets', BUDGET), token('a'.repeat(200))))
    await assertFails(setDoc(doc(as(OWNER), 'budgets', BUDGET), token(12345)))
  })

  it('זר אינו קורא את האסימון, כי הוא אינו קורא את התקציב', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'budgets', BUDGET), token('b'.repeat(32)))
    })
    await assertSucceeds(getDoc(doc(as(OWNER), 'budgets', BUDGET)))
    await assertFails(getDoc(doc(as(STRANGER), 'budgets', BUDGET)))
  })

  it('תקציב בלי אסימון נשאר תקין: הוא נוצר רק בלחיצה', async () => {
    await assertSucceeds(
      setDoc(doc(as(OWNER), 'budgets', BUDGET), {
        name: 'משפחתי', ownerUid: OWNER, type: 'household',
      }),
    )
  })
})

/**
 * מה שביקורת האבטחה מצאה פתוח.
 *
 * כל בדיקה כאן נכשלת מול הכללים שהיו לפני התיקון, וזו כל הסיבה
 * שהיא קיימת: היא מתארת תקיפה שעבדה, ולא התנהגות שנראתה נכונה.
 */
describe('ביקורת: ניצול הזמנה', () => {
  async function seedCode(code, data = {}) {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'invites', code), {
        budgetId: BUDGET,
        createdBy: OWNER,
        active: true,
        expiresAt: future(),
        ...data,
      })
    })
  }

  /** ההצטרפות כפי שהלקוח מבצע אותה: חברות, מצביע וכיבוי בכתיבה אחת. */
  function joinBatch(db, uid, code, overrides = {}) {
    const batch = writeBatch(db)
    batch.set(doc(db, 'budgets', BUDGET, 'members', uid), {
      uid, role: 'member', inviteCode: code, ...overrides,
    })
    batch.set(doc(db, 'users', uid, 'memberships', BUDGET), { budgetId: BUDGET })
    batch.update(doc(db, 'invites', code), { active: false, usedBy: uid })
    return batch.commit()
  }

  it('הצטרפות שאינה מכבה את הקוד נדחית', async () => {
    await seedCode('UNBURNED')
    // בלי הכיבוי הקוד נשאר פעיל, וזה מה שהפך אותו לרב פעמי
    await assertFails(
      setDoc(doc(as(PARTNER), 'budgets', BUDGET, 'members', PARTNER), {
        uid: PARTNER, role: 'member', inviteCode: 'UNBURNED',
      }),
    )
  })

  it('הצטרפות שמכבה את הקוד על שם מישהו אחר נדחית', async () => {
    await seedCode('WRONGUSER')
    const db = as(PARTNER)
    const batch = writeBatch(db)
    batch.set(doc(db, 'budgets', BUDGET, 'members', PARTNER), {
      uid: PARTNER, role: 'member', inviteCode: 'WRONGUSER',
    })
    batch.update(doc(db, 'invites', 'WRONGUSER'), { active: false, usedBy: STRANGER })
    await assertFails(batch.commit())
  })

  it('קוד אחד מצרף אדם אחד, והשני נחסם', async () => {
    await seedCode('ONCEONLY')
    await assertSucceeds(joinBatch(as(PARTNER), PARTNER, 'ONCEONLY'))
    await assertFails(joinBatch(as(STRANGER), STRANGER, 'ONCEONLY'))
  })

  it('אי אפשר להצטרף בתפקיד בעלים', async () => {
    await seedCode('ROLECODE')
    await assertFails(joinBatch(as(PARTNER), PARTNER, 'ROLECODE', { role: 'owner' }))
  })

  it('זר אינו מכבה הזמנה של אחרים', async () => {
    await seedCode('NOTYOURS')
    await assertFails(updateDoc(doc(as(STRANGER), 'invites', 'NOTYOURS'), { active: false }))
  })

  it('מי שיצר את ההזמנה מבטל אותה', async () => {
    await seedCode('MYCODE')
    await assertSucceeds(updateDoc(doc(as(OWNER), 'invites', 'MYCODE'), { active: false }))
  })

  it('הכיבוי אינו מקום לשדות חופשיים', async () => {
    await seedCode('JUNKCODE')
    const db = as(PARTNER)
    const batch = writeBatch(db)
    batch.set(doc(db, 'budgets', BUDGET, 'members', PARTNER), {
      uid: PARTNER, role: 'member', inviteCode: 'JUNKCODE',
    })
    batch.update(doc(db, 'invites', 'JUNKCODE'), {
      active: false, usedBy: PARTNER, junk: 'ד'.repeat(1000),
    })
    await assertFails(batch.commit())
  })
})

describe('ביקורת: תוקף ההזמנה', () => {
  it('שבוע מתקבל', async () => {
    await assertSucceeds(
      setDoc(doc(as(OWNER), 'invites', 'WEEKCODE'), {
        budgetId: BUDGET,
        createdBy: OWNER,
        active: true,
        expiresAt: Timestamp.fromMillis(Date.now() + 7 * 24 * 60 * 60 * 1000),
      }),
    )
  })

  it('תוקף רחוק נדחה, אחרת קוד אחד הוא דלת פתוחה לתמיד', async () => {
    await assertFails(
      setDoc(doc(as(OWNER), 'invites', 'FOREVER'), {
        budgetId: BUDGET,
        createdBy: OWNER,
        active: true,
        expiresAt: Timestamp.fromMillis(Date.now() + 100 * 365 * 24 * 60 * 60 * 1000),
      }),
    )
  })
})

describe('ביקורת: מסמך החבר של הבעלים', () => {
  it('הבעלים יוצר את עצמו כבעלים', async () => {
    const db = as(STRANGER)
    await assertSucceeds(
      setDoc(doc(db, 'budgets', 'mine'), { name: 'שלי', ownerUid: STRANGER, type: 'household' }),
    )
    await assertSucceeds(
      setDoc(doc(db, 'budgets', 'mine', 'members', STRANGER), { uid: STRANGER, role: 'owner' }),
    )
  })

  it('תפקיד שאינו תואם את דרך ההצטרפות נדחה', async () => {
    const db = as(STRANGER)
    await assertSucceeds(
      setDoc(doc(db, 'budgets', 'mine2'), { name: 'שלי', ownerUid: STRANGER, type: 'household' }),
    )
    await assertFails(
      setDoc(doc(db, 'budgets', 'mine2', 'members', STRANGER), { uid: STRANGER, role: 'member' }),
    )
  })
})

describe('ביקורת: שם התקציב בעדכון', () => {
  it('שם ארוך נדחה גם בעדכון, לא רק ביצירה', async () => {
    await assertFails(
      updateDoc(doc(as(OWNER), 'budgets', BUDGET), { name: 'ב'.repeat(5000) }),
    )
  })

  it('שם ריק נדחה', async () => {
    await assertFails(updateDoc(doc(as(OWNER), 'budgets', BUDGET), { name: '' }))
  })

  it('שינוי שם תקין עובר', async () => {
    await assertSucceeds(updateDoc(doc(as(OWNER), 'budgets', BUDGET), { name: 'משפחתי החדש' }))
  })

  it('עדכון שאינו נוגע בשם אינו נבדק עליו', async () => {
    // תקציב ותיק עם שם שאינו עומד בכלל של היום. עדכון של שדה אחר
    // חייב להמשיך לעבוד, אחרת הכלל נועל את התקציב לנצח
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'budgets', 'legacy'), {
        name: 'ב'.repeat(300), ownerUid: OWNER, type: 'household',
      })
      await setDoc(doc(context.firestore(), 'budgets', 'legacy', 'members', OWNER), { uid: OWNER })
    })
    await assertSucceeds(updateDoc(doc(as(OWNER), 'budgets', 'legacy'), { billingDay: 10 }))
  })
})

/**
 * שתי דרכי ההצטרפות, כפי שהלקוח כותב אותן בדיוק.
 *
 * הבדיקות למעלה בודקות את הכלל. אלה בודקות שהכלל מתיר את הקוד שרץ
 * באמת, שדה בשדה. כלל שמהדק יותר ממה שהלקוח כותב אינו נראה בבדיקה
 * שבונה מסמך מינימלי, והוא נראה מיד בפרודקשן: אף אחד לא מצליח להצטרף.
 */
describe('ביקורת: הצטרפות אמיתית, שדה בשדה', () => {
  it('joinBudgetWithInvite עובר כמו שהוא', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'invites', 'REALCODE'), {
        budgetId: BUDGET,
        createdBy: OWNER,
        active: true,
        createdAt: serverTimestamp(),
        expiresAt: future(),
      })
    })

    const db = asEmail(PARTNER, 'partner@example.com')
    const batch = writeBatch(db)
    batch.set(doc(db, 'budgets', BUDGET, 'members', PARTNER), {
      uid: PARTNER,
      email: 'partner@example.com',
      role: 'member',
      displayName: 'שותף',
      inviteCode: 'REALCODE',
      joinedAt: serverTimestamp(),
    })
    batch.set(doc(db, 'users', PARTNER, 'memberships', BUDGET), {
      budgetId: BUDGET,
      joinedAt: serverTimestamp(),
    })
    batch.update(doc(db, 'invites', 'REALCODE'), {
      active: false,
      usedBy: PARTNER,
      usedAt: serverTimestamp(),
    })
    await assertSucceeds(batch.commit())
  })

  it('createBudget עובר כמו שהוא, שני השלבים', async () => {
    const db = asEmail(STRANGER, 'me@example.com')

    // שלב ראשון: מסמך התקציב. הכלל שמאשר את מסמך החבר קורא ממנו
    await assertSucceeds(
      setDoc(doc(db, 'budgets', 'household_shelli_ab12cd'), {
        name: 'שלי',
        ownerUid: STRANGER,
        ownerEmail: 'me@example.com',
        type: 'household',
        billingDay: 10,
        baseAmount: 0,
        createdAt: serverTimestamp(),
      }),
    )

    // שלב שני: החברות והמצביע, בכתיבה אחת
    const batch = writeBatch(db)
    batch.set(doc(db, 'budgets', 'household_shelli_ab12cd', 'members', STRANGER), {
      uid: STRANGER,
      email: 'me@example.com',
      role: 'owner',
      displayName: 'אני',
      joinedAt: serverTimestamp(),
    })
    batch.set(doc(db, 'users', STRANGER, 'memberships', 'household_shelli_ab12cd'), {
      budgetId: 'household_shelli_ab12cd',
      joinedAt: serverTimestamp(),
    })
    await assertSucceeds(batch.commit())
  })

  it('createTarget של החלפת המזהה עובר גם הוא', async () => {
    const db = asEmail(STRANGER, 'me@example.com')
    await assertSucceeds(
      setDoc(doc(db, 'budgets', 'household_shelli_ef34gh'), {
        name: 'שלי',
        ownerUid: STRANGER,
        type: 'household',
        billingDay: 10,
        baseAmount: 0,
        createdAt: serverTimestamp(),
        rekeyedFrom: 'household_shelli_ab12cd',
      }),
    )
    const batch = writeBatch(db)
    batch.set(doc(db, 'budgets', 'household_shelli_ef34gh', 'members', STRANGER), {
      uid: STRANGER,
      role: 'owner',
      displayName: 'אני',
      joinedAt: serverTimestamp(),
    })
    batch.set(doc(db, 'users', STRANGER, 'memberships', 'household_shelli_ef34gh'), {
      budgetId: 'household_shelli_ef34gh',
      joinedAt: serverTimestamp(),
    })
    await assertSucceeds(batch.commit())
  })

  it('createInvite עובר כמו שהוא', async () => {
    await assertSucceeds(
      setDoc(doc(as(OWNER), 'invites', 'FRESHCOD'), {
        budgetId: BUDGET,
        createdBy: OWNER,
        active: true,
        createdAt: serverTimestamp(),
        expiresAt: Timestamp.fromMillis(Date.now() + 7 * 24 * 60 * 60 * 1000),
      }),
    )
  })
})
