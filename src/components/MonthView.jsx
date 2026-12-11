import { useEffect, useMemo, useRef, useState } from 'react'
import CategoryCard from './CategoryCard'
import InboxCard from './InboxCard'
import CaptureSetup from './CaptureSetup'
import SummaryCard from './SummaryCard'
import IncomeSheet from './IncomeSheet'
import MonthVerdict from './MonthVerdict'
import MonthOutlook from './MonthOutlook'
import EndingSoon from './EndingSoon'
import UpcomingCharges from './UpcomingCharges'
import Commitments from './Commitments'
import Capacity from './Capacity'
import ChatSheet from './ChatSheet'
import ImportSheet from './ImportSheet'
import UnplannedCard from './UnplannedCard'
import MonthPicker from './MonthPicker'
import BackToBudgets from './BackToBudgets'
import EntrySheet from './EntrySheet'
import ConfirmDialog from './ConfirmDialog'
import StopRecurring from './StopRecurring'
import RenameDialog from './RenameDialog'
import BillingDayDialog from './BillingDayDialog'
import BaseAmountDialog from './BaseAmountDialog'
import Sheet from './Sheet'
import InvitePanel from './InvitePanel'
import Refile from './Refile'
import { useEntries, entryActions } from '../hooks/useEntries'
import { useRecurring } from '../hooks/useRecurring'
import { createTemplate, endingSoon, skipMonth, upcomingCharge, orderByCharge } from '../lib/recurring'
import {
  CATEGORIES, activeMonth, isMonthClosed, monthOutlook, planFor, summarizeMonth, todayDate,
} from '../lib/model'
import { groupOptions, samePlace, usedGroups, withRemembered } from '../lib/groups'
import { displayName, memberIndex } from '../lib/members'
import { useProfiles } from '../hooks/useProfiles'
import { useSectorRules } from '../hooks/useSectorRules'
import { useInbox } from '../hooks/useInbox'
import { useHistory } from '../hooks/useHistory'
import { buildChatContext } from '../lib/chatContext'
import { chatEnabled } from '../lib/features'
import {
  deleteBudget, rememberGroupNames, renameBudget, setBasePlan, setBillingDay,
} from '../lib/budgets'
import { importEntries } from '../lib/importEntries'
import { rememberSectors } from '../lib/sectors'
import { addCapture, approveCapture, dismissCapture } from '../lib/inbox'
import { parseCapture, suggestForCapture } from '../lib/capture'

// קבוע ולא מערך חדש, כדי שתקציב בלי קבוצות שמורות לא יפסול מטמון
const NO_GROUPS = []

// הכנסה אינה דבר שמנהלים מול יעד, והיא כבר האריח הראשון בסיכום.
// ככרטיס היא הייתה כפילות שדוחפת את הקטגוריות האמיתיות למטה.
const ORDER = ['fixed', 'leisure', 'fund']

function Skeleton() {
  return (
    <>
      <div className="skeleton" style={{ height: 210 }} />
      <div className="skeleton" style={{ height: 108 }} />
      <div className="skeleton" style={{ height: 180 }} />
    </>
  )
}

