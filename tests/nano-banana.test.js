import test from 'node:test'
import assert from 'node:assert/strict'
import handler from '../plugins/nano-banana.js'

test('أمر Nano Banana يرسل الصورة التي أعادها مزود Gemini', async () => {
  const sent = []
  const bytes = Buffer.from('image-bytes')
  const conn = { sendMessage: async (_chat, payload, options) => { sent.push({ payload, options }) } }
  let generationRequest

  await handler({ chat: 'group@g.us', key: { id: 'request' } }, {
    conn,
    text: 'مدينة صنعاء ليلًا بأسلوب رسم مائي',
    usedPrefix: '.',
    command: 'نانو',
    nanoBananaGenerateImage: async input => {
      generationRequest = input
      return { buffer: bytes, mimeType: 'image/jpeg' }
    },
  })

  assert.equal(generationRequest.prompt, 'مدينة صنعاء ليلًا بأسلوب رسم مائي')
  assert.equal(generationRequest.aspectRatio, '1:1')
  assert.equal(generationRequest.imageSize, '1K')
  assert.equal(sent.length, 2)
  assert.match(sent[0].payload.text, /جاري إنشاء الصورة/)
  assert.deepEqual(sent[1].payload.image, bytes)
  assert.equal(sent[1].payload.mimetype, 'image/jpeg')
  assert.match(sent[1].payload.caption, /Nano Banana/)
})

test('أمر الصور يرسل مخرجات Cloudflare ويذكر FLUX في التعليق', async () => {
  const sent = []
  const bytes = Buffer.from('cloudflare-image')
  const conn = { sendMessage: async (_chat, payload, options) => { sent.push({ payload, options }) } }

  await handler({ chat: 'group@g.us' }, {
    conn,
    text: 'قطة تلعب بالكرة',
    nanoBananaGenerateImage: async () => ({ provider: 'cloudflare', buffer: bytes, mimeType: 'image/jpeg' }),
  })

  assert.deepEqual(sent[1].payload.image, bytes)
  assert.match(sent[1].payload.caption, /Cloudflare FLUX\.1 Schnell/)
})

test('أمر Nano Banana يعرض مثالًا ولا يستدعي التوليد إذا غاب الوصف', async () => {
  const sent = []
  const conn = { sendMessage: async (_chat, payload) => { sent.push(payload) } }
  let called = false

  await handler({ chat: 'group@g.us' }, {
    conn,
    text: '  ',
    usedPrefix: '!',
    command: 'نانو',
    nanoBananaGenerateImage: async () => { called = true },
  })

  assert.equal(called, false)
  assert.match(sent[0].text, /!نانو <وصف الصورة>/)
  assert.match(sent[0].text, /مثال/)
})

test('أمر Nano Banana يرفض الأوصاف الطويلة قبل استدعاء المزود', async () => {
  const sent = []
  const conn = { sendMessage: async (_chat, payload) => { sent.push(payload) } }
  let called = false

  await handler({ chat: 'group@g.us' }, {
    conn,
    text: 'x'.repeat(1_501),
    nanoBananaGenerateImage: async () => { called = true },
  })

  assert.equal(called, false)
  assert.match(sent[0].text, /1500 حرف/)
})

test('أمر Nano Banana يوجه إلى الحصة عند HTTP 429', async () => {
  const sent = []
  const conn = { sendMessage: async (_chat, payload) => { sent.push(payload) } }

  await handler({ chat: 'group@g.us' }, {
    conn,
    text: 'قطة',
    nanoBananaGenerateImage: async () => { throw new Error('Gemini غير متاح (HTTP 429): حد مؤقت') },
  })

  assert.match(sent[1].text, /حدود الاستخدام والحصة/)
  assert.doesNotMatch(sent[1].text, /تأكّد من إعداد GEMINI_API_KEY/)
})

test('يسجل أمر نانو وأسماءه البديلة في معالج الإضافات', () => {
  for (const command of ['نانو', 'نانو_بنانا', 'نانوبنانا', 'nano', 'nanobanana']) {
    assert.equal(handler.command.test(command), true)
  }
})
