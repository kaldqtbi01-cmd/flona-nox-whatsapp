const linkRegex = /(?:https?:\/\/|www\.|t\.me\/|wa\.me\/|chat\.whatsapp\.com\/)[^\s]*/i

let handler = async (m, { conn, chat, isAdmin, isROwner, command }) => {
  if (!m.isGroup) return m.reply('❌ للمجموعات فقط')
  if (!isAdmin && !isROwner) return m.reply('❌ للأدمن فقط')

  const isOn = /^(ضد_لينك|antilink)$/i.test(command)
  const { setGlobalGroupProtection } = await import('../lib/group-protection.js')
  setGlobalGroupProtection(global.db, { antiLink: isOn })
  await global.db?.write?.()

  await conn.sendMessage(m.chat, {
    text: isOn
      ? `✅ تم تفعيل حماية الروابط في كل المجموعات\n\nسيتم حذف رابط مجموعة واتساب خارجي، والسماح برابط المجموعة الحالية. روابط القنوات لا تدخل ضمن هذا المنع.`
      : '❌ تم إيقاف حماية الروابط في كل المجموعات',
  }, { quoted: m })
}

handler.all = async function (m, { chat, isAdmin, isROwner, isBotAdmin, isPrems }) {
  if (!m.isGroup || isAdmin || isROwner || isPrems || !m.text || !isBotAdmin) return
  const { getGlobalGroupProtection } = await import('../lib/group-protection.js')
  const protection = getGlobalGroupProtection(global.db)
  if (!protection.antiLink) return

  const groupLinks = [...m.text.matchAll(/https?:\/\/chat\.whatsapp\.com\/([0-9A-Za-z_-]+)/gi)].map(match => match[0])
  if (!groupLinks.length) return

  let ownLink = ''
  try { ownLink = `https://chat.whatsapp.com/${await this.groupInviteCode(m.chat)}` } catch {}
  if (groupLinks.every(link => ownLink && m.text.includes(ownLink))) return

  try {
    await this.sendMessage(m.chat, { delete: m.key })
  } catch {}

  await this.sendMessage(m.chat, {
    text: `🚫 تم حذف رسالة تضم رابط مجموعة واتساب أخرى.\n👤 العضو: @${m.sender.split('@')[0]}\n🔒 رابط مجموعتك الحالية فقط مسموح.`,
    mentions: [m.sender],
  }, { quoted: m })
}
handler.command = /^(ضد_لينك|antilink|ايقاف_ضد_لينك|antilink_off)$/i
handler.help = ['ضد_لينك', 'ايقاف_ضد_لينك']
handler.tags = ['group']
handler.group = true
handler.admin = true

export default handler
