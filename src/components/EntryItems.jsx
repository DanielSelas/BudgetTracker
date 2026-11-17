import { Fragment } from 'react'
import EntryRow from './EntryRow'
import EntryGroup from './EntryGroup'
import { groupEntries } from '../lib/groups'

/** פריט שכולו חיובים שיורדים מעצמם, ולכן שייך לחלק העליון. */
const standing = (item) => (item.kind === 'group'
  ? item.entries.every((entry) => entry.recurringId)
  : Boolean(item.entry.recurringId))

/** רשימת השורות של קטגוריה, כשרשומות מקובצות מוצגות כשורה אחת מכווצת. */
export default function EntryItems({
  entries, authorOf, actions, categories, onStopRecurring,
}) {
  const items = groupEntries(entries)

  /**
   * הכותרת שמפרידה בין מה שמחויב מעצמו למה שהוקלד החודש.
   *
   * הסדר לבדו לא נראה: בתוך כל חצי השמות ממילא יוצאים לפי האלף בית,
   * ובמבט מהיר הרשימה כולה נראית כמו רשימה אחת ממוינת לפי שם. השורה
   * הזו היא מה שהופך את הסדר למשהו שאפשר לראות, ולכן היא מופיעה רק
   * כששני הסוגים באמת קיימים בכרטיס.
   */
  const split = items.findIndex((item) => !standing(item))
  const divide = split > 0 ? split : -1

  return (
    <ul className="entry-list">
      {items.map((item, index) => (
        <Fragment key={item.id}>
          {index === divide && <li className="list-caption">נוסף החודש</li>}
          {item.kind === 'group' ? (
            <EntryGroup
              group={item}
              authorOf={authorOf}
              actions={actions}
              categories={categories}
              onStopRecurring={onStopRecurring}
            />
          ) : (
            <EntryRow
              entry={item.entry}
              author={authorOf?.(item.entry.addedBy)}
              categories={categories}
              groups={actions.groups}
              samePlace={actions.samePlace}
              onUpdate={actions.update}
              onRemove={actions.remove}
              onStopRecurring={onStopRecurring}
            />
          )}
        </Fragment>
      ))}
    </ul>
  )
}
