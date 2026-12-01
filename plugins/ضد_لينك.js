const linkRegex = /(?:https?:\/\/)?chat\.whatsapp\.com\/([0-9A-Za-z_-]+)/gi

let handler = async (m, { conn, chat, isAdmin, isROwner, isOwner, command }) => {
  if (!m.isGroup) return m.reply('❌ للمجموعات فقط')
  if (!isAdmin && !isROwner && !isOwner) return m.reply('❌ للأدمن فقط')

  const isOn = /^(ضد_لينك|antilink)$/i.test(command)
  const { setGroupProtection } = await import('../lib/group-protection.js')
  setGroupProtection(chat, { antiLink: isOn })
  await global.db?.write?.()

  await conn.sendMessage(m.chat, {
    text: isOn
      ? '✅ تم تفعيل منع روابط المجموعات الخارجية في هذه المجموعة فقط. رابط المجموعة الحالية مسموح، وبعد 3 إنذارات يُطرد العضو.'
      : '❌ تم إيقاف منع الروابط في هذه المجموعة فقط',
  }, { quoted: m })
}

handler.all = async function (m, { chat, isAdmin, isROwner, isOwner, isBotAdmin, isPrems }) {
  if (!m.isGroup || !m.sender || !m.text || isAdmin || isROwner || isOwner || isPrems || !isBotAdmin) return
  const { getGroupProtection } = await import('../lib/group-protection.js')
  const protection = getGroupProtection(chat || global.db?.data?.chats?.[m.chat])
  if (!protection.antiLink) return

  const links = [...m.text.matchAll(linkRegex)].map(match => match[1])
  if (!links.length) return

  let ownCode = ''
  try { ownCode = await this.groupInviteCode(m.chat) } catch {}
  const hasExternalLink = links.some(code => code.toLowerCase() !== String(ownCode).toLowerCase())
  if (!hasExternalLink) return

  const dbChat = global.db?.data?.chats?.[m.chat] || chat
  if (!dbChat) return
  dbChat.antiLinkWarnings ||= {}
  const warnings = dbChat.antiLinkWarnings
  const sender = m.sender
  warnings[sender] = (Number(warnings[sender]) || 0) + 1
  const count = warnings[sender]

  if (m.key) {
    await this.sendMessage(m.chat, { delete: m.key }).catch(() => {})
  }

  const mention = `@${sender.split('@')[0]}`
  if (count < 3) {
    await this.sendMessage(m.chat, {
      text: `⚠️ إنذار ${count}/3 لـ ${mention}: ممنوع نشر روابط المجموعات الأخرى. بعد الإنذار الثالث سيتم إخراجك.`,
      mentions: [sender],
    }, { quoted: m }).catch(() => {})
    await global.db?.write?.()
    return
  }

  try {
    await this.groupParticipantsUpdate(m.chat, [sender], 'remove')
    delete warnings[sender]
    await this.sendMessage(m.chat, {
      text: `🚫 تم إخراج ${mention} بعد 3 إنذارات بسبب نشر روابط مجموعات خارجية.`,
      mentions: [sender],
    }, { quoted: m }).catch(() => {})
  } catch (error) {
    await this.sendMessage(m.chat, {
      text: `⚠️ وصل ${mention} إلى الإنذار 3/3، لكن تعذّر إخراجه. تحقق من صلاحيات مشرف البوت.`,
      mentions: [sender],
    }, { quoted: m }).catch(() => {})
    console.error('[antiLink] تعذر إخراج العضو:', error?.message || error)
  }
  await global.db?.write?.()
}
handler.command = /^(ضد_لينك|antilink|ايقاف_ضد_لينك|antilink_off)$/i
handler.help = ['ضد_لينك', 'ايقاف_ضد_لينك']
handler.tags = ['group']
handler.group = true
handler.admin = true

export default handler
