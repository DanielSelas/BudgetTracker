import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import Avatar from '../components/Avatar'
import Welcome from '../components/Welcome'
import ProfileSheet from '../components/ProfileSheet'
import { AuthContext } from '../context/AuthContext'
import BackToBudgets from '../components/BackToBudgets'
import { orderByCharge, upcomingCharge } from '../lib/recurring'
import UpcomingCharges from '../components/UpcomingCharges'
import Commitments from '../components/Commitments'
import ImportSheet from '../components/ImportSheet'
import BottomNav from '../components/BottomNav'
import CategoryCard from '../components/CategoryCard'
import InboxCard from '../components/InboxCard'
import CaptureSetup from '../components/CaptureSetup'
import UnplannedCard from '../components/UnplannedCard'
import SummaryCard from '../components/SummaryCard'
import MonthOutlook from '../components/MonthOutlook'
import MonthBreakdown from '../components/MonthBreakdown'
import IncomeSheet from '../components/IncomeSheet'
import BaseAmountDialog from '../components/BaseAmountDialog'
import MonthPicker from '../components/MonthPicker'
import EntrySheet from '../components/EntrySheet'
import EntryRow from '../components/EntryRow'
import { shekels } from '../lib/format'
import { groupByCategory } from '../hooks/useEntries'
import {
  BUDGET_TYPES, CATEGORIES, GOAL_CATEGORIES, GOAL_ORDER,
  TRIP_CATEGORIES, TRIP_ORDER,
  summarizeMonth, summarizeTrip, summarizeGoal,
} from '../lib/model'
import '../index.css'
import '../App.css'

const m1 = { uid: 'u1', displayName: 'דניאל', role: 'owner' }
const m2 = { uid: 'u2', displayName: 'נועה', role: 'member' }
const idx = new Map([['u1', { member: m1, index: 0 }], ['u2', { member: m2, index: 1 }]])
const authorOf = (uid) => idx.get(uid) ?? null
const noop = () => {}
const actions = { add: async () => {}, update: async () => {}, remove: () => {} }

const entries = [
  { id: '1', category: 'income', budgetGroup: 'none', name: 'משכורת דניאל', plannedAmount: 14200, actualAmount: 14200, addedBy: 'u1', recurringId: 'r1' },
  { id: '2', category: 'income', budgetGroup: 'none', name: 'משכורת נועה', plannedAmount: 10400, actualAmount: 10400, addedBy: 'u2', recurringId: 'r5' },
  { id: '3', category: 'fixed', budgetGroup: 'fixed', name: 'שכר דירה', plannedAmount: 5200, actualAmount: 5200, addedBy: 'u1', recurringId: 'r2' },
  { id: '4', category: 'fixed', budgetGroup: 'fixed', name: 'קנייה גדולה', plannedAmount: 0, actualAmount: 1240, addedBy: 'u2', groupKey: 'קניות בסופר', date: '2026-09-03' },
  { id: '4b', category: 'fixed', budgetGroup: 'fixed', name: 'חלב ולחם', plannedAmount: 0, actualAmount: 38, addedBy: 'u1', groupKey: 'קניות בסופר', date: '2026-09-14' },
  { id: '4c', category: 'fixed', budgetGroup: 'fixed', name: 'השלמות לשבת', plannedAmount: 0, actualAmount: 822, addedBy: 'u2', groupKey: 'קניות בסופר' },
  { id: '5', category: 'fixed', budgetGroup: 'fixed', name: 'חשמל, מים, אינטרנט', plannedAmount: 850, actualAmount: 850, addedBy: 'u1', recurringId: 'r6' },
  { id: '6', category: 'leisure', budgetGroup: 'leisure', name: 'מסעדות ובילויים', plannedAmount: 1500, actualAmount: 1860, addedBy: 'u2' },
  { id: '7', category: 'leisure', budgetGroup: 'leisure', name: 'קפה בחוץ', plannedAmount: 400, actualAmount: 420, addedBy: 'u1' },
  { id: '9', category: 'fund', budgetGroup: 'savings', name: 'קרן השתלמות', plannedAmount: 4000, actualAmount: 4000, addedBy: 'u1' },
  { id: '11', category: 'unplanned', budgetGroup: 'none', name: 'תיקון רכב', plannedAmount: 0, actualAmount: 1800, addedBy: 'u1' },
  { id: '12', category: 'unplanned', budgetGroup: 'none', name: 'טיול: איטליה', plannedAmount: 0, actualAmount: 1200, addedBy: 'u1', linkedTripId: 't1' },
]
const templates = [
  { id: 'r2', active: true, offCard: true, dueDay: 1, name: 'שכר דירה', actualAmount: 5200 },
  { id: 'r1', active: true, category: 'income', dueDay: 10, name: 'משכורת דניאל', actualAmount: 14200 },
  // יום בחודש גם לחשמל, כדי שהצילום יראה את הסדר לפי יום החיוב
  { id: 'r6', active: true, dueDay: 12, name: 'חשמל, מים, אינטרנט', actualAmount: 850 },
  { id: 'r5', active: true, category: 'income', dueDay: 1, name: 'משכורת נועה', actualAmount: 10400 },
]
const summary = {
  ...summarizeMonth(entries, { fixedBase: 20000 }),
  upcoming: upcomingCharge(entries, templates),
}
// דרך אותן פונקציות כמו באפליקציה, אחרת הצילום מראה סדר אחר מהמסך
const grouped = groupByCategory(entries)
const byCategory = Object.fromEntries(
  Object.entries(grouped).map(([category, list]) => [category, orderByCharge(list, templates)]),
)
// אותו סדר כמו ב-MonthView: הכנסה אינה כרטיס קטגוריה
const ORDER = ['fixed', 'leisure', 'fund']

