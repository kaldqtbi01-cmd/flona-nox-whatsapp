const handler = async (m, { chat, text, usedPrefix, isAdmin, isOwner, isROwner }) => {
  if (!m.isGroup) return m.reply('إعدادات الحماية متاحة داخل المجموعة فقط.')
  if (!isAdmin && !isOwner && !isROwner) return m.reply('❌ إعدادات الحماية متاحة للمشرفين والمطور فقط.')

  const { setGlobalGroupProtection, getGlobalGroupProtection } = await import('../lib/group-protection.js')
  const parts = String(text || '').trim().split(/\s+/).filter(Boolean)
  const setting = (parts[0] || '').toLocaleLowerCase()
  const value = (parts[1] || '').toLocaleLowerCase()
  const enabled = /^(on|تشغيل|تفعيل|نعم)$/.test(value)
  const disabled = /^(off|ايقاف|إيقاف|تعطيل|لا)$/.test(value)

  if (/^(روابط|الروابط|antilink)$/.test(setting) && (enabled || disabled)) {
    setGlobalGroupProtection(global.db, { antiLink: enabled })
    await global.db?.write?.()
    return m.reply('🔗 تم تعميم حماية روابط المجموعات على كل المجموعات.')
  }
  if (/^(سبام|السبام|antispam)$/.test(setting) && (enabled || disabled)) {
    setGlobalGroupProtection(global.db, { antiSpam: enabled })
    await global.db?.write?.()
    return m.reply('🛡️ تم تعميم حماية السبام على كل المجموعات.')
  }
  if (/^(حد_السبام|حد|limit)$/.test(setting)) {
    const threshold = Number(parts[1])
    if (!Number.isInteger(threshold) || threshold < 5 || threshold > 20) return m.reply('حدد عدد الرسائل بين 5 و20 خلال نافذة قصيرة.')
    setGlobalGroupProtection(global.db, { antiSpamLimit: threshold, antiSpam: true })
    await global.db?.write?.()
    return m.reply(`تم تعميم حد السبام على ${threshold} رسائل في كل المجموعات، والحماية مفعلة.`)
  }

  const protection = getGlobalGroupProtection(global.db)
  return m.reply(`🛡️ *إعدادات حماية عامة لكل المجموعات*\n\n${usedPrefix}إعداد_الحماية روابط on/off\n${usedPrefix}إعداد_الحماية سبام on/off\n${usedPrefix}إعداد_الحماية حد_السبام 5-20\n\nالحالة: الروابط ${protection.antiLink ? 'مفعلة' : 'متوقفة'} | السبام ${protection.antiSpam ? 'مفعّل' : 'متوقف'} | الحد ${protection.antiSpamLimit}`)
}
handler.help = ['إعداد_الحماية روابط on/off', 'إعداد_الحماية سبام on/off', 'إعداد_الحماية حد_السبام <5-20>']
handler.tags = ['group']
handler.command = /^(إعداد_الحماية|اعداد_الحماية|حماية_المجموعة)$/i
handler.group = true
handler.admin = true
export default handler
