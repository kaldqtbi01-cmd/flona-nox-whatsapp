import { randomBytes } from 'node:crypto'
import { SUPPORTED_VIDEO_HEIGHTS } from './youtube-search-download.js'

const MAX_IMAGES_PER_REQUEST = 2
const VIDEO_QUALITY_OPTIONS = Object.freeze([360, 480, 720]
  .filter(height => SUPPORTED_VIDEO_HEIGHTS.includes(height))
  .map(height => ({ height, label: `${height}p` })))
const PENDING_VIDEO_TTL_MS = 10 * 60 * 1000
const MAX_PENDING_VIDEO_REQUESTS = 200
const pendingVideoRequests = new Map()
const MEDIA_PATTERN = /(?:^|[\s،:])((?:صورة|صوره|صور|الفيديو|فيديو|المقطع(?:\s+فيديو)?|مقطع(?:\s+فيديو)?|الكليب|كليب|الأغنية|الاغنية|أغنية|اغنية|أغنيه|اغنيه|الأغاني|الاغاني|أغاني|اغاني|نشيد))(?=$|[\s،:؛.!؟])/u
const REQUEST_PATTERN = /(ارسل|أرسل|ارسلي|أرسلي|ترسل|ترسلي|هاتلي|هات\s+لي|هات|هاتي|جيبلي|جيبيلي|جيب\s+لي|جيبي\s+لي|جيب|جيبي|تجيب|تجيبي|أعطني|اعطني|اعطيني|عطني|تعطيني|وريني|أبغى|ابغى|بغى|أبي|ابي|أريد|اريد|أشتي|اشتي|بدي|بدّي|أطلب|اطلب|اطلبي|ابعت|أبعت|ودي|نفسي|نزّل|نزل|نزلي|حمّل|حمل|حملي|شغّل|شغل|شغلي|اسمعني|اسمع|سمعني|دوري|دور|ابحثي|ابحث|اعرضي|اعرض)/u
const ARABIC_DIGITS = Object.freeze({ '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9' })

function westernDigits(value) {
  return String(value).replace(/[٠-٩]/g, digit => ARABIC_DIGITS[digit])
}

function cleanQuery(value) {
  return String(value || '')
    .replace(/^[\s،,:：؛.!؟?\-]+/u, '')
    .replace(/^(?:(?:من\s+)?(?:pinterest|بنترست|بينترست)|لي|لنا|من فضلك|لو سمحت|عن|حول|من)\s+/iu, '')
    .replace(/\s+(?:عشان كذا|عشان|علشان|بسبب|لأن|لان|كي|لكي)\s+[\s\S]*$/u, '')
    .replace(/\s+(?:من\s+)?(?:pinterest|بنترست|بينترست)$/iu, '')
    .replace(/\s+/gu, ' ')
    .trim()
}

export function parseLukaMediaRequest(text) {
  const value = String(text || '').replace(/@[\d]+/g, ' ').trim()
  if (!value || !REQUEST_PATTERN.test(value)) return null
  const mediaMatch = MEDIA_PATTERN.exec(value)
  if (!mediaMatch) return null

  const word = mediaMatch[1]
  const normalizedWord = word.replace(/^ال/u, '')
  const kind = /^(?:صورة|صوره|صور)$/u.test(normalizedWord)
    ? 'image'
    : /^(?:فيديو|مقطع|كليب)/u.test(normalizedWord)
      ? 'video'
      : 'song'
  const rawQuery = value.slice(mediaMatch.index + mediaMatch[0].length)
  const query = cleanQuery(rawQuery)
  const countMatch = kind === 'image' ? value.match(/([0-9٠-٩]{1,2})\s*(?:صور|صورة|صوره)/u) : null
  const requestedCount = countMatch ? Number(westernDigits(countMatch[1])) : MAX_IMAGES_PER_REQUEST

  return {
    kind,
    query,
    count: kind === 'image' ? Math.max(1, Math.min(MAX_IMAGES_PER_REQUEST, requestedCount || MAX_IMAGES_PER_REQUEST)) : 1,
  }
}

function assertPinterestImageUrl(value) {
  let url
  try { url = new URL(value) } catch { throw new Error('رابط صورة Pinterest غير صالح.') }
  const host = url.hostname.toLowerCase()
  if (url.protocol !== 'https:' || !(host === 'pinimg.com' || host.endsWith('.pinimg.com'))) {
    throw new Error('تجاهلت نتيجة صورة ليست مستضافة على Pinterest.')
  }
  return url.toString()
}

async function buildVideoQualityMessage({ m, conn, query, buttons }) {
  const { generateWAMessageFromContent, proto } = await import('@whiskeysockets/baileys')
  return generateWAMessageFromContent(m.chat, {
    viewOnceMessage: {
      message: {
        messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
        interactiveMessage: proto.Message.InteractiveMessage.fromObject({
          body: proto.Message.InteractiveMessage.Body.fromObject({
            text: `🎬 طلب الفيديو: «${query}»\n\nاختاري دقة الفيديو من القائمة. سيبدأ التنزيل بعد اختيارك.`,
          }),
          footer: proto.Message.InteractiveMessage.Footer.fromObject({
            text: 'FLONA — اختيار جودة الفيديو',
          }),
          nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.fromObject({
            buttons,
            messageParamsJson: '',
          }),
        }),
      },
    },
  }, { userJid: conn.user?.jid || conn.user?.id, quoted: m })
}