const tripEntries = [
  { id: 'a', category: 'lodging', name: 'מלון באתונה', actualAmount: 3200, addedBy: 'u1', date: '2026-08-02' },
  { id: 'b', category: 'lodging', name: 'צימר בסנטוריני', actualAmount: 2400, addedBy: 'u2', date: '2026-08-05' },
  { id: 'c', category: 'transport', name: 'טיסות', actualAmount: 2800, addedBy: 'u1', date: '2026-07-30' },
  { id: 'd', category: 'attractions', name: 'אקרופוליס', actualAmount: 260, addedBy: 'u1', date: '2026-08-03' },
  { id: 'e', category: 'dining', name: 'מסעדות', actualAmount: 1450, addedBy: 'u2', date: '2026-08-04' },
  { id: 'f', category: 'shopping', name: 'מזכרות', actualAmount: 380, addedBy: 'u1', date: '2026-08-06' },
]
const trip = summarizeTrip(tripEntries, 12000)

function Month() {
  return (
    <main className="app">
      <div className="sticky-head">
        <BackToBudgets onClick={noop} />
        <MonthPicker month="2026-09" onChange={noop} subtitle="משק הבית · משותף" billingDay={10} />
      </div>
      <div className="app-scroll">
        <SummaryCard summary={summary} />
        <UpcomingCharges summary={summary} templates={templates} billingDay={2} />
        {ORDER.map((category) => (
          <CategoryCard key={category} category={category} entries={byCategory[category]}
            group={summary.groups[CATEGORIES[category].budgetGroup]} authorOf={authorOf}
            actions={actions} onAdd={noop} onStopRecurring={noop} />
        ))}
        <UnplannedCard summary={summary} entries={byCategory.unplanned}
          authorOf={authorOf} actions={actions} onAdd={noop} onStopRecurring={noop} />

        <div className="budget-actions">
          <button type="button" className="btn-text">חיובים קבועים</button>
          <button type="button" className="btn-text">הזמנת שותף</button>
          <button type="button" className="btn-text">סכום הבסיס</button>
          <button type="button" className="btn-text">מועד חיוב</button>
          <button type="button" className="btn-text">שינוי שם</button>
          <button type="button" className="btn-text danger-text">מחיקה</button>
        </div>
      </div>
      <button type="button" className="fab" aria-label="הוספת הוצאה"><span className="plus" aria-hidden="true">+</span></button>
      <BottomNav active="month" onChange={noop} />
    </main>
  )
}

