import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildLukaBaileysPayload,
  handleLukaMediaChoice,
  parseLukaMediaRequest,
  sendLukaMediaRequest,
} from '../lib/luka-media.js'

test('محلل LUKA ينظف أفعال الطلب العربية ويفصل كلمات البحث عن نوع الوسيط', () => {
  assert.deepEqual(parseLukaMediaRequest('يا لوكا جيبي لي أغنية فيروز نسم علينا الهوى'), {
    kind: 'audio', query: 'فيروز نسم علينا الهوى', count: 1, source: 'auto', url: null, linkOnly: false,
  })
  assert.deepEqual(parseLukaMediaRequest('لوكا جيبي لي فيديو عن صنعاء'), {
    kind: 'video', query: 'صنعاء', count: 1, source: 'auto', url: null, linkOnly: false,
  })
  assert.deepEqual(parseLukaMediaRequest('لوكا جيبي لي ٨ صور قطط من Pinterest'), {
    kind: 'image', query: 'قطط', count: 2, source: 'pinterest', url: null, linkOnly: false,
  })
  assert.equal(parseLukaMediaRequest('هذه صورة جميلة وأغنية فيروز رائعة'), null)
  assert.equal(parseLukaMediaRequest('جيبي لي منصور'), null)
})

test('طبقة Baileys تشكل رسالة صحيحة لكل نوع وسيط', () => {
  const base = { filePath: '/tmp/media', mime: 'application/octet-stream', fileName: 'media.bin', caption: 'عنوان' }
  assert.deepEqual(buildLukaBaileysPayload({ ...base, kind: 'image' }), { image: { url: base.filePath }, mimetype: base.mime, caption: base.caption })
  assert.deepEqual(buildLukaBaileysPayload({ ...base, kind: 'video' }), { video: { url: base.filePath }, mimetype: base.mime, caption: base.caption })
  assert.deepEqual(buildLukaBaileysPayload({ ...base, kind: 'audio' }), { audio: { url: base.filePath }, mimetype: base.mime, fileName: base.fileName, ptt: false })
  assert.deepEqual(buildLukaBaileysPayload({ ...base, kind: 'document' }), { document: { url: base.filePath }, mimetype: base.mime, fileName: base.fileName, caption: base.caption })
})

test('طلب الصور يجلب عدد النتائج المطلوب فقط ويربطها بمحادثة الرسالة', async () => {
  const sent = []
  const retrieved = []
  const m = { chat: 'group@g.us', sender: 'member@s.whatsapp.net' }
  const conn = { sendMessage: async (chatId, payload) => { sent.push({ chatId, payload }) } }
  const engine = {
    search: async options => {
      assert.equal(options.query, 'قطط صغيرة')
      assert.equal(options.limit, 2)
      return Array.from({ length: 5 }, (_, index) => ({ title: `قطة ${index + 1}`, url: `https://i.pinimg.com/cat-${index + 1}.jpg`, source: 'pinterest' }))
    },
    retrieve: async options => {
      retrieved.push(options)
      await conn.sendMessage(options.chatId, buildLukaBaileysPayload({ kind: 'image', filePath: `/tmp/cat-${retrieved.length}.jpg`, mime: 'image/jpeg', caption: options.caption }))
      return { status: 'sent', kind: 'image' }
    },
  }

  await sendLukaMediaRequest({ request: { kind: 'image', query: 'قطط صغيرة', count: 2 }, m, conn, engine })
  assert.deepEqual(retrieved.map(item => item.url), ['https://i.pinimg.com/cat-1.jpg', 'https://i.pinimg.com/cat-2.jpg'])
  assert.ok(retrieved.every(item => item.chatId === m.chat && item.mediaType === 'image'))
  assert.equal(sent.filter(item => item.payload.image).length, 2)
  assert.ok(sent.every(item => item.chatId === m.chat))
})

