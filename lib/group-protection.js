const DEFAULTS = Object.freeze({ antiLink: true, antiSpam: false, antiSpamLimit: 8, spamWindowMs: 5000, spamStrikes: 3 })

export function getGroupProtection(chat = {}) {
  const protection = {
    antiLink: typeof chat.antiLink === 'boolean' ? chat.antiLink : typeof chat.antilink === 'boolean' ? chat.antilink : DEFAULTS.antiLink,
    antiSpam: typeof chat.antiSpam === 'boolean' ? chat.antiSpam : typeof chat.antispam === 'boolean' ? chat.antispam : DEFAULTS.antiSpam,
    antiSpamLimit: Number(chat.antiSpamLimit) || DEFAULTS.antiSpamLimit,
    spamWindowMs: DEFAULTS.spamWindowMs,
    spamStrikes: DEFAULTS.spamStrikes,
  }
  protection.antiSpamLimit = Math.max(5, Math.min(20, protection.antiSpamLimit))
  chat.antiLink = protection.antiLink
  chat.antilink = protection.antiLink
  chat.antiSpam = protection.antiSpam
  chat.antispam = protection.antiSpam
  chat.antiSpamLimit = protection.antiSpamLimit
  return protection
}

export function setGroupProtection(chat = {}, changes = {}) {
  const protection = getGroupProtection(chat)
  Object.assign(protection, changes)
  protection.antiSpamLimit = Math.max(5, Math.min(20, Number(protection.antiSpamLimit) || DEFAULTS.antiSpamLimit))
  chat.antiLink = protection.antiLink
  chat.antilink = protection.antiLink
  chat.antiSpam = protection.antiSpam
  chat.antispam = protection.antiSpam
  chat.antiSpamLimit = protection.antiSpamLimit
  return protection
}