function Reserve() {
  return (
    <main className="app">
      <div className="app-scroll">
        <UnplannedCard summary={summary} entries={byCategory.unplanned}
          authorOf={authorOf} actions={actions} onAdd={noop} onStopRecurring={noop} />
        <CategoryCard category="fund" entries={byCategory.fund}
          group={summary.groups.savings} authorOf={authorOf}
          actions={actions} onAdd={noop} onStopRecurring={noop} />
      </div>
      <BottomNav active="month" onChange={noop} />
    </main>
  )
}

function Home() {
  return (
    <main className="app">
      <div className="app-scroll">
        <header className="screen-head">
          <div><h1>התקציבים שלי</h1><p className="muted">daniel@mail.com</p></div>
          <button type="button" className="btn-text quiet">התנתקות</button>
        </header>
        <ul className="budget-list">
          <li><button type="button" className="budget-card shared">
            <span className="budget-card-top">
              <span className="budget-name">משק הבית</span>
              <span className="tag-row">
                <span className="tag quiet">משק בית</span>
                <span className="tag shared">משותף · 2</span>
              </span>
            </span>
            <span className="member-row">
              <Avatar member={m1} index={0} /><Avatar member={m2} index={1} stacked />
              <span className="names">דניאל ונועה · נוצר על ידך</span>
            </span>
            <span className="budget-remaining">נשאר החודש <strong className="num">{shekels(summary.balance)}</strong></span>
          </button></li>
          <li><button type="button" className="budget-card">
            <span className="budget-card-top">
              <span className="budget-name">יוון באוגוסט</span>
              <span className="tag-row">
                <span className="tag quiet">טיול</span>
                <span className="tag">אישי</span>
              </span>
            </span>
            <span className="member-row">
              <Avatar member={m1} index={0} /><span className="names">רק אתה רואה אותו</span>
            </span>
            <span className="budget-remaining">נשאר מהמסגרת <strong className="num">{shekels(trip.remaining)}</strong></span>
          </button></li>
        </ul>
        <button type="button" className="dashed-card">+ תקציב חדש או הצטרפות עם קוד</button>
      </div>
      <BottomNav active="budgets" onChange={noop} />
    </main>
  )
}

function Types() {
  return (
    <main className="app">
      <div className="app-scroll">
        <header className="screen-head"><div><h1>תקציב חדש</h1></div></header>
        <form className="sheet sheet-static">
          <div className="cat-pills">
            <button type="button" className="cat-pill" data-category="fixed" aria-pressed="true">תקציב חדש</button>
            <button type="button" className="cat-pill" data-category="income">הצטרפות עם קוד</button>
          </div>
          <div className="type-choice">
            {Object.entries(BUDGET_TYPES).map(([key, meta], i) => (
              <button key={key} type="button" className="type-option" aria-pressed={i === 1}>
                <span className="type-label">{meta.label}</span>
                <span className="type-hint">{meta.hint}</span>
              </button>
            ))}
          </div>
          <label className="field">שם התקציב
            <input className="input" defaultValue="יוון באוגוסט" />
          </label>
          <label className="field">מסגרת לטיול
            <input className="input num" defaultValue="12000" />
          </label>
          <label className="field">לחייב את השארית של
            <select className="input rtl" defaultValue="b1">
              <option value="b1">משק הבית</option>
            </select>
          </label>
          <div className="sheet-actions">
            <button type="button" className="btn-primary">יצירה</button>
            <button type="button" className="btn-secondary">ביטול</button>
          </div>
        </form>
      </div>
    </main>
  )
}

