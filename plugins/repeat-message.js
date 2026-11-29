const MAX_REPEAT = 500
const MAX_TEXT_LENGTH = 2000
const DEFAULT_DELAY_MS = 500

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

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
      await m.reply(`⏳ بدأ إرسال الرسالة ${count} مرة، بفاصل 0.5 ثانية بين الرسائل.`)
      for (let i = 0; i < count; i += 1) {
        await conn.sendMessage(m.chat, { text: body })
        sent += 1
        if (i + 1 < count && delayMs > 0) await wait(delayMs)
      }
      await m.reply(`✅ اكتمل الإرسال: ${sent} من ${count} رسالة.`)
    } catch (error) {
      console.error('[REPEAT MESSAGE ERROR]', String(error?.message || error).slice(0, 240))
      try { await m.reply(`⚠️ توقف الإرسال بعد ${sent} من ${count} رسالة بسبب تعذر الإرسال.`) } catch {}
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
