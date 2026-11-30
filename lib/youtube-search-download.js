import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { tmpdir } from 'node:os'

const MAX_FILE_BYTES = 60 * 1024 * 1024
const MAX_DURATION_SECONDS = 15 * 60
const PROCESS_TIMEOUT_MS = 120_000
const MAX_SEARCH_RESULTS = 5
export const SUPPORTED_VIDEO_HEIGHTS = Object.freeze([144, 240, 360, 480, 720])
const ALLOWED_VIDEO_HEIGHTS = new Set(SUPPORTED_VIDEO_HEIGHTS)

function videoFormat(maxHeight) {
  return `bestvideo[height<=${maxHeight}][vcodec^=avc1][ext=mp4]+bestaudio[acodec^=mp4a][ext=m4a]/best[height<=${maxHeight}][vcodec^=avc1][acodec^=mp4a][ext=mp4]`
}

async function getFfmpegLocation() {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH
  try {
    const ffmpegModule = await import('ffmpeg-static')
    const location = ffmpegModule.default || ffmpegModule
    return typeof location === 'string' && existsSync(location) ? location : null
  } catch {
    return null
  }
}

function run(binary, args, { timeoutMs = PROCESS_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let stdout = ''
    let stderr = ''
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      child.kill('SIGKILL')
      reject(new Error('انتهت مهلة الاتصال بـYouTube. جرّب مرة أخرى لاحقًا.'))
    }, timeoutMs)

    const append = (current, chunk) => (current + chunk.toString()).slice(-16_000)
    child.stdout.on('data', chunk => { stdout = append(stdout, chunk) })
    child.stderr.on('data', chunk => { stderr = append(stderr, chunk) })
    child.once('error', error => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(new Error(`تعذر تشغيل yt-dlp: ${error.message}`))
    })
    child.once('close', code => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (code === 0) resolve({ stdout: stdout.trim(), stderr: stderr.trim() })
      else reject(new Error(stderr.trim().slice(-1000) || `yt-dlp انتهى برمز ${code}`))
    })
  })
}

function validateYoutubeUrl(raw) {
  let parsed
  try { parsed = new URL(raw) } catch { throw new Error('لم أجد نتيجة YouTube صالحة لهذا البحث.') }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
  if (!['youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'].includes(host)) {
    throw new Error('نتيجة البحث ليست رابط YouTube صالحًا.')
  }
  return parsed.toString()
}

