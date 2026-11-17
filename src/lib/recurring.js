import {
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  query,
  where,
  writeBatch,
  serverTimestamp,
  setDoc,
  deleteField,
  updateDoc,
} from 'firebase/firestore'
import { db } from './firebase'
import { entriesRef, entryRef } from './paths'
import { CATEGORIES, isEnded, runsInMonth, shiftMonth } from './model'
import { recurringId as readableRecurringId } from './paths'

const templatesRef = (budgetId) => collection(db, 'budgets', budgetId, 'recurring')

/**
 * מזהה השורה נגזר מהתבנית ומהחודש, ולכן הוא זהה בכל מכשיר.
 * זה מה שמונע כפילות כששני בני הזוג פותחים את אותו חודש בו-זמנית:
 * שתי הכתיבות פונות בדיוק לאותו מסמך.
 */
export const materializedEntryId = (recurringId, month) => `${recurringId}__${month}`

export function watchTemplates(budgetId, onChange, onError) {
  return onSnapshot(
    templatesRef(budgetId),
    (snapshot) => onChange(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))),
    onError,
  )
}

export function createTemplate({
  budgetId, uid, month, category, name, plannedAmount, actualAmount,
  groupKey = '', endMonth = '', offCard = false, dueDay = 0, everyMonths = 1,
}) {
  const ref = doc(templatesRef(budgetId), readableRecurringId({ category, name }))
  return setDoc(ref, {
    category,
    budgetGroup: CATEGORIES[category].budgetGroup,
    name: name.trim(),
    plannedAmount: Number(plannedAmount) || 0,
    actualAmount: Number(actualAmount) || 0,
    startMonth: month,
    // חיוב קבוע אינו לנצח: שכירות היא לשנה, ביטוח לשנה, והלוואה
    // למספר תשלומים ידוע. בלי סיום, כל מבט קדימה מניח התחייבות
    // שכבר לא קיימת.
    ...(endMonth ? { endMonth } : {}),
    // חיוב שיורד ישירות מהחשבון, כמו הוראת קבע או צ׳ק, ולכן אינו
    // חלק מחיוב האשראי החודשי
    ...(offCard ? { offCard: true } : {}),
    // היום בחודש שבו זה קורה. רלוונטי להכנסה ולחיוב שיורד ישירות
    // מהחשבון; מה שעובר בכרטיס נגבה במועד החיוב של הכרטיס
    ...(dueDay ? { dueDay: Number(dueDay) } : {}),
    // קצב שאינו חודשי, כמו ארנונה שיורדת כל חודשיים. נשמר רק כשהוא
    // אינו חודשי, כדי שתבנית רגילה תישאר כפי שהייתה
    ...(Number(everyMonths) > 1 ? { everyMonths: Number(everyMonths) } : {}),
    active: true,
    skipMonths: [],
    createdBy: uid,
    ...(groupKey ? { groupKey } : {}),
    createdAt: serverTimestamp(),
  }).then(() => ref.id)
}

/**
 * עדכון תבנית קיימת.
 *
 * עד עכשיו אפשר היה רק ליצור ולהפסיק, ולכן שכירות שעלתה או חיוב
 * שצריך תאריך היו מחייבים למחוק וליצור מחדש, ובדרך לאבד את
 * ההיסטוריה שנגזרה ממנו.
 *
 * חודשים שכבר נוצרו אינם משתנים: כל חודש מחזיק שורה משלו, ולכן
 * העבר שומר על מה ששולם בפועל וקדימה נכנס הסכום החדש.
 */
export function updateTemplate(budgetId, recurringId, changes) {
  const clean = { ...changes }
  // ריק פירושו "בטל", וזה מחייב deleteField: השמטת המפתח הייתה
  // משאירה את הערך הישן במסמך במקום להסיר אותו
  for (const key of ['endMonth', 'dueDay', 'offCard']) {
    if (key in clean && !clean[key]) clean[key] = deleteField()
  }
  // חודשי הוא ברירת המחדל, ולכן הוא נשמר כהיעדר שדה ולא כ-1
  if ('everyMonths' in clean && Number(clean.everyMonths) <= 1) {
    clean.everyMonths = deleteField()
  }
  return updateDoc(doc(templatesRef(budgetId), recurringId), clean)
}

