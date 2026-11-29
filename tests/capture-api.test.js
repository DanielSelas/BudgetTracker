/**
 * השער של הקליטה.
 *
 * הנקודה פתוחה לכל האינטרנט, והאסימון הוא כל ההזדהות שיש. מה שנבדק
 * כאן הוא מה נדחה לפני שנוגעים ב-Firestore בכלל, ושהכותרת עובדת
 * כתחליף לשורת השאילתה.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const get = vi.fn()
const limit = vi.fn(() => ({ get }))
const where = vi.fn(() => ({ limit }))
const collection = vi.fn(() => ({ where }))
const set = vi.fn()

vi.mock('firebase-admin/app', () => ({
  cert: vi.fn(),
  getApps: () => [{}],
  initializeApp: vi.fn(),
}))

vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({ collection }),
}))

const { default: handler } = await import('../api/capture.js')

const TOKEN = 'abcdefghijkmnopqrstuvwxyzABCDEF2'

function fakeResponse() {
  const result = { code: 0, body: null }
  return {
    result,
    status(code) {
      result.code = code
      return this
    },
    json(body) {
      result.body = body
      return this
    },
  }
}

async function call(request) {
  const response = fakeResponse()
  await handler({ method: 'POST', headers: {}, query: {}, ...request }, response)
  return response.result
}

/** תקציב שנמצא, עם תיבה שסופרת מה נכתב אליה. */
function budgetFound() {
  get.mockResolvedValue({
    empty: false,
    docs: [{
      get: (field) => (field === 'ownerUid' ? 'owner-uid' : undefined),
      ref: { collection: () => ({ doc: () => ({ set }) }) },
    }],
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  budgetFound()
})

describe('צורת האסימון נבדקת לפני המסד', () => {
  it('אסימון תקין נשאל במסד ונכתב לתיבה', async () => {
    const result = await call({ body: { token: TOKEN, add: '50 סופר' } })
    expect(result.code).toBe(200)
    expect(where).toHaveBeenCalledWith('captureToken', '==', TOKEN)
    expect(set).toHaveBeenCalledOnce()
  })

  it('אסימון באורך שגוי אינו מגיע למסד', async () => {
    const result = await call({ body: { token: 'קצר', add: '50 סופר' } })
    expect(result.code).toBe(401)
    expect(collection).not.toHaveBeenCalled()
  })

  it('אסימון באורך הנכון אבל עם תווים שאינם באלפבית נדחה בלי שאילתה', async () => {
    const result = await call({ body: { token: '../../x'.padEnd(32, 'a'), add: '50 סופר' } })
    expect(result.code).toBe(401)
    expect(collection).not.toHaveBeenCalled()
  })

  it('בלי אסימון בכלל אין שאילתה', async () => {
    const result = await call({ body: { add: '50 סופר' } })
    expect(result.code).toBe(401)
    expect(collection).not.toHaveBeenCalled()
  })

  it('תקציב שלא נמצא מקבל את אותה תשובה בדיוק', async () => {
    get.mockResolvedValue({ empty: true })
    const result = await call({ body: { token: TOKEN, add: '50 סופר' } })
    expect(result.code).toBe(401)
    expect(result.body).toEqual({ error: 'unauthorized' })
  })
})

describe('האסימון בכותרת', () => {
  it('Authorization עובד כמו שורת השאילתה', async () => {
    const result = await call({
      headers: { authorization: `Bearer ${TOKEN}` },
      body: { add: '50 סופר' },
    })
    expect(result.code).toBe(200)
    expect(where).toHaveBeenCalledWith('captureToken', '==', TOKEN)
  })

  it('הכותרת גוברת על השאילתה', async () => {
    await call({
      headers: { authorization: `Bearer ${TOKEN}` },
      query: { token: 'z'.repeat(32) },
      body: { add: '50 סופר' },
    })
    expect(where).toHaveBeenCalledWith('captureToken', '==', TOKEN)
  })

  it('כותרת פסולה נדחית בלי ליפול חזרה לשאילתה', async () => {
    const result = await call({
      headers: { authorization: 'Bearer nope' },
      query: { token: TOKEN },
      body: { add: '50 סופר' },
    })
    expect(result.code).toBe(401)
    expect(collection).not.toHaveBeenCalled()
  })
})

describe('מה שהיה עובד ממשיך לעבוד', () => {
  it('שורת שאילתה בלבד, כמו בקיצור הקיים', async () => {
    const result = await call({ query: { token: TOKEN, add: '50 סופר' } })
    expect(result.code).toBe(200)
    expect(set).toHaveBeenCalledOnce()
  })

  it('גוף טקסט חופשי', async () => {
    const result = await call({ query: { token: TOKEN }, body: '120 שופרסל' })
    expect(result.code).toBe(200)
    expect(set.mock.calls[0][0]).toMatchObject({ amount: 120, createdBy: 'owner-uid' })
  })

  it('בלי סכום אין שורה', async () => {
    const result = await call({ body: { token: TOKEN, add: 'סופר' } })
    expect(result.code).toBe(400)
    expect(set).not.toHaveBeenCalled()
  })

  it('GET אינו נענה', async () => {
    const result = await call({ method: 'GET', query: { token: TOKEN } })
    expect(result.code).toBe(405)
  })
})
