import test from 'node:test'
import assert from 'node:assert/strict'
import { getGroupProtection, setGroupProtection } from '../lib/group-protection.js'
import settingsHandler from '../plugins/group-protection-settings.js'

test('group protection settings stay isolated per group', async () => {
  const first = {}
  const second = {}
  setGroupProtection(first, { antiLink: false, antiSpam: true, antiSpamLimit: 12 })
  setGroupProtection(second, { antiLink: true, antiSpam: false, antiSpamLimit: 7 })

  assert.deepEqual(getGroupProtection(first), { antiLink: false, antiSpam: true, antiSpamLimit: 12, spamWindowMs: 5000, spamStrikes: 3 })
  assert.deepEqual(getGroupProtection(second), { antiLink: true, antiSpam: false, antiSpamLimit: 7, spamWindowMs: 5000, spamStrikes: 3 })
})

test('protection command changes only the current group settings', async () => {
  const first = {}
  const second = { antiLink: true }
  const oldDb = global.db
  global.db = { write: async () => {} }
  try {
    await settingsHandler({ isGroup: true, reply: async () => {} }, { chat: first, text: 'روابط off', isAdmin: true })
    assert.equal(first.antiLink, false)
    assert.equal(second.antiLink, true)
  } finally {
    global.db = oldDb
  }
})