async function sendVideoQualityMenu({ request, m, conn, qualityMenuBuilder }) {
  const now = Date.now()
  for (const [token, pending] of pendingVideoRequests) {
    if (pending.expiresAt <= now) pendingVideoRequests.delete(token)
  }
  while (pendingVideoRequests.size >= MAX_PENDING_VIDEO_REQUESTS) {
    pendingVideoRequests.delete(pendingVideoRequests.keys().next().value)
  }

  const token = randomBytes(8).toString('hex')
  pendingVideoRequests.set(token, {
    chat: m.chat,
    sender: m.sender,
    query: request.query,
    expiresAt: now + PENDING_VIDEO_TTL_MS,
  })

  const buttons = VIDEO_QUALITY_OPTIONS.map(({ height, label }) => ({
    name: 'quick_reply',
    buttonParamsJson: JSON.stringify({
      display_text: `🎬 ${label}`,
      id: `luka_video_quality:${token}:${height}`,
    }),
  }))
  const query = request.query.replace(/[\r\n]+/g, ' ').slice(0, 180)
  const builder = qualityMenuBuilder || buildVideoQualityMessage
  const message = await builder({ m, conn, query, buttons })

  try {
    await conn.relayMessage(m.chat, message.message, { messageId: message.key.id })
  } catch (error) {
    pendingVideoRequests.delete(token)
    throw error
  }
}

export async function handleLukaVideoQualitySelection({ text, m, conn, youtubeDownload }) {
  const match = String(text || '').match(/^luka_video_quality:([a-f0-9]{16}):(360|480|720)$/i)
  if (!match) return false

  const [, token, rawHeight] = match
  const pending = pendingVideoRequests.get(token)
  if (!pending || pending.expiresAt <= Date.now()) {
    pendingVideoRequests.delete(token)
    await conn.sendMessage(m.chat, { text: 'انتهت صلاحية اختيار الجودة؛ أرسلي طلب الفيديو مرة أخرى.' }, { quoted: m })
    return true
  }
  if (pending.chat !== m.chat || pending.sender !== m.sender) {
    await conn.sendMessage(m.chat, { text: 'هذه الخيارات مخصصة للشخص الذي طلب الفيديو.' }, { quoted: m })
    return true
  }

  pendingVideoRequests.delete(token)
  const height = Number(rawHeight)
  const query = pending.query
  let media
  try {
    await conn.sendMessage(m.chat, { text: `⏳ جاري تنزيل «${query}» بدقة ${height}p...` }, { quoted: m })
    media = await youtubeDownload(query, { audioOnly: false, maxHeight: height })
    const title = String(media.title || query).replace(/[\\/:*?"<>|\r\n]+/g, ' ').trim().slice(0, 100) || 'flona-video'
    await conn.sendMessage(m.chat, {
      video: { url: media.filePath },
      mimetype: media.mimetype || 'video/mp4',
      fileName: `${title}.mp4`,
      caption: `🎬 ${title}\n📺 الجودة: ${height}p`,
    }, { quoted: m })
  } catch (error) {
    const detail = String(error?.message || 'خطأ غير معروف').slice(0, 300)
    await conn.sendMessage(m.chat, { text: `❌ تعذّر تنزيل الفيديو بدقة ${height}p.\n${detail}` }, { quoted: m }).catch(() => {})
  } finally {
    try { await media?.cleanup?.() } catch {}
  }
  return true
}

export async function sendLukaMediaRequest({ request, m, conn, pinterestSearch, youtubeDownload, qualityMenuBuilder }) {
  if (!request?.query) {
    const prompt = request?.kind === 'image'
      ? 'ما موضوع الصور التي تريدها؟ مثال: «لوكا أرسلي 3 صور قطط».'
      : request?.kind === 'video'
        ? 'ما اسم الفيديو الذي تريده؟ مثال: «لوكا أرسلي فيديو عن صنعاء».'
        : 'ما اسم الأغنية أو الفنان؟ مثال: «لوكا أرسلي أغنية لفيروز».'
    await conn.sendMessage(m.chat, { text: prompt }, { quoted: m })
    return
  }

  if (request.kind === 'image') {
    await conn.sendMessage(m.chat, { text: `📌 أبحث في Pinterest عن «${request.query}» وأرسل حتى ${request.count} صور.` }, { quoted: m })
    // Keep Luka's natural-language image requests aligned with the .صور command.
    const results = await pinterestSearch(`${request.query} hd`, request.count)
    const valid = (Array.isArray(results) ? results : []).slice(0, request.count)
    if (!valid.length) throw new Error('لم أجد صورًا مناسبة على Pinterest؛ جرّب وصفًا آخر.')
    for (const [index, item] of valid.entries()) {
      const imageUrl = assertPinterestImageUrl(item?.image_large_url)
      const title = String(item?.title || request.query).replace(/[\r\n]+/g, ' ').slice(0, 180)
      await conn.sendMessage(m.chat, {
        image: { url: imageUrl },
        caption: `📌 Pinterest — ${index + 1}/${valid.length}\n${title}`,
      }, { quoted: m })
    }
    return
  }

  if (request.kind === 'video') {
    await sendVideoQualityMenu({ request, m, conn, qualityMenuBuilder })
    return
  }

  await conn.sendMessage(m.chat, { text: `⏳ أبحث عن الأغنية «${request.query}» وأجهزها للإرسال...` }, { quoted: m })
  const media = await youtubeDownload(request.query, { audioOnly: true })
  try {
    const title = String(media.title || request.query).replace(/[\\/:*?"<>|\r\n]+/g, ' ').trim().slice(0, 100) || 'flona-media'
    await conn.sendMessage(m.chat, {
      audio: { url: media.filePath },
      mimetype: media.mimetype || 'audio/mp4',
      fileName: `${title}.m4a`,
      ptt: false,
    }, { quoted: m })
  } finally {
    await media.cleanup?.()
  }
}