export default function MonthView({ budgetId, budget, uid, nudge, capture, onBack, onDeleted }) {
  const billingDay = budget?.billingDay
  // נפתח על המחזור שרץ עכשיו, שאינו בהכרח החודש שבלוח
  // נגזר ולא נשמר, כמו במסך הניקוי: מסמך התקציב מגיע אחרי המסך,
  // ולכן ערך התחלתי נתפס בלי מועד חיוב, נופל לחודש בלוח, ונשאר שם
  // גם אחרי שמועד החיוב הגיע
  const [picked, setPicked] = useState(null)
  const month = picked ?? activeMonth(billingDay)
  // רק מחזור שנסגר אפשר לסכם, ולכן הוא נסגר במועד החיוב ולא ב-30 בחודש
  const isPast = isMonthClosed(month, billingDay)
  const [sheet, setSheet] = useState(nudge ? { category: nudge.category, group: '' } : null)
  const [prefill, setPrefill] = useState(nudge?.amount ?? 0)
  const [pendingStop, setPendingStop] = useState(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [editingBilling, setEditingBilling] = useState(false)
  const [editingBase, setEditingBase] = useState(false)
  const [showCommitments, setShowCommitments] = useState(false)
  const [showIncome, setShowIncome] = useState(false)
  const [importing, setImporting] = useState(false)
  const [capturing, setCapturing] = useState(false)
  const [refiling, setRefiling] = useState(false)
  const { byCategory, entries, loading, error } = useEntries(budgetId, month)
  const inbox = useInbox(budgetId)
  const [captureFailed, setCaptureFailed] = useState('')

  // קליטה מהקיצור, פעם אחת. אין המתנה לטעינת הרשומות כי הניחוש אינו
  // נשען עליהן: השם מתורגם לענף, והענף לקטגוריה. הדגל הוא ref ולא
  // state, כי הוא אינו משפיע על התצוגה ואינו אמור לרנדר מחדש
  const consumed = useRef(false)
  useEffect(() => {
    if (!capture || consumed.current) return
    consumed.current = true

    const parsed = capture.text ? parseCapture(capture.text) : { amount: 0, name: '' }
    const amount = capture.amount || parsed.amount
    const name = capture.name || parsed.name
    if (!amount) {
      setCaptureFailed(capture.text || capture.name || '')
      return
    }

    addCapture({
      budgetId,
      uid,
      name,
      amount,
      date: capture.date || todayDate(),
      suggestion: suggestForCapture(name),
    }).catch(() => setCaptureFailed(capture.text || name))
  }, [capture, budgetId, uid])

  const base = useMemo(() => entryActions({ budgetId, month, uid }), [budgetId, month, uid])
  const { templates, error: recurringError } = useRecurring({
    budgetId, month, uid, entries, entriesLoaded: !loading,
  })
  const ending = useMemo(() => endingSoon(templates, month), [templates, month])

  // הסדר בכרטיס נקבע כאן ולא בשליפה, כי הוא נשען על היום בחודש
  // שנשמר על התבנית. התבניות נטענות אחרי הרשומות, ולכן הסדר מתייצב
  // ברגע שהן מגיעות
  const cards = useMemo(() => Object.fromEntries(
    Object.entries(byCategory).map(([category, list]) => [category, orderByCharge(list, templates)]),
  ), [byCategory, templates])
  const sectorRules = useSectorRules(budgetId)
  const [showCapacity, setShowCapacity] = useState(false)
  const [asking, setAsking] = useState(false)
  // ההיסטוריה נטענת רק כשמסך הכושר נפתח, כי היא חלון גדול בהרבה
  // מחודש אחד. שנים עשר חודשים כדי שהחציון יישען על שנה
  // אותה היסטוריה משרתת את מסך הכושר ואת היועץ, ונטענת רק כשאחד
  // מהם פתוח כי היא חלון גדול בהרבה מחודש אחד
  const needsHistory = showCapacity || asking
  const history = useHistory(needsHistory ? budgetId : '', 12)

  // שמות קבוצות שנשמרו על התקציב. יושבים על המסמך שכבר טעון, ולכן
  // לזכור קבוצה מחודש שעבר אינו עולה קריאה נוספת. NO_GROUPS ולא
  // מערך חדש בכל רינדור, אחרת כל מי שתלוי בזה היה מחושב מחדש תמיד
  const remembered = budget?.groupNames || NO_GROUPS

  // הקבוצות שכבר בשימוש החודש ומה שנשמר מחודשים שעברו, כדי שהוספה
  // חוזרת תהיה בחירה ולא הקלדה גם ב-1 בחודש
  const groups = useMemo(() => usedGroups(entries, remembered), [entries, remembered])
  const monthGroups = useMemo(() => usedGroups(entries), [entries])

  const actions = useMemo(() => ({
    ...base,
    add: async ({ recurring, ...values }) => {
      if (!recurring) return base.add(values)
      // התבנית היא המקור; השורה של החודש הזה נגזרת ממנה אוטומטית
      return createTemplate({ budgetId, uid, month, ...values })
    },
    // מחיקת שורה שנוצרה מתבנית מדלגת על החודש הזה בלבד,
    // אחרת היא הייתה נוצרת מחדש מיד בכניסה הבאה לחודש.
    remove: async (entryId, entry) => {
      if (entry?.recurringId) await skipMonth(budgetId, entry.recurringId, month)
      return base.remove(entryId)
    },
    // שמות הקבוצות והשורות מאותו מקום נוסעים עם הפעולות ולא כ-props
    // נפרדים: הם נצרכים בשורה, שלוש שכבות מכאן
    groups,
    samePlace: (entry) => samePlace(entries, entry),
  }), [base, budgetId, month, uid, entries, groups])

  // התוכנית של החודש הזה, ולא של היום: חודש שעבר נמדד לפי הבסיס
  // והיחסים שהיו בתוקף אז
  const current = activeMonth(billingDay)
  const plan = useMemo(() => planFor(budget, month), [budget, month])
  const summary = useMemo(() => {
    const base = summarizeMonth(entries, { fixedBase: plan.baseAmount, ratios: plan.ratios })
    return { ...base, upcoming: upcomingCharge(entries, templates) }
  }, [entries, plan, templates])

  /**
   * כל קבוצה שרואים בחודש נשמרת על התקציב.
   *
   * כאן ולא בהוספה עצמה, כי זו התשובה גם לקבוצות שכבר קיימות: מי
   * שפתח "סופר" לפני חודשיים לא צריך לפתוח אותו מחדש כדי שייזכר.
   * פתיחת החודש היא הרגע שבו האפליקציה רואה אותן, וזה הרגע לזכור.
   *
   * null מ-withRemembered הוא מה שעוצר את הלולאה: הכתיבה משנה את
   * מסמך התקציב, המסמך מפעיל את ההשפעה מחדש, ובפעם השנייה אין מה
   * להוסיף. בלי המתנה לכתיבה, כי היא נוחות ולא חלק מהמסך
   */
  useEffect(() => {
    // בלי מסמך התקציב הרשימה הנוכחית נראית ריקה, וכתיבה כאן הייתה
    // מוחקת שמות שכבר נשמרו במקום להוסיף להם
    if (loading || !budget) return
    const next = withRemembered(remembered, monthGroups)
    if (next) rememberGroupNames(budgetId, next).catch(() => {})
  }, [loading, budget, monthGroups, remembered, budgetId])
  // לתיבה צריך גם את הסכום והקטגוריה של כל קבוצה, כדי שיהיה ברור
  // למה מצרפים ולא רק לאיזה שם
  const attachable = useMemo(() => groupOptions(entries, remembered), [entries, remembered])
  const openSheet = (category, group = '', amount = 0, fromRemainder = false, recurring = false) => {
    setPrefill(amount)
    setSheet({ category, group, fromRemainder, recurring })
  }
  // בלי הכנסה אין סכום בסיס, ולכן כל היעדים אפס וכל המסך חסר משמעות.
  // זו הפעולה הראשונה שצריך לעשות בחודש חדש, ולכן היא מקבלת הבלטה.
  const needsIncome = !loading && summary.totalIncome === 0
  const memberList = budget?.members
  const memberUids = useMemo(
    () => (memberList || []).map((member) => member.uid),
    [memberList],
  )
  const profiles = useProfiles(memberUids)
  const members = useMemo(() => memberIndex(memberList, profiles), [memberList, profiles])
  const me = members.get(uid)
  const partner = members.sorted.find((member) => member.uid !== uid)
  const shared = members.sorted.length > 1
  const isOwner = budget?.ownerUid === uid

  async function handleDelete() {
    setConfirmDelete(false)
    await deleteBudget({
      budgetId,
      ownerUid: budget.ownerUid,
      memberUids: members.sorted.map((member) => member.uid),
    })
    onDeleted?.()
  }

  // שתי תקלות שונות לגמרי, ולכן שתי הודעות שונות. איחוד שלהן לטקסט
  // אחד הפך אבחון של permission-denied לניחוש.
  const failure = error
    ? { what: 'קריאת הרשומות של החודש', error }
    : recurringError
      ? { what: 'סנכרון החיובים הקבועים', error: recurringError }
      : null

  return (
    <>
      <div className="sticky-head">
        <BackToBudgets onClick={onBack} />
        <MonthPicker
          month={month}
          onChange={setPicked}
          current={current}
          subtitle={budget ? `${budget.name} · ${shared ? 'משותף' : 'אישי'}` : ''}
          billingDay={billingDay}
        />
      </div>

      <div className="app-scroll">
        {failure && (
          <p className="notice block" role="alert">
            {failure.what} נכשל: <code>{failure.error.code || 'unknown'}</code>
          </p>
        )}

        {captureFailed && (
          <p className="notice block" role="alert">
            לא הצלחתי לקרוא סכום מתוך "{captureFailed}". אמרו את הסכום
            במספר, למשל "50 סופר".
          </p>
        )}

        {loading ? <Skeleton /> : (
          <>
            <SummaryCard
              summary={summary}
              onEditBase={() => setEditingBase(true)}
              onShowIncome={() => setShowIncome(true)}
            />

            {/* אחרי הסיכום ולא לפניו: היתרה היא הסיבה שהמסך נפתח, וקליטה
                שממתינה לא אמורה להחליף אותה בטופס סיווג */}
            <InboxCard
              items={inbox}
              groups={attachable}
              onApprove={(item, category, groupKey) =>
                approveCapture({ budgetId, uid, item, category, groupKey, billingDay })}
              onDismiss={(item) => dismissCapture(budgetId, item.id)}
            />

            {isPast && <MonthVerdict summary={summary} />}

            {/* באמצע החודש אפשר כבר לומר שהוא לא יחזיק, כי החיובים
                הקבועים מתממשים ביום הראשון. שותק עד שיש הכנסה לכל
                חבר, אחרת צד ההכנסה חלקי וכל אזהרה היא רעש */}
            {!isPast && (
              <MonthOutlook
                outlook={monthOutlook(summary, {
                  incomeCount: cards.income.length,
                  memberCount: members.sorted.length,
                })}
              />
            )}

            {!isPast && (
              <UpcomingCharges
                summary={summary}
                templates={templates}
                billingDay={billingDay}
                onManage={() => setShowCommitments(true)}
              />
            )}

            {!isPast && <EndingSoon items={ending} />}

            {needsIncome && (
              <button
                type="button"
                className="prompt-card"
                data-category="income"
                onClick={() => openSheet('income')}
              >
                <span className="prompt-title">מתחילים מהכנסה</span>
                <span className="prompt-body">
                  סכום הבסיס והיעדים של 50/30/20 מחושבים מההכנסה של החודש.
                  עד שתזינו אותה, כל היעדים יישארו אפס.
                </span>
                <span className="prompt-cta">+ הוספת הכנסה</span>
              </button>
            )}

            {ORDER.map((category) => (
              <CategoryCard
                key={category}
                category={category}
                entries={cards[category]}
                group={summary.groups[CATEGORIES[category].budgetGroup]}
                authorOf={shared ? members.get : null}
                actions={actions}
                onStopRecurring={setPendingStop}
              />
            ))}

            {/* השארית אחרונה: היא מה שנותר מעבר לתוכנית, ולא חלק ממנה */}
            <UnplannedCard
              summary={summary}
              onDeposit={(amount) => openSheet('fund', '', amount, true)}
              entries={cards.unplanned}
              authorOf={shared ? members.get : null}
              actions={actions}
              onStopRecurring={setPendingStop}
            />

            <div className="budget-actions">
              <button type="button" className="btn-text" onClick={() => setShowCommitments(true)}>
                חיובים קבועים
              </button>
              <button type="button" className="btn-text" onClick={() => setShowCapacity(true)}>
                כמה פנוי לי
              </button>
              {chatEnabled && (
                <button type="button" className="btn-text" onClick={() => setAsking(true)}>
                  שאלה על התקציב
                </button>
              )}
              <button type="button" className="btn-text" onClick={() => setImporting(true)}>
                ייבוא CSV
              </button>
              <button type="button" className="btn-text" onClick={() => setCapturing(true)}>
                קליטה מהטלפון
              </button>
              {/* נגיש ולא מוסתר מאחורי כתובת: שיוך לחודש הלא נכון יכול
                  לקרות שוב, ובדיקה שמחזירה רשימה ריקה היא תשובה בפני
                  עצמה. הניקוי, שמוחק, נשאר במסך התחזוקה */}
              <button type="button" className="btn-text" onClick={() => setRefiling(true)}>
                שיוך לחודשים
              </button>
              <button type="button" className="btn-text" onClick={() => setSharing(true)}>
                הזמנת שותף
              </button>
              {/* סכום הבסיס אינו ניהול תקציב אלא התוכנית עצמה, ושני בני
                  הבית חולקים אותה. הוא היה חסום כאן בזמן שהמספר המקווקו
                  בכרטיס הסיכום נשאר פתוח, והכללים מתירים את הכתיבה, כך
                  שהחסימה הסתירה כפתור בלי למנוע דבר */}
              <button type="button" className="btn-text" onClick={() => setEditingBase(true)}>
                סכום הבסיס
              </button>

              {isOwner && (
                <>
                  <button type="button" className="btn-text" onClick={() => setEditingBilling(true)}>
                    מועד חיוב
                  </button>
                  <button type="button" className="btn-text" onClick={() => setRenaming(true)}>
                    שינוי שם
                  </button>
                  <button type="button" className="btn-text danger-text" onClick={() => setConfirmDelete(true)}>
                    מחיקה
                  </button>
                </>
              )}
            </div>
          </>
        )}
      </div>

      <button
        type="button"
        className="fab"
        aria-label="הוספת רשומה"
        onClick={() => openSheet(needsIncome ? 'income' : 'fixed')}
      >
        <span className="plus" aria-hidden="true">+</span>
      </button>

      {sheet && (
        <EntrySheet
          initialCategory={sheet.category}
          initialGroup={sheet.group}
          fromRemainder={sheet.fromRemainder}
          initialRecurring={sheet.recurring}
          month={month}
          groups={groups}
          initialAmount={prefill}
          summary={summary}
          me={me}
          partner={partner ? displayName(partner) : ''}
          onSubmit={actions.add}
          onClose={() => { setSheet(null); setPrefill(0) }}
        />
      )}

      {capturing && (
        <CaptureSetup
          budgetId={budgetId}
          token={budget?.captureToken}
          onClose={() => setCapturing(false)}
        />
      )}

      {importing && (
        <ImportSheet
          sectorRules={sectorRules}
          onImport={async (entries, learned) => {
            const result = await importEntries({ budgetId, uid, rows: entries })
            // הלמידה נשמרת אחרי הכתיבה ובנפרד ממנה: כלל ענף שלא נשמר
            // הוא אי נוחות בקובץ הבא, ולא סיבה להיכשל על שורות שכבר נכתבו
            try {
              await rememberSectors({ budgetId, uid, choices: learned })
            } catch { /* אין מה לעשות כאן */ }
            return result
          }}
          onClose={() => setImporting(false)}
        />
      )}

      {asking && (
        <ChatSheet
          context={buildChatContext({
            month,
            summary,
            entries,
            history: history.entries,
            templates,
            billingDay,
          })}
          onClose={() => setAsking(false)}
        />
      )}

      {showCapacity && (
        <Capacity
          entries={history.entries}
          templates={templates}
          month={month}
          onClose={() => setShowCapacity(false)}
        />
      )}

      {showIncome && (
        <IncomeSheet
          month={month}
          entries={cards.income}
          authorOf={shared ? members.get : null}
          actions={actions}
          onAdd={() => { setShowIncome(false); openSheet('income') }}
          onStopRecurring={(entry) => { setShowIncome(false); setPendingStop(entry) }}
          onClose={() => setShowIncome(false)}
        />
      )}

      {showCommitments && (
        <Commitments
          budgetId={budgetId}
          templates={templates}
          month={month}
          onStop={(template) => { setShowCommitments(false); setPendingStop(template) }}
          onAdd={() => { setShowCommitments(false); openSheet('fixed', '', 0, false, true) }}
          onClose={() => setShowCommitments(false)}
        />
      )}

      {refiling && (
        <Sheet onClose={() => setRefiling(false)}>
          <Refile budgets={budget ? [{ ...budget, id: budgetId }] : []} />
        </Sheet>
      )}

      {sharing && (
        <Sheet onClose={() => setSharing(false)}>
          <InvitePanel budgetId={budgetId} budgetName={budget?.name} heading="הזמנה לתקציב" />
        </Sheet>
      )}

      {editingBase && (
        <BaseAmountDialog
          value={budget?.baseAmount}
          ratios={planFor(budget, current).ratios}
          appliesFrom={month === current ? '' : current}
          onSave={async (next, ratios) => {
            await setBasePlan({ budgetId, budget, month: current, baseAmount: next, ratios })
            setEditingBase(false)
          }}
          onCancel={() => setEditingBase(false)}
        />
      )}

      {editingBilling && (
        <BillingDayDialog
          value={budget?.billingDay}
          onSave={async (day) => {
            await setBillingDay({ budgetId, billingDay: day })
            setEditingBilling(false)
          }}
          onCancel={() => setEditingBilling(false)}
        />
      )}

      {renaming && (
        <RenameDialog
          title="שינוי שם התקציב"
          label="שם התקציב"
          value={budget?.name}
          onSave={async (name) => {
            await renameBudget({ budgetId, name })
            setRenaming(false)
          }}
          onCancel={() => setRenaming(false)}
        />
      )}

      {confirmDelete && (
        <ConfirmDialog
          title="למחוק את התקציב?"
          body={`כל הרשומות והחיובים הקבועים של "${budget?.name}" יימחקו, וגם החברים שבו. אי אפשר לבטל.`}
          confirmLabel="מחיקה"
          onConfirm={handleDelete}
          onCancel={() => setConfirmDelete(false)}
        />
      )}

      {pendingStop && (
        <StopRecurring
          template={pendingStop}
          budgetId={budgetId}
          onDone={() => setPendingStop(null)}
        />
      )}
    </>
  )
}
