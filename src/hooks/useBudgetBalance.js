import { useEffect, useState } from 'react'
import { onSnapshot, query, where } from 'firebase/firestore'
import { entriesRef } from '../lib/paths'
import { activeMonth, planFor, summarizeMonth } from '../lib/model'
import { useRetry } from './useRetry'

/**
 * החודש הנוכחי בתקציב משק בית, לתצוגה בכרטיס בדף הבית.
 *
 * מחזיר גם הכנסות והוצאות ולא רק את היתרה, כי הכרטיס מציג פס של
 * מה שנוצל מתוך ההכנסה. מקבל null כשאין מה לחשב, כדי שאפשר יהיה
 * לקרוא לו בלי תנאי.
 *
 * ומחזיר גם את החודש עצמו, כי הכרטיס כותב אותו בכותרת. שתי קריאות
 * נפרדות היו יכולות לענות שונה, ואז הכותרת אומרת חודש אחד והמספר
 * מתחתיה הוא של חודש אחר.
 */
export function useMonthBalance(budgetId, budget = null) {
  const [balance, setBalance] = useState(null)
  const { attempt, retryIfTransient } = useRetry()

  useEffect(() => {
    if (!budgetId) {
      setBalance(null)
      return
    }
    // לפי מחזור החיוב ולא לפי הלוח: עם חיוב ב-10, ב-5 בדצמבר עדיין
    // מסיימים את נובמבר, והכרטיס בדף הבית הראה את דצמבר הריק
    const month = activeMonth(budget?.billingDay)
    const plan = planFor(budget, month)
    const monthQuery = query(entriesRef(budgetId), where('month', '==', month))
    return onSnapshot(
      monthQuery,
      (snapshot) => {
        const summary = summarizeMonth(snapshot.docs.map((item) => item.data()), {
          fixedBase: plan.baseAmount,
          ratios: plan.ratios,
        })
        setBalance({
          month,
          balance: summary.balance,
          income: summary.totalIncome,
          expenses: summary.totalExpenses,
        })
      },
      (err) => { setBalance(null); retryIfTransient(err) },
    )
  }, [budgetId, budget, attempt, retryIfTransient])

  return balance
}

/**
 * הסכום שנצבר בתקציב מסגרת, על פני כל החודשים.
 * במטרת חיסכון משיכה מקטינה את הצבירה, ולכן היא נספרת בסימן הפוך.
 */
export function useFrameTotal(budgetId, isGoal = false) {
  const [total, setTotal] = useState(null)
  const { attempt, retryIfTransient } = useRetry()

  useEffect(() => {
    if (!budgetId) {
      setTotal(null)
      return
    }
    return onSnapshot(
      entriesRef(budgetId),
      (snapshot) => setTotal(snapshot.docs.reduce((sum, item) => {
        const data = item.data()
        const sign = isGoal && data.category === 'withdrawal' ? -1 : 1
        return sum + (data.actualAmount || 0) * sign
      }, 0)),
      (err) => { setTotal(null); retryIfTransient(err) },
    )
  }, [budgetId, isGoal, attempt, retryIfTransient])

  return total
}