/** דילוג על חודש בודד, למשל כשמוחקים שורה שנוצרה מתבנית. */
export function skipMonth(budgetId, recurringId, month) {
  return updateDoc(doc(templatesRef(budgetId), recurringId), {
    skipMonths: arrayUnion(month),
  })
}

/** הפסקת החיוב הקבוע. שורות שכבר נוצרו בחודשים קודמים נשארות. */
export function stopTemplate(budgetId, recurringId) {
  if (!recurringId) throw new Error('חסר מזהה של החיוב הקבוע')
  return deleteDoc(doc(templatesRef(budgetId), recurringId))
}

/**
 * מחיקה מלאה: התבנית וכל השורות שנגזרו ממנה, בכל החודשים.
 *
 * "הפסקה" משאירה את ההיסטוריה, וזה הנכון לחיוב שבאמת היה. אבל
 * תבנית שנוצרה בטעות, למשל כפילות, משאירה שורות בכל חודש שנפתח
 * מאז, ומחיקה שלהן אחת אחת אינה סבירה.
 */
export async function deleteTemplateEverywhere(budgetId, recurringId) {
  if (!recurringId) throw new Error('חסר מזהה של החיוב הקבוע')

  // התבנית נמחקת ראשונה, ובכוונה. בסדר ההפוך יש חלון שבו התבנית
  // עדיין פעילה ושורת החודש כבר נמחקה, וזה בדיוק התנאי שגורם
  // ליצירה אוטומטית מחדש: השורה חוזרת והמחיקה נראית כאילו לא קרתה
  await deleteDoc(doc(templatesRef(budgetId), recurringId))

  const snapshot = await getDocs(
    query(entriesRef(budgetId), where('recurringId', '==', recurringId)),
  )

  let removed = 0
  const ids = snapshot.docs.map((item) => item.id)
  for (let start = 0; start < ids.length; start += 400) {
    const batch = writeBatch(db)
    for (const id of ids.slice(start, start + 400)) {
      batch.delete(entryRef(budgetId, id))
      removed += 1
    }
    await batch.commit()
  }

  return { removed }
}

/** כמה שורות ובאילו חודשים תלויות בתבנית הזאת. */
export async function countTemplateEntries(budgetId, recurringId) {
  if (!recurringId) return { rows: 0, months: 0 }
  const snapshot = await getDocs(
    query(entriesRef(budgetId), where('recurringId', '==', recurringId)),
  )
  const months = new Set(snapshot.docs.map((item) => item.data().month))
  return { rows: snapshot.size, months: months.size }
}

/**
 * אילו תבניות אמורות להופיע בחודש הזה ועדיין אין להן שורה.
 * הפונקציה טהורה כדי שאפשר יהיה לבדוק אותה בלי Firestore.
 */
export function pendingTemplates(templates, entries, month) {
  const existing = new Set(entries.map((entry) => entry.recurringId).filter(Boolean))
  return templates.filter((template) =>
    template.active &&
    runsInMonth(template, month) &&
    !isEnded(template, month) &&
    !(template.skipMonths || []).includes(month) &&
    !existing.has(template.id),
  )
}

export { isEnded }

/**
 * התחייבויות שנגמרות החודש או בחודש הבא.
 * זה הרגע שבו מחדשים שכירות או ביטוח, ולכן שווה לומר אותו לפני
 * שהחיוב פשוט מפסיק להופיע בלי הסבר.
 */
export function endingSoon(templates = [], month) {
  const next = shiftMonth(month, 1)
  return templates
    .filter((template) => template.active && template.endMonth)
    .filter((template) => template.endMonth === month || template.endMonth === next)
    .map((template) => ({ ...template, endsThisMonth: template.endMonth === month }))
}

/** מספר תשלומים מתורגם לחודש הסיום, כי בנתונים נשמר מושג אחד. */
export function endAfterPayments(startMonth, payments) {
  const count = Number(payments)
  if (!startMonth || !Number.isInteger(count) || count < 1) return ''
  return shiftMonth(startMonth, count - 1)
}

