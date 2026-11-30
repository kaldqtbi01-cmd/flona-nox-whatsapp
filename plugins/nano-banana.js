import aiProviders from '../lib/ai-providers.js'

const MAX_PROMPT_LENGTH = 1_500

const handler = async (m, { conn, text = '', usedPrefix = '.', command = 'نانو', nanoBananaGenerateImage } = {}) => {
  const prompt = String(text || '').trim()
  if (!prompt) {
    return conn.sendMessage(m.chat, {
      text: [
        'توليد الصور بالذكاء الاصطناعي',
        '',
        `اكتب وصف الصورة بعد الأمر: ${usedPrefix}${command} <وصف الصورة>`,
        '',
        `مثال: ${usedPrefix}نانو قطة بيضاء تقرأ كتابًا قرب نافذة في يوم ممطر`,
      ].join('\n'),
    }, { quoted: m })
  }

  if (prompt.length > MAX_PROMPT_LENGTH) {
    return conn.sendMessage(m.chat, {
      text: `وصف الصورة طويل؛ اختصره إلى ${MAX_PROMPT_LENGTH} حرف أو أقل.`,
    }, { quoted: m })
  }

  await conn.sendMessage(m.chat, { text: 'جاري إنشاء الصورة بالذكاء الاصطناعي...' }, { quoted: m })
  try {
    const generateImage = nanoBananaGenerateImage || aiProviders.generateImage
    const result = await generateImage({ prompt, aspectRatio: '1:1', imageSize: '1K' })
    if (!Buffer.isBuffer(result?.buffer) || !result.buffer.length) {
      throw new Error('لم تصل صورة صالحة من Nano Banana.')
    }

    const modelLabel = result.provider === 'cloudflare' ? 'Cloudflare FLUX.1 Schnell' : 'Nano Banana'
    await conn.sendMessage(m.chat, {
      image: result.buffer,
      mimetype: result.mimeType || 'image/jpeg',
      caption: `تم إنشاء الصورة باستخدام ${modelLabel}\nالوصف: ${prompt.slice(0, 900)}`,
    }, { quoted: m })
  } catch (error) {
    const detail = String(error?.message || 'خطأ غير معروف').replace(/[\r\n]+/g, ' ').slice(0, 180)
    const isCloudflare = /Cloudflare|CLOUDFLARE|Workers AI/i.test(detail)
    const advice = /HTTP 429/.test(detail)
      ? isCloudflare
        ? 'راجع استهلاك Workers AI اليومي في لوحة Cloudflare، ثم أعد المحاولة بعد تجدد الحد.'
        : 'راجع حدود الاستخدام والحصة لمشروع Gemini في Google AI Studio، ثم أعد المحاولة بعد دقيقة.'
      : isCloudflare
        ? 'تحقق من CLOUDFLARE_ACCOUNT_ID وCLOUDFLARE_API_TOKEN في .env، ومن صلاحيات Workers AI.'
        : 'تأكّد من إعداد GEMINI_API_KEY وتوفّر الحصة لدى Google AI Studio.'
    console.error('[Nano Banana]', detail)
    await conn.sendMessage(m.chat, {
      text: `تعذّر إنشاء الصورة. ${detail}\n${advice}`,
    }, { quoted: m })
  }
}

handler.help = ['نانو <وصف الصورة>', 'نانو_بنانا <وصف الصورة>']
handler.tags = ['ai']
handler.command = /^(نانو|نانو_بنانا|نانوبنانا|nano|nanobanana)$/i

export default handler
