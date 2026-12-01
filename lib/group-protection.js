const DEFAULTS = Object.freeze({
  antiLink: true,
  antiSpam: true,
  antiSpamLimit: 8,
  spamWindowMs: 5000,
  spamStrikes: 3,
})

export function getGlobalGroupProtection(db) {
  db ||= {}
  db.data ||= {}
  db.data.groupProtection ||= {}
  db.data.groupProtection = { ...DEFAULTS, ...db.data.groupProtection }
  db.data.groupProtection.antiSpamLimit = Math.max(5, Math.min(20, Number(db.data.groupProtection.antiSpamLimit) || 8))
  return db.data.groupProtection
}

export function setGlobalGroupProtection(db, changes) {
  const protection = getGlobalGroupProtection(db)
  Object.assign(protection, changes)
  protection.antiSpamLimit = Math.max(5, Math.min(20, Number(protection.antiSpamLimit) || 8))

  for (const [chatId, group] of Object.entries(db.data.chats || {})) {
    if (!chatId.endsWith('@g.us') || !group || typeof group !== 'object') continue
    group.antiLink = protection.antiLink
    group.antilink = protection.antiLink
    group.antiSpam = protection.antiSpam
    group.antispam = protection.antiSpam
    group.antiSpamLimit = protection.antiSpamLimit
  }

  return protection
}