function Trip() {
  return (
    <main className="app">
      <div className="sticky-head">
        <header className="trip-head"><h1>יוון באוגוסט</h1><p className="muted">משותף · 2</p></header>
      </div>
      <div className="app-scroll">
        <section className="summary">
          <div className="summary-hero">
            <span className="cap">נשאר מהמסגרת</span>
            <span className="amount num">{shekels(trip.remaining)}</span>
          </div>
          <div className="summary-tiles">
            <div><span className="cap">מסגרת</span><span className="val num">{shekels(trip.frame)}</span></div>
            <div><span className="cap">הוצא</span><span className="val num">{shekels(trip.spent)}</span></div>
          </div>
          <div className="bar"><div className="bar-fill" style={{ width: `${trip.progress}%` }} /></div>
        </section>
        <p className="hint center">ההוצאות כאן מופיעות גם בשארית של תקציב הבית, כשורה אחת לכל חודש. מסונכרן ✓</p>
        {TRIP_ORDER.map((category) => (
          <section className="cat-card" data-category={category} key={category}>
            <div className="cat-head">
              <span className="cat-title"><span className="dot" /><h2>{TRIP_CATEGORIES[category].label}</h2></span>
              <span className="cat-total num">{shekels(trip.totals[category])}</span>
            </div>
            {trip.byCategory[category].length > 0 ? (
              <ul className="entry-list">
                {trip.byCategory[category].map((e) => (
                  <EntryRow key={e.id} entry={e} author={authorOf(e.addedBy)}
                    onUpdate={actions.update} onRemove={actions.remove} />
                ))}
              </ul>
            ) : <p className="empty">אין עדיין שורות</p>}
            <button type="button" className="btn-text">+ הוספה</button>
          </section>
        ))}
      </div>
      <button type="button" className="fab" aria-label="הוספת הוצאה"><span className="plus" aria-hidden="true">+</span></button>
      <BottomNav active="month" onChange={noop} type="trip" />
    </main>
  )
}

function SheetShot() {
  return (
    <>
      <Month />
      <EntrySheet month="2026-09" initialCategory="fixed" summary={summary}
        me={{ member: m1, index: 0 }} partner="נועה" onSubmit={async () => {}} onClose={noop} />
    </>
  )
}

function LoginShot() {
  return (
    <main className="app login">
      <div className="login-blob one" /><div className="login-blob two" />
      <div className="login-inner">
        <div className="login-mark">ב</div>
        <h1>בית ותקציב</h1>
        <p className="muted">שניכם, אותו חודש, אותה תמונה.</p>
      </div>
      <form className="login-form">
        <div className="cat-pills">
          <button type="button" className="cat-pill" data-category="fixed" aria-pressed="true">כניסה</button>
          <button type="button" className="cat-pill" data-category="income">הרשמה</button>
        </div>
        <label className="field">אימייל<input className="input ltr" defaultValue="daniel@mail.com" /></label>
        <label className="field">סיסמה<input className="input ltr" type="password" defaultValue="12345678" /></label>
        <button type="button" className="btn-primary">כניסה</button>
        <button type="button" className="btn-secondary">המשך עם Google</button>
        <p className="hint center">אין לכם עדיין חשבון? עברו להרשמה.</p>
      </form>
    </main>
  )
}

const goalEntries = [
  { id: 'g1', category: 'deposit', name: 'הפקדה חודשית', actualAmount: 2500, addedBy: 'u1', date: '2026-07-01' },
  { id: 'g2', category: 'deposit', name: 'בונוס', actualAmount: 4000, addedBy: 'u2', date: '2026-08-01' },
  { id: 'g3', category: 'deposit', name: 'הפקדה חודשית', actualAmount: 2500, addedBy: 'u1', date: '2026-09-01' },
  { id: 'g4', category: 'withdrawal', name: 'תיקון דחוף', actualAmount: 1200, addedBy: 'u2', date: '2026-08-20' },
]
const goal = summarizeGoal(goalEntries, 40000)

function Goal() {
  return (
    <main className="app">
      <div className="sticky-head">
        <header className="trip-head"><h1>רכב חדש</h1><p className="muted">משותף · 2</p></header>
      </div>
      <div className="app-scroll">
        <section className="summary">
          <div className="summary-hero">
            <span className="cap">נחסך עד היום</span>
            <span className="amount num">{shekels(goal.saved)}</span>
          </div>
          <div className="summary-tiles">
            <div><span className="cap">יעד</span><span className="val num">{shekels(goal.target)}</span></div>
            <div><span className="cap">נשאר לחסוך</span><span className="val num">{shekels(goal.remaining)}</span></div>
          </div>
          <div className="bar"><div className="bar-fill goal" style={{ width: `${goal.progress}%` }} /></div>
        </section>
        <p className="hint center">ההפקדות כאן מופיעות גם בקרן של תקציב הבית, כשורה אחת לכל חודש. מסונכרן ✓</p>
        {GOAL_ORDER.map((category) => (
          <section className="cat-card" data-category={category} key={category}>
            <div className="cat-head">
              <span className="cat-title"><span className="dot" /><h2>{GOAL_CATEGORIES[category].label}</h2></span>
              <span className="cat-total num">{shekels(goal.totals[category])}</span>
            </div>
            {goal.byCategory[category].length > 0 ? (
              <ul className="entry-list">
                {goal.byCategory[category].map((e) => (
                  <EntryRow key={e.id} entry={e} author={authorOf(e.addedBy)}
                    onUpdate={actions.update} onRemove={actions.remove} />
                ))}
              </ul>
            ) : <p className="empty">אין עדיין שורות</p>}
            <button type="button" className="btn-text">+ הוספה</button>
          </section>
        ))}
      </div>
      <button type="button" className="fab" aria-label="הוספת הפקדה"><span className="plus" aria-hidden="true">+</span></button>
      <BottomNav active="month" onChange={noop} type="goal" />
    </main>
  )
}