/** שורת החודש שנגזרת מתבנית. */
export function entryFromTemplate(template, { month, uid }) {
  return {
    month,
    category: template.category,
    budgetGroup: template.budgetGroup,
    name: template.name,
    plannedAmount: template.plannedAmount,
    actualAmount: template.actualAmount,
    note: '',
    addedBy: uid,
    recurringId: template.id,
    // הקיבוץ נשמר על התבנית, אחרת חיוב קבוע מקובץ היה יוצא מהקבוצה
    // שלו בכל חודש חדש
    ...(template.groupKey ? { groupKey: template.groupKey } : {}),
  }
}

/** יוצר בפועל את השורות החסרות. setDoc עם מזהה קבוע הוא אידמפוטנטי. */
export function materialize(templates, { budgetId, month, uid }) {
  return Promise.all(
    templates.map((template) =>
      setDoc(
        entryRef(budgetId, materializedEntryId(template.id, month)),
        entryFromTemplate(template, { month, uid }),
      ),
    ),
  )
}

/** מזהי התבניות שאינן עוברות בכרטיס. */
export const offCardIds = (templates = []) =>
  new Set(templates.filter((template) => template.offCard).map((template) => template.id))

/**
 * מה ייגבה בכרטיס במועד החיוב, ומה יורד ישירות מהחשבון.
 *
 * ההנחה היא שכל הוצאה עוברת בכרטיס, כי זה נכון ברוב המוחלט של
 * המקרים. היוצאים מן הכלל הם חיובים קבועים שסומנו, וזה גם המקום
 * היחיד שבו סימון כזה לא מוסיף חיכוך להזנה יומיומית.
 */
export function upcomingCharge(entries = [], templates = []) {
  const off = offCardIds(templates)
  const sum = (list) => list.reduce((total, item) => total + (item.actualAmount || 0), 0)

  const income = entries.filter((entry) => entry.category === 'income')
  const spending = entries.filter((entry) => entry.category !== 'income')
  const direct = spending.filter((entry) => entry.recurringId && off.has(entry.recurringId))
  const card = spending.filter((entry) => !(entry.recurringId && off.has(entry.recurringId)))

  return {
    card: sum(card),
    cardRows: card.length,
    direct: sum(direct),
    directRows: direct,
    income: sum(income),
    left: sum(income) - sum(spending),
  }
}

/**
 * סדר השורות בכרטיס: מה שמחויב מעצמו קודם, ולפי היום בחודש.
 *
 * הסדר הטבעי של הרשומות הוא לפי מזהה המסמך, כלומר לפי השם, ושכר
 * דירה נפל בין קנייה בסופר לתיקון דוד. בכרטיס הקבועות יושבים שני
 * דברים שונים: מה שהחודש כבר מחויב בו בלי שאיש נגע, ומה שבאמת
 * הוצאנו והקלדנו. הראשון למעלה.
 *
 * ובתוך הקבועות לפי היום שבו הכסף יוצא ולא לפי האלף בית, כי זה
 * הסדר שבו החודש באמת קורה. היום נשמר על התבנית ולא על השורה,
 * ולכן הוא נקרא מהתבניות; חיוב בלי יום נקוב יושב אחרי אלה שיש להם.
 *
 * מיון יציב, ולכן שורות שוות ערך נשארות בסדר שהגיעו בו.
 */
export function orderByCharge(entries = [], templates = []) {
  const dueDay = new Map(templates.map((template) => [template.id, Number(template.dueDay) || 0]))
  const rank = (entry) => {
    if (!entry.recurringId) return [1, 0]
    return [0, dueDay.get(entry.recurringId) || LAST_DAY]
  }
  return [...entries].sort((a, b) => {
    const [groupA, dayA] = rank(a)
    const [groupB, dayB] = rank(b)
    return groupA - groupB || dayA - dayB
  })
}

/** אחרי כל יום אפשרי בחודש: מקומו של חיוב שלא נקבע לו יום. */
const LAST_DAY = 99
