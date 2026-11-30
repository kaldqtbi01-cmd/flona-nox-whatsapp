import { downloadYoutubeBySearch } from '../lib/youtube-search-download.js'

const AUDIO_COMMANDS = new Set(['اغنية', 'أغنية', 'يوتيوب', 'yt', 'youtube'])

const handler = async (m, { conn, text = '', command = '' }) => {
  const query = String(text || m.quoted?.text || m.quoted?.body || '').trim()
  const audioOnly = AUDIO_COMMANDS.has(String(command).toLowerCase())
  const kind = audioOnly ? 'الأغنية' : 'الفيديو'
  if (!query) {
    return m.reply(`اكتب اسم ${kind} أو رابط YouTube بعد الأمر.\nمثال: .${command || (audioOnly ? 'يوتيوب' : 'فيديو')} Fairuz`)
  }

  let media
  try {
    await m.reply(`⏳ أبحث عن ${kind} وأجهزه للإرسال...`)
    media = await downloadYoutubeBySearch(query, { audioOnly, audioFormat: 'mp3', maxHeight: 240 })
    const safeTitle = media.title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').trim().slice(0, 100) || 'youtube-media'
    const payload = audioOnly
      ? { audio: { url: media.filePath }, mimetype: media.mimetype, fileName: `${safeTitle}.${media.extension}`, ptt: false }
      : { video: { url: media.filePath }, mimetype: media.mimetype, caption: `🎬 ${media.title}` }
    await conn.sendMessage(m.chat, payload, { quoted: m })
    return 1
  } catch (error) {
    const reason = String(error?.message || 'تعذر البحث والتنزيل من YouTube.').slice(0, 500)
    await m.reply(`❌ تعذر إرسال ${kind} من YouTube.\n${reason}`)
    return 0
  } finally {
    if (media?.cleanup) await media.cleanup().catch(() => {})
  }
}

handler.help = [
  'فيديو <اسم أو رابط YouTube>',
  'اغنية <اسم أو رابط YouTube>',
  'يوتيوب <اسم أو رابط YouTube> للصوت',
]
handler.tags = ['download']
handler.command = /^(فيديو|فيد|ytvideo|تنزيل_فيديو|ytmp4|اغنية|أغنية|يوتيوب|yt|youtube)$/i

export default handler