/**
 * עריכת שורה עם הקיבוץ שבה.
 *
 * אינה ברשימת הצילומים: הטופס נפתח בלחיצה, וצילום אוטומטי היה תופס
 * שלוש שורות סגורות שאינן מראות דבר. המסך הזה הוא לבדיקה בדפדפן.
 */
const GroupingRows = () => {
  const rows = [
    { id: 'g1', name: 'מקס סטוק', category: 'leisure', actualAmount: 92, date: '2026-09-04' },
    { id: 'g2', name: 'מקס סטוק סניף 12', category: 'leisure', actualAmount: 41, date: '2026-09-11' },
    { id: 'g3', name: 'מקס סטוק רמת גן', category: 'leisure', actualAmount: 67, date: '2026-09-19' },
  ]
  return (
    <main className="app">
      <div className="app-scroll">
        <section className="cat-card" data-category="leisure">
          <div className="cat-head">
            <span className="cat-title"><span className="dot" /><h2>משתנות</h2></span>
            <span className="cat-total num"><strong>{shekels(200)}</strong></span>
          </div>
          <ul className="entry-list">
            {rows.map((row) => (
              <EntryRow
                key={row.id}
                entry={row}
                categories={[]}
                groups={['מסעדות', 'סופר', 'ביגוד']}
                samePlace={(entry) => rows.filter((other) => other.id !== entry.id)}
                onUpdate={async () => {}}
                onRemove={noop}
              />
            ))}
          </ul>
        </section>
      </div>
      <BottomNav active="month" onChange={noop} />
    </main>
  )
}

