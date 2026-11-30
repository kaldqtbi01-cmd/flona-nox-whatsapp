import fetch from 'node-fetch'

const MAX_TEXT_LENGTH = 4000
const FISH_AUDIO_URL = 'https://api.fish.audio/v1/tts'

let handler = async (m, { conn, text }) => {
  const speechText = text?.trim()
  if (!speechText) {
    return m.reply('اكتب النص بعد الأمر، مثال: انطق مرحبًا كيف حالك؟ 🎙️')
  }

  if (speechText.length > MAX_TEXT_LENGTH) {
    return m.reply(`النص طويل جدًا. الحد الأقصى ${MAX_TEXT_LENGTH} حرف.`)
  }

  const apiKey = process.env.FISH_AUDIO_API_KEY?.trim()
  if (!apiKey) {
    return m.reply('خدمة Fish Audio غير مهيأة. أضف FISH_AUDIO_API_KEY إلى ملف .env ثم أعد تشغيل البوت.')
  }

  try {
    await conn.sendMessage(m.chat, { text: '🎧 جارٍ تحويل النص إلى صوت عبر Fish Audio...' }, { quoted: m })

    const payload = {
      text: speechText,
      format: 'mp3',
    }
    const referenceId = process.env.FISH_AUDIO_REFERENCE_ID?.trim()
    if (referenceId) payload.reference_id = referenceId

    const response = await fetch(FISH_AUDIO_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        model: process.env.FISH_AUDIO_MODEL?.trim() || 's2.1-pro-free',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(60_000),
    })

    if (!response.ok) {
      // Do not echo provider response bodies; they can contain sensitive diagnostics.
      throw new Error(`Fish Audio returned HTTP ${response.status}`)
    }

    const audio = Buffer.from(await response.arrayBuffer())
    if (!audio.length) throw new Error('Fish Audio returned an empty audio file')

    await conn.sendMessage(m.chat, {
      audio,
      mimetype: 'audio/mpeg',
      fileName: 'fish-audio.mp3',
      ptt: false,
    }, { quoted: m })
  } catch (error) {
    console.error('Fish Audio TTS failed:', error)
    await m.reply('❌ تعذّر تحويل النص إلى صوت. تحقق من مفتاح Fish Audio وإعداداته ثم حاول مرة أخرى.')
  }
}

handler.command = ['انطق', 'speak']
handler.help = ['انطق <النص>']
handler.tags = ['ai']

export default handler
