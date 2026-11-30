import assert from 'node:assert/strict'
import test from 'node:test'
import { access, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { downloadYoutubeBySearch } from '../lib/youtube-search-download.js'
import { extractYoutubeVideoId } from '../lib/youtube-url.js'

const mediaPluginPath = new URL('../plugins/youtube-media-search.js', import.meta.url)
const videoPluginPath = new URL('../plugins/ytv.js', import.meta.url)
const cnvPluginPath = new URL('../plugins/cnv.js', import.meta.url)

async function writeMockMedia(args, extension = 'mp4') {
  const template = args[args.indexOf('-o') + 1]
  await mkdir(dirname(template), { recursive: true })
  await writeFile(template.replace('%(ext)s', extension), Buffer.from('mock media'))
}

test('yt-dlp search downloads a YouTube video locally and cleans up', async () => {
  const calls = []
  const result = await downloadYoutubeBySearch('Fairuz', {
    ensureBinary: async () => '/verified/yt-dlp',
    runCommand: async (binary, args) => {
      calls.push({ binary, args })
      if (calls.length === 1) {
        return { stdout: JSON.stringify({ title: 'Fairuz song', id: 'abcdefghijk', webpage_url: 'https://www.youtube.com/watch?v=abcdefghijk', duration: 120 }) }
      }
      await writeMockMedia(args)
      return { stdout: '' }
    },
  })
  assert.equal(result.title, 'Fairuz song')
  assert.equal(result.mimetype, 'video/mp4')
  assert.equal(result.extension, 'mp4')
  assert.equal(calls[0].args.at(-1), 'ytsearch5:Fairuz')
  assert.ok(calls[0].args.includes('--flat-playlist'))
  assert.ok(calls[1].args.includes('https://www.youtube.com/watch?v=abcdefghijk'))
  assert.ok(calls[1].args.includes('bestvideo[height<=240][vcodec^=avc1][ext=mp4]+bestaudio[acodec^=mp4a][ext=m4a]/best[height<=240][vcodec^=avc1][acodec^=mp4a][ext=mp4]'))
  assert.ok(calls[1].args.includes('--merge-output-format'))
  await access(result.filePath)
  await result.cleanup()
  await assert.rejects(access(result.filePath))
})

test('audio mode selects M4A when ffmpeg is unavailable', async () => {
  const previousFfmpeg = process.env.FFMPEG_PATH
  delete process.env.FFMPEG_PATH
  try {
    let callCount = 0
    const result = await downloadYoutubeBySearch('https://youtu.be/abcdefghijk', {
      audioOnly: true,
      ensureBinary: async () => '/verified/yt-dlp',
      runCommand: async (_binary, args) => {
        callCount += 1
        assert.ok(args.includes('bestaudio[ext=m4a]/bestaudio'))
        await writeMockMedia(args, 'm4a')
        return { stdout: '' }
      },
    })
    assert.equal(callCount, 1)
    assert.equal(result.audioOnly, true)
    assert.equal(result.extension, 'm4a')
    assert.equal(result.mimetype, 'audio/mp4')
    await result.cleanup()
  } finally {
    if (previousFfmpeg === undefined) delete process.env.FFMPEG_PATH
    else process.env.FFMPEG_PATH = previousFfmpeg
  }
})

test('MP3 audio is produced when ffmpeg is configured', async () => {
  const previousFfmpeg = process.env.FFMPEG_PATH
  process.env.FFMPEG_PATH = '/verified/ffmpeg'
  try {
    const calls = []
    const result = await downloadYoutubeBySearch('https://youtu.be/abcdefghijk', {
      audioOnly: true,
      audioFormat: 'mp3',
      ensureBinary: async () => '/verified/yt-dlp',
      runCommand: async (_binary, args) => {
        calls.push(args)
        assert.ok(args.includes('--audio-format'))
        assert.ok(args.includes('mp3'))
        assert.ok(args.includes('--ffmpeg-location'))
        await writeMockMedia(args, 'mp3')
        return { stdout: '' }
      },
    })
    assert.equal(result.extension, 'mp3')
    assert.equal(result.mimetype, 'audio/mpeg')
    await result.cleanup()
  } finally {
    if (previousFfmpeg === undefined) delete process.env.FFMPEG_PATH
    else process.env.FFMPEG_PATH = previousFfmpeg
  }
})

test('audio falls back to M4A if ffmpeg cannot convert to MP3', async () => {
  const previousFfmpeg = process.env.FFMPEG_PATH
  process.env.FFMPEG_PATH = '/verified/ffmpeg'
  try {
    const calls = []
    const result = await downloadYoutubeBySearch('https://youtu.be/abcdefghijk', {
      audioOnly: true,
      audioFormat: 'mp3',
      ensureBinary: async () => '/verified/yt-dlp',
      runCommand: async (_binary, args) => {
        calls.push(args)
        if (args.includes('--audio-format')) throw new Error('mock ffmpeg conversion failed')
        assert.ok(args.includes('bestaudio[ext=m4a]/bestaudio'))
        await writeMockMedia(args, 'm4a')
        return { stdout: '' }
      },
    })
    assert.equal(calls.length, 2)
    assert.equal(result.extension, 'm4a')
    assert.equal(result.mimetype, 'audio/mp4')
    await result.cleanup()
  } finally {
    if (previousFfmpeg === undefined) delete process.env.FFMPEG_PATH
    else process.env.FFMPEG_PATH = previousFfmpeg
  }
})

test('skips an unavailable first result and downloads the next YouTube result', async () => {
  const attempted = []
  const result = await downloadYoutubeBySearch('Hello Kitty', {
    ensureBinary: async () => '/verified/yt-dlp',
    runCommand: async (_binary, args) => {
      if (args.includes('--dump-single-json')) {
        return { stdout: JSON.stringify({ entries: [
          { id: 'abcdefghijk', url: 'abcdefghijk', title: 'Unavailable', duration: 100 },
          { id: 'lmnopqrstuv', url: 'lmnopqrstuv', title: 'Available', duration: 100 },
        ] }) }
      }
      const url = args.at(-1)
      attempted.push(url)
      if (url.includes('abcdefghijk')) throw new Error('This video is not available')
      await writeMockMedia(args)
      return { stdout: '' }
    },
  })
  assert.deepEqual(attempted, [
    'https://www.youtube.com/watch?v=abcdefghijk',
    'https://www.youtube.com/watch?v=lmnopqrstuv',
  ])
  assert.equal(result.title, 'Available')
  await result.cleanup()
})

test('direct YouTube links and FLONA command routing are correct', async () => {
  const calls = []
  const result = await downloadYoutubeBySearch('https://youtu.be/abcdefghijk', {
    ensureBinary: async () => '/verified/yt-dlp',
    runCommand: async (_binary, args) => {
      calls.push(args)
      await writeMockMedia(args)
      return { stdout: '' }
    },
  })
  assert.equal(calls[0].at(-1), 'https://youtu.be/abcdefghijk')
  const [mediaSource, videoSource, cnvSource] = await Promise.all([
    readFile(mediaPluginPath, 'utf8'),
    readFile(videoPluginPath, 'utf8'),
    readFile(cnvPluginPath, 'utf8'),
  ])
  assert.match(mediaSource, /handler\.command = \/\^\(فيديو\|فيد\|ytvideo\|تنزيل_فيديو\|ytmp4\|اغنية\|أغنية\|يوتيوب\|yt\|youtube\)\$\/i/)
  assert.match(videoSource, /handler\.command = \/\^\(ytv\|فيديو_يوتيوب\|ytfideo\)\$\/i/)
  assert.match(cnvSource, /handler\.command = \/\^\(cnv\|cnvdown\)\$\/i/)
  assert.equal(mediaSource.includes("AUDIO_COMMANDS = new Set(['اغنية', 'أغنية', 'يوتيوب', 'yt', 'youtube'])"), true)
  await result.cleanup()
})

test('quality menu accepts common YouTube link formats and strips tracking parameters', () => {
  assert.equal(extractYoutubeVideoId('https://youtu.be/abcdefghijk?si=tracking'), 'abcdefghijk')
  assert.equal(extractYoutubeVideoId('https://www.youtube.com/watch?v=abcdefghijk&feature=share'), 'abcdefghijk')
  assert.equal(extractYoutubeVideoId('https://m.youtube.com/shorts/abcdefghijk?feature=share'), 'abcdefghijk')
  assert.equal(extractYoutubeVideoId('https://youtube.com.evil.example/watch?v=abcdefghijk'), null)
  assert.equal(extractYoutubeVideoId('not a url'), null)
})

test('video quality can be raised to 720p while rejecting unsupported heights', async () => {
  const previousFfmpeg = process.env.FFMPEG_PATH
  process.env.FFMPEG_PATH = '/verified/ffmpeg'
  const calls = []
  try {
    const result = await downloadYoutubeBySearch('https://youtu.be/abcdefghijk', {
      maxHeight: 720,
      ensureBinary: async () => '/verified/yt-dlp',
      runCommand: async (_binary, args) => {
        calls.push(args)
        await writeMockMedia(args)
        return { stdout: '' }
      },
    })
    assert.ok(calls[0].includes('bestvideo[height<=720][vcodec^=avc1][ext=mp4]+bestaudio[acodec^=mp4a][ext=m4a]/best[height<=720][vcodec^=avc1][acodec^=mp4a][ext=mp4]'))
    assert.ok(calls[0].includes('--postprocessor-args'))
    assert.ok(calls[0].includes('Merger+ffmpeg_o:-movflags +faststart'))
    await result.cleanup()
  } finally {
    if (previousFfmpeg === undefined) delete process.env.FFMPEG_PATH
    else process.env.FFMPEG_PATH = previousFfmpeg
  }

  await assert.rejects(downloadYoutubeBySearch('https://youtu.be/abcdefghijk', {
    maxHeight: 1080,
    ensureBinary: async () => '/verified/yt-dlp',
    runCommand: async () => ({ stdout: '' }),
  }), /الجودة غير مدعومة/)
})

test('video download refuses to label a non-MP4 output as WhatsApp video', async () => {
  await assert.rejects(downloadYoutubeBySearch('https://youtu.be/abcdefghijk', {
    ensureBinary: async () => '/verified/yt-dlp',
    runCommand: async (_binary, args) => {
      await writeMockMedia(args, 'webm')
      return { stdout: '' }
    },
  }), /MP4 متوافقًا/)
})

test('yt-dlp search rejects invalid queries, non-YouTube results, and overlong videos', async () => {
  await assert.rejects(downloadYoutubeBySearch('  ', { ensureBinary: async () => '/verified/yt-dlp' }), /اكتب اسم/)
  await assert.rejects(downloadYoutubeBySearch('query', {
    ensureBinary: async () => '/verified/yt-dlp',
    runCommand: async () => ({ stdout: JSON.stringify({ title: 'bad', webpage_url: 'https://example.org/video' }) }),
  }), /ليست رابط YouTube/)
  await assert.rejects(downloadYoutubeBySearch('query', {
    ensureBinary: async () => '/verified/yt-dlp',
    runCommand: async () => ({ stdout: JSON.stringify({ title: 'long', webpage_url: 'https://youtu.be/abcdefghijk', duration: 901 }) }),
  }), /تتجاوز 15 دقيقة/)
})