const SCREENS = {
  grouping: <GroupingRows />,
  // ההכנסות נפתחות מהאריח בסיכום, ולכן הן מוצגות מעל מסך החודש
  income: (
    <>
      <Month />
      <IncomeSheet
        month="2026-09"
        entries={byCategory.income}
        actions={actions}
        onAdd={noop}
        onClose={noop}
      />
    </>
  ),
  month: <Month />, reserve: <Reserve />, home: <Home />,
  types: <Types />, trip: <Trip />, goal: <Goal />, sheet: <SheetShot />, login: <LoginShot />,
  // ההסבר מוצג מעל מסך החודש, כי זה ההקשר שבו הוא מופיע באמת
  intro: <><Month /><Welcome onClose={noop} /></>,
  commitments: (
    <>
      <Month />
      <Commitments
        budgetId="b1"
        month="2026-09"
        templates={[
          { id: 'r2', active: true, name: 'שכר דירה', category: 'fixed',
            actualAmount: 5200, offCard: true, dueDay: 1, startMonth: '2026-01',
            endMonth: '2027-08' },
          { id: 'r1', active: true, name: 'משכורת דניאל', category: 'income',
            actualAmount: 14200, dueDay: 10, startMonth: '2026-01' },
          { id: 'r6', active: true, name: 'חשמל, מים, אינטרנט', category: 'fixed',
            actualAmount: 850, startMonth: '2026-01' },
        ]}
        onStop={noop}
        onAdd={noop}
        onClose={noop}
      />
    </>
  ),
  import: (
    <>
      <Month />
      <ImportSheet onImport={async () => ({ written: 0 })} onClose={noop} />
    </>
  ),
  capture: (
    <>
      <Month />
      <CaptureSetup budgetId="b1" token={'k7Qm2xRv9TpLd4Wn6YbZ3sHgJfA8Ce5U'} onClose={noop} />
    </>
  ),
  // שורה מסווגת ושורה שאינה, כי אלה שני המצבים: אישור בלחיצה אחת,
  // ובחירה שגם מלמדת להבא
  inbox: (
    <main className="app">
      <div className="sticky-head">
        <BackToBudgets onClick={noop} />
        <MonthPicker month="2026-09" onChange={noop} subtitle="משק הבית · משותף" billingDay={10} />
      </div>
      <div className="app-scroll">
        <InboxCard
          items={[
            { id: 'c1', name: 'שופרסל דיל', amount: 212, date: '2026-09-14',
              suggestedCategory: 'fixed', groupKey: 'סופר' },
            { id: 'c2', name: 'ביסטרו 51', amount: 164, date: '2026-09-15' },
          ]}
          groups={[
            { key: 'סופר', total: 1278, category: 'fixed' },
            { key: 'דלק', total: 420, category: 'fixed' },
          ]}
          onApprove={async () => {}}
          onDismiss={noop}
        />
        <SummaryCard summary={summary} />
      </div>
      <BottomNav active="month" onChange={noop} />
    </main>
  ),
  split: (
    <>
      <main className="app"><div className="app-scroll" /></main>
      <BaseAmountDialog
        value={20000}
        ratios={{ fixed: 0.4, leisure: 0.4, savings: 0.2 }}
        onSave={noop}
        onCancel={noop}
      />
    </>
  ),
  breakdown: (
    <>
      <main className="app"><div className="app-scroll" /></main>
      <MonthBreakdown
        month="2026-08"
        baseAmount={20000}
        onClose={noop}
        entries={[
          { category: 'leisure', name: 'מסעדות ובילויים', actualAmount: 1820 },
          { category: 'leisure', name: 'ארומה', actualAmount: 380 },
          // קבוצה שהשורה בתוכה נקראת אחרת: אמורה להתאחד עם המסעדות
          { category: 'leisure', name: 'ביס', groupKey: 'קפה בחוץ', actualAmount: 350 },
          { category: 'leisure', name: 'זארה', actualAmount: 740 },
          { category: 'leisure', name: 'קסטרו', actualAmount: 310 },
          { category: 'leisure', name: 'שופרסל', actualAmount: 1280 },
          { category: 'leisure', name: 'סונול', actualAmount: 620 },
          { category: 'leisure', name: 'סופר פארם', actualAmount: 240 },
          { category: 'leisure', name: 'יס פלאנט', actualAmount: 180 },
          // שמות שהוקלדו ביד: שניים מהם מתאחדים ל"מתנה"
          { category: 'leisure', name: 'מתנה לאיתן', actualAmount: 300 },
          { category: 'leisure', name: 'מתנה לדוזי', actualAmount: 130 },
          { category: 'leisure', name: 'רכב', actualAmount: 1410 },
          { category: 'unplanned', name: 'מוסך אלי', actualAmount: 900 },
          // שתי השורות האחרונות אמורות לא להופיע בפילוח: אחת קבועה
          // שהוקלדה ביד, והשנייה נולדה מתבנית
          { category: 'fixed', name: 'ביטוח רכב', actualAmount: 410 },
          { category: 'fixed', name: 'שכר דירה', actualAmount: 5200, recurringId: 'r2' },
        ]}
      />
    </>
  ),
  outlook: (
    <main className="app">
      <div className="app-scroll">
        <MonthOutlook outlook={{ level: 'income', gap: 1420, worst: { group: 'leisure' } }} />
        <MonthOutlook outlook={{ level: 'plan', gap: 860, worst: { group: 'fixed' } }} />
      </div>
      <BottomNav active="month" onChange={noop} />
    </main>
  ),
  profile: (
    <AuthContext.Provider
      value={{ user: { uid: 'u1', displayName: 'דניאל סלע', email: 'daniel@mail.com' } }}
    >
      <main className="app"><div className="app-scroll" /></main>
      <ProfileSheet profile={{ displayName: 'דניאל סלע', tone: 'a1' }} onClose={noop} />
    </AuthContext.Provider>
  ),
}
const which = new URLSearchParams(location.search).get('s') || 'month'
createRoot(document.getElementById('root')).render(<StrictMode>{SCREENS[which]}</StrictMode>)
