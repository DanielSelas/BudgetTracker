/**
 * השער של היועץ.
 *
 * מה שנבדק כאן אינו התשובה אלא מי מגיע אליה: המפתח עולה כסף על כל
 * שאלה, וההרשמה לאפליקציה פתוחה, ולכן אסימון תקין אינו הרשאה.
 * הבדיקות עוצרות לפני הקריאה ל-Anthropic, וזו בדיוק הנקודה.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const verifyIdToken = vi.fn()

vi.mock('firebase-admin/app', () => ({
  cert: vi.fn(),
  getApps: () => [{}],
  initializeApp: vi.fn(),
}))

vi.mock('firebase-admin/auth', () => ({
  getAuth: () => ({ verifyIdToken }),
}))

const streamed = vi.fn()

vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    constructor() {
      this.messages = { stream: streamed }
    }
  },
}))

const { default: handler } = await import('../api/chat.js')

/** תשובה מזויפת, שמספיקה כדי לראות באיזה מצב הבקשה נגמרה. */
function fakeResponse() {
  const result = { code: 0, body: null, headers: {}, writableEnded: false, written: '' }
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
    setHeader(key, value) {
      result.headers[key] = value
    },
    write(text) {
      result.written += text
    },
    end() {
      result.writableEnded = true
    },
    get headersSent() {
      return result.written.length > 0
    },
    get writableEnded() {
      return result.writableEnded
    },
  }
}

const post = (overrides = {}) => ({
  method: 'POST',
  headers: { authorization: 'Bearer t' },
  body: { context: 'הקשר', messages: [{ role: 'user', content: 'שאלה' }] },
  ...overrides,
})

async function call(request) {
  const response = fakeResponse()
  await handler(request, response)
  return response.result
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.ANTHROPIC_API_KEY = 'k'
  process.env.CHAT_ALLOWED_UIDS = 'owner-uid, partner-uid'
  verifyIdToken.mockResolvedValue({ uid: 'owner-uid' })
  streamed.mockImplementation(() => {
    const stream = {
      async *[Symbol.asyncIterator]() {
        yield { type: 'content_block_delta', delta: { type: 'text_delta', text: 'תשובה' } }
      },
      finalMessage: async () => ({ stop_reason: 'end_turn' }),
    }
    return stream
  })
})

describe('מי מגיע ליועץ', () => {
  it('מי שברשימה מקבל תשובה', async () => {
    const result = await call(post())
    expect(result.written).toBe('תשובה')
    expect(streamed).toHaveBeenCalledOnce()
  })

  it('מי שאינו ברשימה נדחה, גם עם אסימון תקין', async () => {
    verifyIdToken.mockResolvedValue({ uid: 'someone-else' })
    const result = await call(post())
    expect(result.code).toBe(403)
    expect(streamed).not.toHaveBeenCalled()
  })

  it('רשימה חסרה פירושה שהיועץ סגור, לא שהוא פתוח', async () => {
    delete process.env.CHAT_ALLOWED_UIDS
    const result = await call(post())
    expect(result.code).toBe(503)
    expect(result.body).toEqual({ error: 'chat-no-allowlist' })
    expect(verifyIdToken).not.toHaveBeenCalled()
    expect(streamed).not.toHaveBeenCalled()
  })

  it('רשימה ריקה היא אותו דבר', async () => {
    process.env.CHAT_ALLOWED_UIDS = '  ,  '
    expect((await call(post())).code).toBe(503)
  })

  it('בלי אסימון אין מה לבדוק', async () => {
    const result = await call(post({ headers: {} }))
    expect(result.code).toBe(401)
    expect(streamed).not.toHaveBeenCalled()
  })

  it('אסימון פסול נדחה', async () => {
    verifyIdToken.mockRejectedValue(new Error('bad token'))
    expect((await call(post())).code).toBe(401)
  })

  it('בלי מפתח API אין נקודה בכלל, והשגיאה אומרת מה חסר', async () => {
    delete process.env.ANTHROPIC_API_KEY
    const result = await call(post())
    expect(result.code).toBe(503)
    expect(result.body).toEqual({ error: 'chat-not-configured' })
  })

  it('GET אינו נענה', async () => {
    expect((await call(post({ method: 'GET' }))).code).toBe(405)
  })
})

describe('תקרות על מה שנשלח', () => {
  it('הקשר ענק נחתך ולא נשלח כמו שהוא', async () => {
    await call(post({
      headers: { authorization: 'Bearer t' },
      body: { context: 'א'.repeat(500000), messages: [{ role: 'user', content: 'שאלה' }] },
    }))
    const sent = streamed.mock.calls[0][0]
    expect(sent.system[1].text.length).toBe(20000)
  })

  it('שיחה ארוכה נחתכת לסוף שלה', async () => {
    const many = Array.from({ length: 300 }, (_, index) => ({
      role: 'user', content: `שאלה ${index}`,
    }))
    await call(post({
      headers: { authorization: 'Bearer t' },
      body: { context: '', messages: many },
    }))
    const sent = streamed.mock.calls[0][0]
    expect(sent.messages).toHaveLength(40)
    expect(sent.messages.at(-1).content).toBe('שאלה 299')
  })

  it('הודעה ארוכה נחתכת', async () => {
    await call(post({
      headers: { authorization: 'Bearer t' },
      body: { context: '', messages: [{ role: 'user', content: 'א'.repeat(99999) }] },
    }))
    expect(streamed.mock.calls[0][0].messages[0].content.length).toBe(4000)
  })

  it('בלי הודעות אין מה לשאול', async () => {
    const result = await call(post({
      headers: { authorization: 'Bearer t' },
      body: { context: '', messages: [] },
    }))
    expect(result.code).toBe(400)
    expect(streamed).not.toHaveBeenCalled()
  })
})
