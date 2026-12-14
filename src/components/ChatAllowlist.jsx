import { useState } from 'react'
import { displayName } from '../lib/members'

/**
 * המזהים שצריך כדי לפתוח את היועץ.
 *
 * `/api/chat` סגור לרשימה ולא לכל מי שנרשם, וברשימה הזו יושבים uid
 * ולא כתובות מייל, כי זה מה שאסימון ההזדהות נושא. אין מסך באפליקציה
 * שמראה אותם, ולכן הדרך היחידה להגיע אליהם הייתה קונסולת Firebase.
 *
 * בלי קריאה נוספת: מסמכי החברים כבר טעונים בהקשר התקציב, והמזהים
 * עצמם אינם סוד אלא שמות של חשבונות.
 */
export default function ChatAllowlist({ budgets = [] }) {
  const [copied, setCopied] = useState(false)
  const [failed, setFailed] = useState(false)

  // חבר אחד יכול להופיע בכמה תקציבים, והרשימה היא של חשבונות
  const everyone = new Map()
  let pending = false
  for (const budget of budgets) {
    if (!budget.members) { pending = true; continue }
    for (const member of budget.members) {
      if (!everyone.has(member.uid)) everyone.set(member.uid, member)
    }
  }
  const members = [...everyone.values()]
  const line = members.map((member) => member.uid).join(',')

  async function copy() {
    try {
      await navigator.clipboard.writeText(line)
      setCopied(true)
      setFailed(false)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // דפדפן שחוסם את הלוח אינו תקלה שאפשר לתקן כאן, והשורה ממילא
      // מוצגת ואפשר לסמן אותה ידנית
      setFailed(true)
    }
  }

  return (
    <section className="cat-card">
      <div className="cat-head">
        <span className="cat-title"><h2>מזהי החשבונות ליועץ</h2></span>
      </div>

      <p className="hint">
        הערך של <code>CHAT_ALLOWED_UIDS</code> ב-Vercel. בלי הרשימה
        היועץ מחזיר 503 לכולם, ולכן יש להגדיר אותה <strong>לפני</strong>{' '}
        <code>ANTHROPIC_API_KEY</code> ולא אחריו.
      </p>

      {pending && <p className="hint">טוען את החברים...</p>}

      {members.length === 0 ? (
        !pending && <p className="hint">לא נמצאו חברים.</p>
      ) : (
        <>
          {/* לא timeline-row: uid הוא 28 תווים, ושורה אופקית עם
              white-space: nowrap הייתה גולשת מהמסך בטלפון */}
          <ul className="uid-list">
            {members.map((member) => (
              <li key={member.uid}>
                <span className="entry-name">{displayName(member)}</span>
                <code>{member.uid}</code>
              </li>
            ))}
          </ul>

          <p className="hint">
            להעתקה כפי שהיא, מופרד בפסיקים ובלי רווחים:
          </p>
          <textarea className="input" readOnly rows={2} value={line} />

          <div className="sheet-actions">
            <button type="button" className="btn-secondary" onClick={copy}>
              {copied ? 'הועתק' : 'העתקת הרשימה'}
            </button>
          </div>

          {failed && (
            <p className="hint">הדפדפן חסם את הלוח. אפשר לסמן את השורה ולהעתיק ידנית.</p>
          )}
        </>
      )}
    </section>
  )
}
