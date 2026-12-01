import test from 'node:test'
import assert from 'node:assert/strict'
import globalControlHandler from '../plugins/flona-soul-global-control.js'

function setup() {
  let writes = 0
  global.db = {
    data: {
      chats: {
        '111@g.us': { soulAI: { enabled: false, paused: false } },
        '222@g.us': { soulAI: { enabled: true, paused: true } },
        '333@s.whatsapp.net': { soulAI: { enabled: false, paused: true } },
      },
    },
    write: async () => { writes += 1 },
  }
  const sent = []
  const conn = { sendMessage: async (_chat, payload) => { sent.push(payload.text) } }
  return { get writes() { return writes }, sent, conn }
}

test('تشغيل لوكا العام يشغّل ويستعيد الردود في كل المجموعات', async () => {
  const state = setup()
  await globalControlHandler({ isGroup: true, chat: '111@g.us' }, {
    command: 'تشغيل_الذكاء', conn: state.conn, isOwner: true,
  })

  assert.equal(global.db.data.chats['111@g.us'].soulAI.enabled, true)
  assert.equal(global.db.data.chats['111@g.us'].soulAI.paused, false)
  assert.equal(global.db.data.chats['222@g.us'].soulAI.enabled, true)
  assert.equal(global.db.data.chats['222@g.us'].soulAI.paused, false)
  assert.equal(global.db.data.chats['333@s.whatsapp.net'].soulAI.enabled, false)
  assert.match(state.sent.at(-1), /2 مجموعة/)
  assert.equal(state.writes, 1)
  delete global.db
})

test('ايقاف وإطفاء لوكا العامان يطبقان على كل المجموعات', async () => {
  const state = setup()
  await globalControlHandler({ isGroup: true, chat: '111@g.us' }, {
    command: 'ايقاف_الذكاء', conn: state.conn, isROwner: true,
  })
  assert.equal(global.db.data.chats['111@g.us'].soulAI.paused, true)
  assert.equal(global.db.data.chats['222@g.us'].soulAI.paused, true)

  await globalControlHandler({ isGroup: true, chat: '111@g.us' }, {
    command: 'اطفاء_الذكاء', conn: state.conn, isOwner: true,
  })
  assert.equal(global.db.data.chats['111@g.us'].soulAI.enabled, false)
  assert.equal(global.db.data.chats['111@g.us'].soulAI.paused, false)
  assert.equal(global.db.data.chats['222@g.us'].soulAI.enabled, false)
  assert.equal(global.db.data.chats['222@g.us'].soulAI.paused, false)
  assert.equal(state.writes, 2)
  delete global.db
})

test('الأوامر العامة للمالك والمطور فقط', async () => {
  const state = setup()
  await globalControlHandler({ isGroup: true, chat: '111@g.us', reply: async text => state.sent.push(text) }, {
    command: 'تشغيل_الذكاء', conn: state.conn, isAdmin: true,
  })
  assert.equal(global.db.data.chats['111@g.us'].soulAI.enabled, false)
  assert.equal(global.db.data.chats['222@g.us'].soulAI.enabled, true)
  assert.match(state.sent.at(-1), /مطور البوت أو مالكه فقط/)
  assert.equal(state.writes, 0)
  delete global.db
})
