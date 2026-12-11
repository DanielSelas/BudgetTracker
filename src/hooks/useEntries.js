import { useEffect, useMemo, useState } from 'react'
import {
  deleteDoc, deleteField, onSnapshot, query, serverTimestamp, setDoc, updateDoc, where,
} from 'firebase/firestore'
import { entriesRef, entryId, entryRef } from '../lib/paths'
import { CATEGORIES, monthOfDate, shiftMonth, todayDate } from '../lib/model'
import { useRetry } from './useRetry'

/**
 * הרשומות לפי קטגוריה. הסדר בתוך כל קטגוריה נקבע ב-orderByCharge,
 * שצריך גם את התבניות ולכן יושב אצל מי שכבר טען אותן.
 */
export function groupByCategory(entries = []) {
  const grouped = { income: [], fixed: [], leisure: [], fund: [], unplanned: [] }
  for (const entry of entries) {
    if (grouped[entry.category]) grouped[entry.category].push(entry)
  }
  return grouped
}

/**
 * מאזין לרשומות של תקציב וחודש מסוימים.
 * onSnapshot מחזיר עדכון מיידי גם כשבן/בת הזוג מזינים משורה אחרת.
 */
export function useEntries(budgetId, month) {
  const [entries, setEntries] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const { attempt, retryIfTransient } = useRetry()

  useEffect(() => {
    if (!budgetId || !month) {
      setEntries([])
      setLoading(false)
      return
    }

    setLoading(true)
    // התקציב נמצא בנתיב, ולכן נשאר רק לסנן לפי חודש
    const entriesQuery = query(entriesRef(budgetId), where('month', '==', month))

    return onSnapshot(
      entriesQuery,
      (snapshot) => {
        setEntries(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })))
        setLoading(false)
        setError(null)
      },
      (err) => {
        setError(err)
        setLoading(false)
        retryIfTransient(err)
      },
    )
  }, [budgetId, month, attempt, retryIfTransient])

  const byCategory = useMemo(() => groupByCategory(entries), [entries])

  return { entries, byCategory, loading, error }
}

/** פעולות כתיבה על רשומות. budgetGroup נגזר מהקטגוריה ואינו נבחר ידנית. */
export function entryActions({ budgetId, month, uid }) {
  return {
    add: ({
      category, name, plannedAmount = 0, actualAmount = 0, note = '',
      groupKey = '', fromRemainder = false, oneOff = false,
    }) => {
      // תאריך, כדי שאפשר יהיה לראות בשורה מתי היא נכנסה.
      //
      // גם כשהיום נמצא בחודש הבא בלוח, כי מחזור חיוב חוצה את גבול
      // החודש: ב-5 בדצמבר עורכים את מחזור נובמבר, והתנאי הקודם, שדרש
      // שהתאריך יתחיל באותו חודש, פשוט השמיט אותו. השורה נכנסה לחודש
      // הנכון אבל בלי תאריך, ולכן לא היה מה להציג מתחת לשם.
      //
      // חודש קודם עדיין בלי תאריך: הכללים דוחים אותו, ובצדק, כי אין
      // לנו מושג באיזה יום ההוצאה באמת קרתה
      const today = todayDate()
      const thisMonth = monthOfDate(today)
      const fits = thisMonth === month || thisMonth === shiftMonth(month, 1)
      const dated = fits ? { date: today } : {}

      return setDoc(entryRef(budgetId, entryId({ month, category, name })), {
        month,
        ...dated,
        // מתי השורה נכנסה לאפליקציה, להבדיל ממתי ההוצאה קרתה. בשעון
        // השרת ולא בשעון המכשיר, אחרת שני טלפונים עם שעה שונה היו
        // נותנים שתי תשובות לאותה שאלה
        addedAt: serverTimestamp(),
        category,
        budgetGroup: CATEGORIES[category].budgetGroup,
        name: name.trim(),
        plannedAmount: Number(plannedAmount) || 0,
        actualAmount: Number(actualAmount) || 0,
        note,
        addedBy: uid,
        // שדה ריק לא נכתב בכלל, כדי שרשומה בלי קיבוץ תישאר כפי שהייתה
        ...(groupKey ? { groupKey } : {}),
        // הפקדה שמומנה מהיתרה, ולכן מקטינה אותה ולא רק מוסיפה להפקדות
        ...(fromRemainder ? { fromRemainder: true } : {}),
        // הוצאה שלא תחזור, ולכן אינה מלמדת מה רגיל: ניתוח לכלבה,
        // טלפון חדש. היא נשארת בחודש שלה במלואה ויוצאת מהמודל בלבד
        ...(oneOff ? { oneOff: true } : {}),
      })
    },

    // קבוצת התקציב נגזרת מהקטגוריה ולא נבחרת, ולכן שינוי קטגוריה
    // חייב לגרור אותה. אחרת השורה הייתה נספרת ביעד של הקטגוריה הישנה
    update: (id, changes) => updateDoc(entryRef(budgetId, id), {
      ...changes,
      ...(changes.category ? { budgetGroup: CATEGORIES[changes.category].budgetGroup } : {}),
      // הסימון נשמר כנוכחות השדה ולא כערך, ולכן ביטול חייב למחוק
      // אותו. כתיבת false הייתה נדחית בכללים ונשארת במסמך
      ...('oneOff' in changes && !changes.oneOff ? { oneOff: deleteField() } : {}),
      // אותו דבר בקיבוץ: שורה בלי קיבוץ היא שורה בלי השדה, ומחרוזת
      // ריקה הייתה קבוצה בשם ריק שמאחדת אליה כל מי שיצא מקבוצה
      ...('groupKey' in changes && !changes.groupKey ? { groupKey: deleteField() } : {}),
    }),

    remove: (id) => deleteDoc(entryRef(budgetId, id)),
  }
}
