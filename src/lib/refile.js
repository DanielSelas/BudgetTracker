import { writeBatch } from 'firebase/firestore'
import { db } from './firebase'
import { entryId, entryRef } from './paths'
import { billingMonthOfDate } from './model'

/**
 * שיוך מחדש של רשומות לחודש שהן באמת שייכות אליו.
 *
 * תיקון חד פעמי לרשומות שנכתבו כשהשיוך נעשה לפי הלוח ולא לפי מחזור
 * החיוב. עם חיוב ב-10, קנייה מה-5 בדצמבר נכתבה לדצמבר במקום למחזור
 * נובמבר, וכך היא נספרה בחודש הלא נכון.
 *
 * התכנון טהור ונפרד מהביצוע, כמו בניקוי: הזזה של רשומות אמיתיות
 * בלחיצה אחת ובלי לראות מה זז היא בדיוק מה שאסור לבנות.
 */

const BATCH_LIMIT = 200

/**
 * מה לא יוזז, ולמה.
 *
 * שורה מיובאת מגיעה עם החודש שכתוב בדוח עצמו, והוא כבר חודש החיוב
 * של חברת האשראי. שורה שנגזרה מתבנית שייכת לחודש שבו התבנית חלה
 * ולא לתאריך. שורה מסכמת של טיול או מטרה נגזרת ממקום אחר לגמרי.
 *
 * והכנסה בשום מקרה. התיקון הזה נולד מהוצאות שנקלטו מהטלפון, והקליטה
 * אינה יכולה לייצר הכנסה בכלל. לעומת זאת הנזק מהזזת הכנסה גדול
 * בהרבה מהזזת שורה: ההכנסה היא סכום הבסיס, ולכן היא קובעת את כל
 * היעדים, והעברה שלה הייתה משנה שני חודשים שלמים בבת אחת.
 */
const immovable = (entry) =>
  Boolean(
    entry.imported || entry.recurringId || entry.linkedTripId || entry.linkedGoalId
    || entry.category === 'income',
  )

/**
 * אילו רשומות יושבות בחודש הלא נכון.
 *
 * בלי מועד חיוב אין מה לתקן: החודש בלוח הוא החודש, וכל הרשומות
 * כבר נכונות לפי ההגדרה הזו.
 */
export function misfiled(entries = [], billingDay) {
  const moves = []

  for (const entry of entries) {
    if (!entry.date || !entry.month || immovable(entry)) continue
    const to = billingMonthOfDate(entry.date, billingDay)
    if (!to || to === entry.month) continue
    moves.push({ entry, from: entry.month, to })
  }

  return moves.sort((a, b) => String(a.entry.date).localeCompare(String(b.entry.date)))
}

/**
 * מבצע את ההזזה. כל רשומה היא כתיבה למזהה חדש ומחיקה של הישן
 * באותה אצווה, כי המזהה נושא בתוכו את החודש.
 *
 * הזנב במזהה אקראי, ולכן שורה שזזה לחודש שכבר יש בו שורה באותו שם
 * ובאותה קטגוריה אינה דורסת אותה. זו הייתה הסכנה האמיתית כאן.
 */
export async function runRefile({ budgetId, moves = [] }) {
  for (let start = 0; start < moves.length; start += BATCH_LIMIT) {
    const batch = writeBatch(db)

    for (const { entry, to } of moves.slice(start, start + BATCH_LIMIT)) {
      const { id, ...rest } = entry
      batch.set(
        entryRef(budgetId, entryId({ month: to, category: entry.category, name: entry.name })),
        { ...rest, month: to },
      )
      batch.delete(entryRef(budgetId, id))
    }

    await batch.commit()
  }

  return { moved: moves.length }
}