function pickEntry(entry) {
  const id = String(entry?.id || '').trim()
  const rawUrl = String(entry?.webpage_url || entry?.original_url || entry?.url || '').trim()
  let videoUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : ''
  if (!videoUrl) {
    const videoId = /^[\w-]{11}$/.test(id) ? id : (/^[\w-]{11}$/.test(rawUrl) ? rawUrl : '')
    if (videoId) videoUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`
  }
  if (!videoUrl) throw new Error('لم أجد رابط فيديو صالحًا في نتيجة البحث.')
  videoUrl = validateYoutubeUrl(videoUrl)
  const duration = Number(entry?.duration)
  if (Number.isFinite(duration) && duration > MAX_DURATION_SECONDS) {
    throw new Error('مدة النتيجة تتجاوز 15 دقيقة؛ جرّب أغنية أو مقطعًا أقصر.')
  }
  return { url: videoUrl, title: String(entry?.title || 'نتيجة YouTube').slice(0, 160), duration }
}

function youtubeUrlOrSearch(term) {
  if (!/^https?:\/\//i.test(term)) return `ytsearch${MAX_SEARCH_RESULTS}:${term}`
  let parsed
  try { parsed = new URL(term) } catch { throw new Error('رابط YouTube غير صالح.') }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
  if (!['youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'].includes(host)) {
    throw new Error('أرسل رابطًا من YouTube أو اكتب اسم المقطع للبحث.')
  }
  return parsed.toString()
}

function parseSearchResults(stdout) {
  let parsed
  try {
    parsed = JSON.parse(stdout)
  } catch {
    throw new Error('لم أتمكن من قراءة نتائج البحث من YouTube؛ جرّب اسمًا آخر أو أرسل رابطًا مباشرًا.')
  }
  const entries = Array.isArray(parsed?.entries) ? parsed.entries.filter(Boolean) : [parsed]
  const candidates = []
  let lastError = null
  for (const entry of entries) {
    try { candidates.push(pickEntry(entry)) } catch (error) { lastError = error }
  }
  if (candidates.length) return candidates.slice(0, MAX_SEARCH_RESULTS)
  throw lastError || new Error('لم يتم العثور على نتائج مناسبة في YouTube.')
}

export async function downloadYoutubeBySearch(query, {
  audioOnly = false,
  audioFormat = 'm4a',
  maxHeight = 240,
  ensureBinary = async () => {
    const { ensureYtDlp } = await import('./yt-dlp.js')
    return ensureYtDlp({ allowDownload: true })
  },
  runCommand = run,
  tempDirectory = tmpdir(),
} = {}) {
  const term = String(query || '').trim()
  if (!term) throw new Error('اكتب اسم الفيديو أو الأغنية بعد الأمر.')
  if (term.length > 200) throw new Error('عبارة البحث طويلة جدًا؛ اختصرها إلى 200 حرف أو أقل.')
  const requestedHeight = Number(maxHeight)
  if (!audioOnly && !ALLOWED_VIDEO_HEIGHTS.has(requestedHeight)) {
    throw new Error('الجودة غير مدعومة. اختر 144 أو 240 أو 360 أو 480 أو 720.')
  }

  const binary = await ensureBinary()
  const ffmpegLocation = await getFfmpegLocation()
  const source = youtubeUrlOrSearch(term)
  let candidates
  if (source.startsWith('ytsearch')) {
    const search = await runCommand(binary, [
      '--dump-single-json', '--skip-download', '--flat-playlist', '--playlist-end', String(MAX_SEARCH_RESULTS),
      '--no-warnings', '--no-progress', '--default-search', `ytsearch${MAX_SEARCH_RESULTS}`, source,
    ])
    candidates = parseSearchResults(search.stdout)
  } else {
    candidates = [{ url: validateYoutubeUrl(source), title: 'YouTube', duration: 0 }]
  }

  const dir = await mkdtemp(join(tempDirectory, 'flona-youtube-'))
  let lastError = null
  try {
    for (const [index, selected] of candidates.entries()) {
      const outputTemplate = join(dir, `media-${index}.%(ext)s`)
      const args = [
        '--no-warnings', '--no-playlist', '--js-runtimes', 'node', '--socket-timeout', '30', '--retries', '1',
        '--match-filter', `duration <= ${MAX_DURATION_SECONDS}`,
        '--max-filesize', `${MAX_FILE_BYTES}`,
        '-o', outputTemplate,
      ]
      if (ffmpegLocation) args.push('--ffmpeg-location', ffmpegLocation)
      if (audioOnly && audioFormat === 'mp3' && ffmpegLocation) {
        args.push('-x', '--audio-format', 'mp3', '--audio-quality', '0')
      } else if (audioOnly) args.push('-f', 'bestaudio[ext=m4a]/bestaudio')
      else args.push(
        '-f',
        videoFormat(requestedHeight),
        '--merge-output-format', 'mp4',
      )
      if (!audioOnly && ffmpegLocation) {
        args.push('--postprocessor-args', 'Merger+ffmpeg_o:-movflags +faststart')
      }
      args.push(selected.url)

      try {
        try {
          await runCommand(binary, args)
        } catch (conversionError) {
          if (!audioOnly || audioFormat !== 'mp3' || !ffmpegLocation) throw conversionError
          const leftovers = await readdir(dir).catch(() => [])
          await Promise.all(leftovers.map(name => rm(join(dir, name), { recursive: true, force: true }).catch(() => {})))
          const formatIndex = args.indexOf('-x')
          const fallbackArgs = args.slice(0, formatIndex)
          fallbackArgs.push('-f', 'bestaudio[ext=m4a]/bestaudio', selected.url)
          await runCommand(binary, fallbackArgs)
        }
        const fileName = (await readdir(dir)).find(name => name.startsWith(`media-${index}.`))
        if (!fileName) throw new Error('انتهى التنزيل دون إنشاء ملف وسائط.')
        const filePath = join(dir, fileName)
        const fileInfo = await stat(filePath)
        if (!fileInfo.isFile() || fileInfo.size <= 0 || fileInfo.size > MAX_FILE_BYTES) {
          throw new Error('حجم الملف غير مناسب للإرسال (الحد الأقصى 60 ميغابايت).')
        }
        const extension = extname(fileName).slice(1).toLowerCase() || (audioOnly ? 'm4a' : 'mp4')
        if (!audioOnly && extension !== 'mp4') {
          throw new Error('لم ينتج التنزيل ملف MP4 متوافقًا للتشغيل على واتساب؛ جرّب جودة أقل.')
        }
        return {
          filePath,
          title: selected.title,
          size: fileInfo.size,
          audioOnly,
          mimetype: audioOnly ? (extension === 'mp3' ? 'audio/mpeg' : 'audio/mp4') : 'video/mp4',
          extension,
          cleanup: () => rm(dir, { recursive: true, force: true }),
        }
      } catch (error) {
        lastError = error
        const leftovers = await readdir(dir).catch(() => [])
        await Promise.all(leftovers.map(name => rm(join(dir, name), { recursive: true, force: true }).catch(() => {})))
      }
    }
    throw lastError || new Error('لم أتمكن من تنزيل أي نتيجة من YouTube.')
  } catch (error) {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
    throw error
  }
}
