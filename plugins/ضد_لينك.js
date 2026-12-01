const linkRegex = /(?:https?:\/\/|www\.|t\.me\/|wa\.me\/|chat\.whatsapp\.com\/)[^\s]*/i

let handler = async (m, { conn, chat, isAdmin, isROwner, command }) => {
  if (!m.isGroup) return m.reply('❌ للمجموعات فقط')
  if (!isAdmin && !isROwner) return m.reply('❌ للأدمن فقط')

  const isOn = /^(ضد_لينك|antilink)$/i.test(command)
  const { setGroupProtection } = await import('../lib/group-protection.js')
  setGroupProtection(chat, { antiLink: isOn })
  await global.db?.write?.()

  await conn.sendMessage(m.chat, {
    text: isOn
      ? '✅ تم تفعيل منع روابط المجموعات الخارجية في هذه المجموعة فقط. رابط المجموعة الحالية مسموح.'
      : '❌ تم إيقاف منع الروابط في هذه المجموعة فقط',
  }, { quoted: m })
}

handler.all = async function (m, { chat, isAdmin, isROwner, isBotAdmin, isPrems }) {
  if (!m.isGroup || isAdmin || isROwner || isPrems || !m.text || !isBotAdmin) return
  const { getGroupProtection } = await import('../lib/group-protection.js')
  const protection = getGroupProtection(chat || global.db?.data?.chats?.[m.chat])
  if (!protection.antiLink) return

  const groupLinks = [...m.text.matchAll(/(?:https?:\/\/)?chat\.whatsapp\.com\/([0-9A-Za-z_-]+)/gi)].map(match => match[0])
  if (!groupLinks.length) return

  let ownCode = ''
  try { ownCode = await this.groupInviteCode(m.chat) } catch {}
  const ownLink = ownCode ? `chat.whatsapp.com/${ownCode}` : ''
  const hasExternalLink = groupLinks.some(link => link.replace(/^https?:\/\//i, '').toLowerCase() !== ownLink.toLowerCase())
  if (!hasExternalLink) return

  try { await this.sendMessage(m.chat, { delete: m.key }) } catch {}
  await this.sendMessage(m.chat, {
    text: `🚫 تم حذف رابط مجموعة واتساب خارجية في هذه المجموعة.\n👤 العضو: @${m.sender.split('@')[0]}`,
    mentions: [m.sender],
  }, { quoted: m })
}
handler.command = /^(ضد_لينك|antilink|ايقاف_ضد_لينك|antilink_off)$/i
handler.help = ['ضد_لينك', 'ايقاف_ضد_لينك']
handler.tags = ['group']
handler.group = true
handler.admin = true

export default handler
