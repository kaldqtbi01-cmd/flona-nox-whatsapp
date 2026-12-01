import test from 'node:test'
import assert from 'node:assert/strict'
import linkProtection from '../plugins/ضد_لينك.js'

function makeHarness() {
  const sent = []
  const removed = []
  global.db = {
    data: { chats: { 'g1@g.us': { antiLink: true }, 'g2@g.us': { antiLink: true } } },
    write: async () => {},
  }
  const conn = {
    groupInviteCode: async () => 'THISGROUPINVITECODE000000',
    sendMessage: async (...args) => { sent.push(args) },
    groupParticipantsUpdate: async (group, users, action) => { removed.push({ group, users, action }) },
  }
  return { sent, removed, conn }
}

function message(group, sender, id, text) {
  return { isGroup: true, chat: group, sender, text, key: { remoteJid: group, id, participant: sender } }
}

test('external group links warn three times then remove sender, with warnings scoped to group', async () => {
  const { sent, removed, conn } = makeHarness()
  const sender = '123@s.whatsapp.net'
  const context = { isBotAdmin: true }

  await linkProtection.all.call(conn, message('g1@g.us', sender, 'one', 'https://chat.whatsapp.com/OTHERGROUPINVITECODE000000'), context)
  await linkProtection.all.call(conn, message('g1@g.us', sender, 'two', 'chat.whatsapp.com/OTHERGROUPINVITECODE000000'), context)
  assert.equal(removed.length, 0)
  assert.equal(global.db.data.chats['g1@g.us'].antiLinkWarnings[sender], 2)

  await linkProtection.all.call(conn, message('g2@g.us', sender, 'other-group', 'chat.whatsapp.com/OTHERGROUPINVITECODE000000'), context)
  assert.equal(global.db.data.chats['g2@g.us'].antiLinkWarnings[sender], 1)
  assert.equal(removed.length, 0)

  await linkProtection.all.call(conn, message('g1@g.us', sender, 'three', 'chat.whatsapp.com/OTHERGROUPINVITECODE000000'), context)
  assert.deepEqual(removed, [{ group: 'g1@g.us', users: [sender], action: 'remove' }])
  assert.equal(sender in global.db.data.chats['g1@g.us'].antiLinkWarnings, false)
  assert.equal(sent.filter(([, payload]) => payload.delete).length, 4)
  delete global.db
})

test('own group invite link is allowed and admins are exempt', async () => {
  const { sent, removed, conn } = makeHarness()
  await linkProtection.all.call(conn, message('g1@g.us', 'a@s.whatsapp.net', 'own', 'https://chat.whatsapp.com/THISGROUPINVITECODE000000'), { isBotAdmin: true })
  await linkProtection.all.call(conn, message('g1@g.us', 'b@s.whatsapp.net', 'admin', 'chat.whatsapp.com/OTHERGROUPINVITECODE000000'), { isBotAdmin: true, isAdmin: true })
  assert.equal(sent.length, 0)
  assert.equal(removed.length, 0)
  assert.equal(global.db.data.chats['g1@g.us'].antiLinkWarnings, undefined)
  delete global.db
})
