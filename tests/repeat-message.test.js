import assert from 'node:assert/strict'
import test from 'node:test'
import handler, { createRepeatMessageHandler } from '../plugins/repeat-message.js'

function setup() {
  const sent = []
  const replies = []
  const conn = { sendMessage: async (chat, payload) => { sent.push({ chat, payload }) } }
  const m = { chat: 'group@g.us', reply: async text => { replies.push(text) } }
  return { sent, replies, conn, m }
}

test('repeat command matches numeric .تكرار_N syntax', () => {
  assert.equal(handler.command.test('تكرار_1'), true)
  assert.equal(handler.command.test('تكرار_100'), true)
  assert.equal(handler.command.test('تكرار_500'), true)
  assert.equal(handler.command.test('تكرار_501'), true)
  assert.equal(handler.command.test('تكرار_abc'), false)
  assert.equal(handler.command.test('تكرار'), false)
})

test('repeat command denies non-owner/developer without sending the text', async () => {
  const { sent, replies, conn, m } = setup()
  const run = createRepeatMessageHandler({ delayMs: 0 })
  await run(m, { conn, text: 'hello', command: 'تكرار_2', isROwner: false })
  assert.equal(sent.length, 0)
  assert.match(replies[0], /المالك والمطورين فقط/)
})

test('authorized owner can repeat a message up to the requested count', async () => {
  const { sent, replies, conn, m } = setup()
  const run = createRepeatMessageHandler({ delayMs: 0 })
  await run(m, { conn, text: 'صباح الخير', command: 'تكرار_3', isROwner: true })
  assert.equal(sent.length, 3)
  assert.ok(sent.every(item => item.chat === m.chat && item.payload.text === 'صباح الخير'))
  assert.match(replies.at(-1), /3 من 3 رسالة/)
})

test('default repeat interval is 2000 milliseconds between messages', async () => {
  const { conn, m } = setup()
  const delays = []
  const run = createRepeatMessageHandler({ wait: async ms => { delays.push(ms) } })
  await run(m, { conn, text: 'hello', command: 'تكرار_3', isROwner: true })
  assert.deepEqual(delays, [2000, 2000])
})

test('rate-overlimit retries with progressive backoff, then continues', async () => {
  const { sent, replies, conn, m } = setup()
  const delays = []
  let calls = 0
  conn.sendMessage = async (chat, payload) => {
    calls += 1
    if (calls === 1) throw new Error('rate-overlimit')
    sent.push({ chat, payload })
  }
  const run = createRepeatMessageHandler({ wait: async ms => { delays.push(ms) } })
  await run(m, { conn, text: 'hello', command: 'تكرار_1', isROwner: true })
  assert.equal(calls, 2)
  assert.deepEqual(delays, [5000])
  assert.equal(sent.length, 1)
  assert.match(replies.at(-1), /اكتمل الإرسال/)
})

test('persistent rate-overlimit stops after bounded retries', async () => {
  const { sent, replies, conn, m } = setup()
  const delays = []
  let calls = 0
  conn.sendMessage = async () => {
    calls += 1
    throw new Error('rate-overlimit')
  }
  const run = createRepeatMessageHandler({ wait: async ms => { delays.push(ms) } })
  const originalError = console.error
  console.error = () => {}
  try {
    await run(m, { conn, text: 'hello', command: 'تكرار_2', isROwner: true })
  } finally {
    console.error = originalError
  }
  assert.equal(calls, 4)
  assert.deepEqual(delays, [5000, 10000, 20000])
  assert.equal(sent.length, 0)
  assert.match(replies.at(-1), /توقف الإرسال بعد 0 من 2 رسالة بسبب حد الإرسال من واتساب/)
})

test('repeat command accepts 500 messages and rejects counts over 500', async () => {
  const atLimit = setup()
  const run = createRepeatMessageHandler({ delayMs: 0 })
  await run(atLimit.m, { conn: atLimit.conn, text: 'hello', command: 'تكرار_500', isROwner: true })
  assert.equal(atLimit.sent.length, 500)

  const overLimit = setup()
  await run(overLimit.m, { conn: overLimit.conn, text: 'hello', command: 'تكرار_501', isROwner: true })
  assert.equal(overLimit.sent.length, 0)
  assert.match(overLimit.replies[0], /الحد الأقصى.*500/)

  const empty = setup()
  await run(empty.m, { conn: empty.conn, text: '  ', command: 'تكرار_2', isROwner: true })
  assert.equal(empty.sent.length, 0)
  assert.match(empty.replies[0], /اكتب النص/)
})

test('only one repeat job can run at a time', async () => {
  const { sent, replies, conn, m } = setup()
  const run = createRepeatMessageHandler({ delayMs: 5 })
  const first = run(m, { conn, text: 'one', command: 'تكرار_2', isROwner: true })
  await run(m, { conn, text: 'two', command: 'تكرار_2', isROwner: true })
  await first
  assert.equal(sent.length, 2)
  assert.ok(replies.some(message => /إرسال تكرار جارٍ/.test(message)))
})