test('اختيارات النتائج محفوظة للمرسل نفسه ولا يمكن لعضو آخر استهلاكها', async () => {
  const sent = []
  const retrieved = []
  const m = { chat: 'group@g.us', sender: 'member@s.whatsapp.net' }
  const conn = { sendMessage: async (chatId, payload) => { sent.push({ chatId, payload }) } }
  const engine = {
    retrieve: async options => {
      retrieved.push(options)
      if (!options.url) return { status: 'choices', results: [
        { title: 'فيديو 1', url: 'https://www.youtube.com/watch?v=abcdefghijk', source: 'youtube' },
        { title: 'فيديو 2', url: 'https://www.youtube.com/watch?v=zyxwvutsrqp', source: 'youtube' },
      ] }
      await conn.sendMessage(options.chatId, buildLukaBaileysPayload({ kind: options.mediaType, filePath: '/tmp/selected', mime: 'video/mp4', fileName: 'selected.mp4' }))
      return { status: 'sent', kind: options.mediaType }
    },
  }

  await sendLukaMediaRequest({ request: { kind: 'video', query: 'صنعاء' }, m, conn, engine })
  assert.match(sent.at(-1).payload.text, /اختر رقمًا/)
  assert.equal(await handleLukaMediaChoice({ text: '1', m: { ...m, sender: 'other@s.whatsapp.net' }, conn, engine }), false)
  assert.equal(await handleLukaMediaChoice({ text: '٢', m, conn, engine }), true)
  assert.equal(retrieved[1].url, 'https://www.youtube.com/watch?v=zyxwvutsrqp')
  assert.equal(retrieved[1].chatId, m.chat)
  assert.equal(retrieved[1].mediaType, 'video')
  assert.ok(sent.some(item => item.payload.video))
})

test('طلبات الوسائط بلا موضوع وروابط المصدر المباشرة لا تحمّل المحرك أو تبحث', async () => {
  const sent = []
  const conn = { sendMessage: async (chatId, payload) => { sent.push({ chatId, payload }) } }
  const engine = { search: async () => { throw new Error('unexpected search') }, retrieve: async () => { throw new Error('unexpected retrieve') } }
  await sendLukaMediaRequest({ request: { kind: 'audio', query: '', count: 1 }, m: { chat: 'group@g.us' }, conn, engine })
  assert.match(sent[0].payload.text, /ما اسم الأغنية/)
  await sendLukaMediaRequest({ request: { kind: 'image', query: '', url: 'https://example.org/image.jpg', linkOnly: true }, m: { chat: 'group@g.us' }, conn, engine })
  assert.match(sent[1].payload.text, /https:\/\/example\.org\/image\.jpg/)
})

test('مصنع المحرك يرسل عبر Baileys الحالي ويرفض chatId مختلفًا', async () => {
  const { createLukaMediaEngine } = await import('../lib/luka-media.js')
  const sent = []
  const m = { chat: 'group@g.us', sender: 'member@s.whatsapp.net', key: { id: 'quoted-id' } }
  const conn = { sendMessage: async (chatId, payload, options) => { sent.push({ chatId, payload, options }) } }
  const directProvider = {
    fetch: async url => {
      const type = new URL(url).pathname.split('/').at(-1)
      const media = {
        'image.jpg': { mime: 'image/jpeg', fileName: 'image.jpg' },
        'video.mp4': { mime: 'video/mp4', fileName: 'video.mp4' },
        'audio.mp3': { mime: 'audio/mpeg', fileName: 'audio.mp3' },
        'file.pdf': { mime: 'application/pdf', fileName: 'file.pdf' },
      }[type]
      return { filePath: `/tmp/${type}`, size: 128, ...media }
    },
  }
  const engine = await createLukaMediaEngine({
    m,
    conn,
    engineOptions: { directProvider, maxBytes: 1024 },
  })
  for (const file of ['image.jpg', 'video.mp4', 'audio.mp3', 'file.pdf']) {
    const result = await engine.retrieve({ chatId: m.chat, url: `https://files.example/${file}` })
    assert.equal(result.status, 'sent')
  }
  assert.ok(sent[0].payload.image)
  assert.ok(sent[1].payload.video)
  assert.ok(sent[2].payload.audio)
  assert.ok(sent[3].payload.document)
  assert.ok(sent.every(item => item.chatId === m.chat && item.options.quoted === m))
  await assert.rejects(engine.retrieve({ chatId: 'other@g.us', url: 'https://files.example/file.pdf' }), /محادثة غير المحادثة الحالية/)
  assert.equal(sent.length, 4)
})
