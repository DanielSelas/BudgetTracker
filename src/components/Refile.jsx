import { useState } from 'react'
import { getDocs } from 'firebase/firestore'
import { entriesRef } from '../lib/paths'
import { misfiled, runRefile } from '../lib/refile'
import { dayMonth, monthLabel, shekels } from '../lib/format'
import { isBillingDay } from '../lib/model'

/**
 * העברת רשומות לחודש שהן שייכות אליו.
 *
 * נפתח גם ממסך החודש וגם ממסך התחזוקה. לא רק תיקון למה שנכתב בעבר
 * לפי הלוח: שורה יכולה להיפול לחודש הלא נכון שוב, ולכן זו בדיקה
 * שאפשר להריץ מתי שרוצים ושתשובתה הרגילה היא רשימה ריקה.
 *
 * שני שלבים כמו בניקוי: קודם רואים בדיוק מה זז ולאן, ורק אחר כך
 * מזיזים.
 *
 * והרשימה היא גם הבדיקה: מי שרואה בה שורה שאינה אמורה לזוז יודע
 * לעצור לפני שמשהו קרה.
 */
export default function Refile({ budgets = [] }) {
  const [chosenId, setChosenId] = useState('')
  const budgetId = budgets.some((budget) => budget.id === chosenId)
    ? chosenId
    : budgets[0]?.id || ''
  const target = budgets.find((budget) => budget.id === budgetId)
  const billingDay = target?.billingDay
  const [moves, setMoves] = useState(null)
  // מה שהוסר מהרשימה. שורה שנכתבה ביד בכוונה לחודש אחר נראית בדיוק
  // כמו קליטה שנפלה לחודש הלא נכון, ורק דניאל יודע להבדיל
  const [skipped, setSkipped] = useState([])
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(null)
  const [error, setError] = useState('')

  const reset = () => { setMoves(null); setDone(null); setSkipped([]) }
  const chosen = (moves || []).filter(({ entry }) => !skipped.includes(entry.id))
  const toggle = (id) => setSkipped((current) =>
    current.includes(id) ? current.filter((item) => item !== id) : [...current, id])

  async function preview() {
    setBusy(true)
    setError('')
    setDone(null)
    try {
      const snapshot = await getDocs(entriesRef(budgetId))
      const entries = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))
      setMoves(misfiled(entries, billingDay))
      setSkipped([])
    } catch (failure) {
      setError(failure?.message || 'הקריאה נכשלה')
    }
    setBusy(false)
  }

  async function move() {
    setBusy(true)
    setError('')
    try {
      setDone(await runRefile({ budgetId, moves: chosen }))
      setMoves(null)
      setSkipped([])
    } catch (failure) {
      setError(failure?.message || 'ההעברה נכשלה')
    }
    setBusy(false)
  }

  return (
    <section className="cat-card">
      <div className="cat-head">
        <span className="cat-title"><h2>שיוך לחודש הנכון</h2></span>
      </div>

      <p className="hint">
        מחזור חיוב אינו חודש בלוח. עם חיוב ב-10, מחזור נובמבר רץ עד
        10.12, ולכן קנייה מה-5 בדצמבר שייכת לנובמבר. כאן אפשר להעביר
        רשומות שנכתבו לפי הלוח אל המחזור שלהן.
      </p>

      {budgets.length > 1 ? (
        <label className="field">
          תקציב
          <select
            className="input rtl" value={budgetId}
            onChange={(event) => { setChosenId(event.target.value); reset() }}
          >
            {budgets.map((budget) => (
              <option key={budget.id} value={budget.id}>{budget.name || budget.id}</option>
            ))}
          </select>
        </label>
      ) : (
        <p className="hint">
          {target ? <>התקציב: <strong>{target.name || target.id}</strong></> : 'טוען תקציבים...'}
        </p>
      )}

      {/* בלי מועד חיוב החודש בלוח הוא החודש, ואין מה לתקן. אומרים
          את זה במקום להציג כפתור שתמיד יחזיר רשימה ריקה */}
      {target && !isBillingDay(Number(billingDay)) ? (
        <p className="notice block">
          לתקציב הזה אין מועד חיוב, ולכן החודש בלוח הוא החודש ואין מה
          להעביר. אפשר לקבוע מועד חיוב במסך החודש.
        </p>
      ) : (
        <div className="sheet-actions">
          <button
            type="button" className="btn-secondary"
            disabled={!budgetId || busy} onClick={preview}
          >
            {busy && !moves ? 'בודק...' : 'מה יזוז'}
          </button>
        </div>
      )}

      {moves && (
        moves.length === 0 ? (
          <p className="hint">כל הרשומות כבר בחודש הנכון.</p>
        ) : (
          <>
            <p className="notice block">
              נמצאו <strong>{moves.length}</strong> רשומות בחודש אחר
              מהמחזור שלהן. הכנסות, שורות מיובאות, שורות שנגזרו מחיוב
              קבוע ושורות מסכמות של טיול או מטרה אינן זזות.
            </p>

            <p className="hint">
              אפשר להוציא שורה מהרשימה בלחיצה עליה. שורה שנכתבה ביד
              בכוונה לחודש אחר נראית כאן בדיוק כמו קליטה שנפלה למקום
              הלא נכון, ורק אתם יודעים להבדיל.
            </p>

            <ul className="timeline">
              {moves.map(({ entry, from, to }) => {
                const on = !skipped.includes(entry.id)
                return (
                  <li className="timeline-row" key={entry.id}>
                    <button
                      type="button" className="entry-name as-button"
                      aria-pressed={on} onClick={() => toggle(entry.id)}
                    >
                      {on ? entry.name : <s>{entry.name}</s>}
                    </button>
                    <span className="recurring-tag as-tag">
                      {dayMonth(entry.date)}: {monthLabel(from)} ← {monthLabel(to)}
                    </span>
                    <span className="entry-amount num">{shekels(entry.actualAmount)}</span>
                  </li>
                )
              })}
            </ul>

            <div className="sheet-actions">
              <button
                type="button" className="btn-primary"
                disabled={busy || chosen.length === 0} onClick={move}
              >
                {busy ? 'מעביר...' : `העברת ${chosen.length} רשומות`}
              </button>
              <button type="button" className="btn-secondary" onClick={reset}>
                ביטול
              </button>
            </div>
          </>
        )
      )}

      {done && (
        <p className="notice block">עברו <strong>{done.moved}</strong> רשומות.</p>
      )}

      {error && <p className="notice block" role="alert">{error}</p>}
    </section>
  )
}
