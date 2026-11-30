import { downloadYoutubeBySearch } from '../lib/youtube-search-download.js'

const VIDEO_HEIGHTS = new Set(['144', '360', '720'])

const handler = async (m, { conn, args = [] }) => {
  const parts = Array.isArray(args) ? args.map(value => String(value)) : []
  const first = String(parts[0] || '').toLowerCase()
  let audioOnly = false
  let maxHeight = 360
  let query

  if (first === 'mp3' || first === 'صوت') {
    audioOnly = true
    query = parts.slice(1).join(' ').trim()
  } else if (VIDEO_HEIGHTS.has(first)) {
    maxHeight = Number(first)
    query = parts.slice(1).join(' ').trim()
  } else if (/^\d{3,4}$/.test(first)) {
    return m.reply('❌ الجودة غير مدعومة. اختر 144 أو 360 أو 720 أو mp3.')
  } else {
    query = parts.join(' ').trim()
  }

  if (!query) {
    return m.reply('طريقة الاستخدام:\n.ytv-dl 360 <اسم الفيديو أو رابط YouTube>\n.ytv-dl 720 <اسم الفيديو أو رابط YouTube>\n.ytv-dl mp3 <اسم الأغنية أو رابط YouTube>')
  }

  let media
  try {
    await conn.sendMessage(m.chat, { react: { text: '⏳', key: m.key } }).catch(() => {})
    await m.reply(`⏳ جاري تجهيز ${audioOnly ? 'الصوت' : `الفيديو حتى ${maxHeight}p`}...`)
    media = await downloadYoutubeBySearch(query, { audioOnly, audioFormat: 'mp3', maxHeight })
    const safeTitle = media.title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').trim().slice(0, 100) || 'youtube-media'

    if (audioOnly) {
      await conn.sendMessage(m.chat, {
        audio: { url: media.filePath },
        mimetype: media.mimetype,
        fileName: `${safeTitle}.${media.extension}`,
        ptt: false,
        caption: `🎵 ${media.title}`,
      }, { quoted: m })
    } else {
      await conn.sendMessage(m.chat, {
        video: { url: media.filePath },
        mimetype: media.mimetype,
        fileName: `${safeTitle}.mp4`,
        caption: `🎬 ${media.title}\nالجودة: حتى ${maxHeight}p`,
      }, { quoted: m })
    }

    await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } }).catch(() => {})
  } catch (error) {
    console.error('[YouTube download]', error?.message || error)
    await conn.sendMessage(m.chat, { react: { text: '❌', key: m.key } }).catch(() => {})
    await m.reply(`❌ تعذر تنزيل ${audioOnly ? 'الصوت' : 'الفيديو'}.\n${String(error?.message || 'خطأ غير معروف').slice(0, 400)}`)
  } finally {
    if (media?.cleanup) await media.cleanup().catch(() => {})
  }
}

handler.help = ['ytv-dl 144|360|720 <اسم أو رابط>', 'ytv-dl mp3 <اسم أو رابط>']
handler.tags = ['downloader']
handler.command = /^ytv-dl$/i

export default handler
