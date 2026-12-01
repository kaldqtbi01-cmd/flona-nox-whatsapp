let handler = async (m, ctx = {}) => {
  if (!m.isGroup) return m.reply?.('❌ أوامر لوكا للمجموعات فقط')
  if (!ctx.isOwner && !ctx.isROwner) {
    return m.reply?.('❌ تشغيل لوكا أو إيقافها متاح لمطور البوت أو مالكه فقط')
  }

  global.db ||= { data: {} }
  global.db.data ||= {}
  global.db.data.chats ||= {}

  const cmd = String(ctx.command || '').toLowerCase()
  const chats = global.db.data.chats
  let count = 0

  for (const [chatId, group] of Object.entries(chats)) {
    if (!chatId.endsWith('@g.us')) continue
    group.soulAI ||= {}
    if (cmd === 'تشغيل_الذكاء') {
      group.soulAI.enabled = true
      group.soulAI.paused = false
    } else if (cmd === 'ايقاف_الذكاء') {
      group.soulAI.paused = true
    } else if (cmd === 'اطفاء_الذكاء') {
      group.soulAI.enabled = false
      group.soulAI.paused = false
    }
    count += 1
  }

  if (typeof global.db.write === 'function') await global.db.write()

  const message = cmd === 'تشغيل_الذكاء'
    ? `✅ تم تشغيل لوكا في ${count} مجموعة واستعادة الردود فيها.`
    : cmd === 'ايقاف_الذكاء'
      ? `⏸️ تم تجميد لوكا مؤقتًا في ${count} مجموعة مع الاحتفاظ بالإعدادات والذاكرة.`
      : `🛑 تم إطفاء لوكا بالكامل في ${count} مجموعة.`

  return ctx.conn?.sendMessage
    ? ctx.conn.sendMessage(m.chat, { text: message }, { quoted: m })
    : m.reply?.(message)
}

handler.command = /^(تشغيل_الذكاء|ايقاف_الذكاء|اطفاء_الذكاء)$/i
handler.help = []
handler.tags = ['soul', 'global']
handler.group = true

export default handler
