const userSpamData = new Map()

const handler = m => m
handler.before = async function (m, { conn, isAdmin, isBotAdmin, isOwner, isROwner, isPrems }) {
  if (!m?.isGroup || !m.sender) return
  const chat = global.db?.data?.chats?.[m.chat] || {}
  const { getGroupProtection } = await import('../lib/group-protection.js')
  const protection = getGroupProtection(chat)
  if (!protection.antiSpam || chat.modoadmin) return
  if (isOwner || isROwner || isAdmin || isPrems) return

  const now = Date.now()
  const key = `${m.chat}:${m.sender}`
  let state = userSpamData.get(key)
  if (!state || now - state.windowStart > protection.spamWindowMs) {
    state = { windowStart: now, count: 0, strikes: state && now - state.lastStrike < 60_000 ? state.strikes : 0, lastStrike: state?.lastStrike || 0 }
    userSpamData.set(key, state)
  }
  state.count++
  if (state.count < protection.antiSpamLimit) return

  state.count = 0
  state.strikes++
  state.lastStrike = now
  if (userSpamData.size > 2000) {
    for (const [id, value] of userSpamData) if (now - value.windowStart > 60_000) userSpamData.delete(id)
  }

  if (isBotAdmin && m.key?.id) {
    await conn.sendMessage(m.chat, { delete: { remoteJid: m.chat, fromMe: false, id: m.key.id, participant: m.key.participant || m.sender } }).catch(() => {})
  }

  const mention = `@${m.sender.split('@')[0]}`
  if (state.strikes < protection.spamStrikes) {
    await conn.reply(m.chat, `⚠️ تنبيه ${state.strikes}/${protection.spamStrikes} لـ ${mention}: خفّف الرسائل المتتابعة.`, m, { mentions: [m.sender] }).catch(() => {})
    return
  }

  if (isBotAdmin) {
    await conn.reply(m.chat, `⛔ تم إخراج ${mention} بعد تكرار السبام ${protection.spamStrikes} مرات في هذه المجموعة.`, m, { mentions: [m.sender] }).catch(() => {})
    await conn.groupParticipantsUpdate(m.chat, [m.sender], 'remove').catch(() => {})
    userSpamData.delete(key)
  }
}

export default handler
