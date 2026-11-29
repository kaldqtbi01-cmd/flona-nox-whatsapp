const MAX_REPEAT = 500
const MAX_TEXT_LENGTH = 2000
const DEFAULT_DELAY_MS = 2000
const RATE_LIMIT_BACKOFF_MS = [5000, 10000, 20000]

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function getErrorText(error) {
  return [
    error?.message,
    error?.code,
    error?.data?.message,
    error?.output?.payload?.message,
  ].filter(Boolean).join(' ').toLowerCase()
}

function isRateLimited(error) {
  return getErrorText(error).includes('rate-overlimit')
}

async function sendWithRateLimitRetry(conn, chat, body, wait) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await conn.sendMessage(chat, { text: body })
      return
    } catch (error) {
      if (!isRateLimited(error) || attempt >= RATE_LIMIT_BACKOFF_MS.length) throw error
      const backoffMs = RATE_LIMIT_BACKOFF_MS[attempt]
      console.warn(`[REPEAT MESSAGE RATE LIMIT] waiting ${backoffMs}ms before retry ${attempt + 1}/${RATE_LIMIT_BACKOFF_MS.length}`)
      await wait(backoffMs)
    }
  }
}

export function createRepeatMessageHandler({ delayMs = DEFAULT_DELAY_MS, wait = sleep } = {}) {
  let active = false

  return async (m, { conn, text = '', isROwner = false, command = '' }) => {
    if (!isROwner) return m.reply('❌ هذا الأمر خاص بالمالك والمطورين فقط.')

    const match = String(command).match(/^تكرار_(\d{1,3})$/i)
    const count = Number(match?.[1])
    if (!Number.isInteger(count) || count < 1) {
      return m.reply('❌ اكتب العدد داخل الأمر من 1 إلى 500. مثال: .تكرار_5 صباح الخير')
    }
    if (count > MAX_REPEAT) {
      return m.reply('❌ الحد الأقصى للتكرار هو 500 رسالة.')
    }

    const body = String(text || m.quoted?.text || m.quoted?.body || '').trim()
    if (!body) return m.reply(`اكتب النص بعد الأمر. مثال: .تكرار_${count} صباح الخير`)
    if (body.length > MAX_TEXT_LENGTH) return m.reply(`❌ النص طويل جدًا؛ الحد الأقصى ${MAX_TEXT_LENGTH} حرف.`)
    if (active) return m.reply('⏳ يوجد إرسال تكرار جارٍ بالفعل؛ انتظر حتى ينتهي.')

    active = true
    let sent = 0
    try {
      await m.reply(`⏳ بدأ إرسال الرسالة ${count} مرة، بفاصل ثانيتين، مع إعادة محاولة تلقائية عند ضغط واتساب.`)
      for (let i = 0; i < count; i += 1) {
        await sendWithRateLimitRetry(conn, m.chat, body, wait)
        sent += 1
        if (i + 1 < count && delayMs > 0) await wait(delayMs)
      }
      await m.reply(`✅ اكتمل الإرسال: ${sent} من ${count} رسالة.`)
    } catch (error) {
      const rateLimited = isRateLimited(error)
      console.error('[REPEAT MESSAGE ERROR]', String(error?.message || error).slice(0, 240))
      const reason = rateLimited ? 'بسبب حد الإرسال من واتساب' : 'بسبب تعذر الإرسال'
      try { await m.reply(`⚠️ توقف الإرسال بعد ${sent} من ${count} رسالة ${reason}. انتظر قليلًا قبل المحاولة مجددًا.`) } catch {}
    } finally {
      active = false
    }
  }
}

const handler = createRepeatMessageHandler()
handler.help = ['تكرار_<عدد 1-500> <النص>']
handler.tags = ['owner']
handler.command = /^تكرار_\d{1,3}$/i

export default handler
