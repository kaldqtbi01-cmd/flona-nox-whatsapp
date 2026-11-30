import test from 'node:test'
import assert from 'node:assert/strict'
import { createAIProviders } from '../lib/ai-providers.js'

function response(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) }
}

test('يعرض حالة المزودين دون كشف قيم المفاتيح', () => {
  const api = createAIProviders({ env: { GROQ_API_KEY: 'secret-groq', GEMINI_API_KEY: '' }, fetchImpl: async () => response({}) })
  assert.deepEqual(api.status().groq.configured, true)
  assert.deepEqual(api.status().gemini.configured, false)
  assert.doesNotMatch(JSON.stringify(api.status()), /secret-groq/)
})

test('يوجه النص إلى Groq', async () => {
  const calls = []
  const api = createAIProviders({
    env: { GROQ_API_KEY: 'groq-secret', GEMINI_API_KEY: 'gemini-secret' },
    fetchImpl: async (url, options) => {
      calls.push({ url, options })
      return response({ choices: [{ message: { content: 'رد Groq' } }] })
    },
  })
  const result = await api.ask({ task: 'chat', input: 'اكتب ردًا' })
  assert.equal(result.provider, 'groq')
  assert.equal(result.text, 'رد Groq')
  assert.match(calls[0].url, /api\.groq\.com/)
})

test('يمرر تعليمات الشخصية إلى Groq كرسالة system', async () => {
  let request
  const api = createAIProviders({
    env: { GROQ_API_KEY: 'groq-secret', GEMINI_API_KEY: 'gemini-secret' },
    fetchImpl: async (url, options) => {
      request = { url, body: JSON.parse(options.body) }
      return response({ choices: [{ message: { content: 'رد ملتزم' } }] })
    },
  })
  await api.ask({ task: 'chat', messages: [{ role: 'user', content: 'سؤال' }], systemInstruction: 'التزم باللهجة اليمنية والشخصية الرومانسية' })
  assert.equal(request.body.messages[0].role, 'system')
  assert.match(request.body.messages[0].content, /اللهجة اليمنية/)
})

test('يوجه الصورة إلى Gemini', async () => {
  const calls = []
  const api = createAIProviders({
    env: { GROQ_API_KEY: 'groq-secret', GEMINI_API_KEY: 'gemini-secret' },
    fetchImpl: async (url, options) => {
      calls.push({ url, options })
      return response({ candidates: [{ content: { parts: [{ text: 'تحليل الصورة' }] } }] })
    },
  })
  const result = await api.ask({ task: 'vision', input: [{ type: 'text', text: 'ما هذه؟' }, { type: 'image', mimeType: 'image/jpeg', data: 'abc' }] })
  assert.equal(result.provider, 'gemini')
  assert.equal(result.text, 'تحليل الصورة')
  assert.match(calls[0].url, /generativelanguage\.googleapis\.com/)
  assert.match(calls[0].url, /\/v1beta\/models\/gemini-3\.1-flash-lite:generateContent/)
})

test('يولد Nano Banana صورة عبر مفتاح Gemini نفسه ويعيد بياناتها', async () => {
  let request
  const bytes = Buffer.from('fake-jpeg-bytes')
  const api = createAIProviders({
    env: { GEMINI_API_KEY: 'shared-gemini-key' },
    fetchImpl: async (url, options) => {
      request = { url, options, body: JSON.parse(options.body) }
      return response({
        model: 'gemini-nano-banana-2.1',
        steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data: bytes.toString('base64') }] }],
      })
    },
  })

  const result = await api.geminiGenerateImage({ prompt: 'قطة بيضاء تقرأ كتابًا' })

  assert.equal(request.url, 'https://generativelanguage.googleapis.com/v1beta/interactions')
  assert.equal(request.options.headers['x-goog-api-key'], 'shared-gemini-key')
  assert.equal(request.options.method, 'POST')
  assert.deepEqual(request.body, {
    model: 'gemini-nano-banana-2.1',
    input: 'قطة بيضاء تقرأ كتابًا',
    response_format: { type: 'image', mime_type: 'image/jpeg', delivery: 'inline', aspect_ratio: '1:1', image_size: '1K' },
  })
  assert.deepEqual(result.buffer, bytes)
  assert.equal(result.mimeType, 'image/jpeg')
  assert.doesNotMatch(JSON.stringify(result), /shared-gemini-key/)
})

test('يرفض توليد Nano Banana دون مفتاح أو دون وصف ولا يكرر طلب الصورة', async () => {
  let calls = 0
  const missingKey = createAIProviders({ env: {}, fetchImpl: async () => { calls += 1; return response({}) } })
  await assert.rejects(missingKey.geminiGenerateImage({ prompt: 'صورة' }), /HTTP 401/)

  const api = createAIProviders({
    env: { GEMINI_API_KEY: 'gemini-secret' },
    fetchImpl: async () => { calls += 1; return response({}) },
  })
  await assert.rejects(api.geminiGenerateImage({ prompt: '   ' }), /اكتب وصفًا/)
  assert.equal(calls, 0)
})

test('يستخدم fallback عند فشل Groq', async () => {
  const calls = []
  const api = createAIProviders({
    env: { GROQ_API_KEY: 'groq-secret', GEMINI_API_KEY: 'gemini-secret' },
    fetchImpl: async (url) => {
      calls.push(url)
      if (url.includes('groq')) return response({ error: { message: 'temporary' } }, 503)
      return response({ candidates: [{ content: { parts: [{ text: 'fallback Gemini' }] } }] })
    },
  })
  const result = await api.ask({ task: 'chat', input: 'اختبار fallback' })
  assert.equal(result.provider, 'gemini')
  assert.equal(calls.length, 3) // Groq + retry واحد ثم Gemini fallback
})

test('يتجاوز نموذج Gemini الذي يعيد 404 إلى نموذج/إصدار بديل', async () => {
  const calls = []
  const api = createAIProviders({
    env: { GROQ_API_KEY: 'groq-secret', GEMINI_API_KEY: 'gemini-secret' },
    fetchImpl: async (url) => {
      calls.push(url)
      if (url.includes('groq')) return response({ error: { message: 'temporary' } }, 503)
      if (calls.filter(item => item.includes('generativelanguage')).length === 1) {
        return response({ error: { message: 'model not found' } }, 404)
      }
      return response({ candidates: [{ content: { parts: [{ text: 'Gemini fallback' }] } }] })
    },
  })
  const result = await api.ask({ task: 'chat', input: 'اختبار نموذج بديل' })
  assert.equal(result.provider, 'gemini')
  assert.equal(result.text, 'Gemini fallback')
  assert.ok(calls.some(url => url.includes('/v1beta/models/gemini-3.5-flash-lite')))
})

test('يتجاوز حد Gemini 429 إلى نموذج أخف', async () => {
  const calls = []
  const api = createAIProviders({
    env: { GROQ_API_KEY: '', GEMINI_API_KEY: 'gemini-secret' },
    fetchImpl: async (url) => {
      calls.push(url)
      const geminiCalls = calls.filter(item => item.includes('generativelanguage')).length
      if (geminiCalls <= 1) return response({ error: { message: 'rate limit' } }, 429)
      return response({ candidates: [{ content: { parts: [{ text: 'Lite fallback' }] } }] })
    },
  })
  const result = await api.ask({ task: 'vision', input: 'اختبار حد المعدل', fallback: false })
  assert.equal(result.provider, 'gemini')
  assert.equal(result.text, 'Lite fallback')
  assert.ok(calls.some(url => url.includes('gemini-3.5-flash-lite')))
})

test('ينقح أخطاء المزود ولا يعيد المفتاح', async () => {
  const secret = 'groq-secret-value'
  const api = createAIProviders({
    env: { GROQ_API_KEY: secret, GEMINI_API_KEY: '' },
    fetchImpl: async () => response({ error: { message: secret } }, 400),
  })
  await assert.rejects(api.ask({ task: 'chat', input: 'x', fallback: false }), error => {
    assert.doesNotMatch(error.message, new RegExp(secret))
    return true
  })
})

test('المحادثة الحساسة للوقت تتوقف عند أول فشل مؤقت لـGemini لتنتقل إلى fallback', async () => {
  const calls = []
  const api = createAIProviders({
    env: { GROQ_API_KEY: 'groq-secret', GEMINI_API_KEY: 'gemini-secret' },
    fetchImpl: async (url) => {
      calls.push(url)
      return response({ error: { message: 'rate limit' } }, 429)
    },
  })
  await assert.rejects(api.geminiGenerate({ contents: [{ role: 'user', parts: [{ text: 'سؤال' }] }], fastFailover: true }), /HTTP 429/)
  assert.equal(calls.length, 1)
})

test('يسمح بتحديد مهلة Groq وعدد محاولاته لكل طلب', async () => {
  let calls = 0
  const api = createAIProviders({
    env: { GROQ_API_KEY: 'groq-secret', GEMINI_API_KEY: '' },
    fetchImpl: async () => {
      calls += 1
      return response({ error: { message: 'temporary' } }, 503)
    },
  })
  await assert.rejects(api.groqChat({ messages: [{ role: 'user', content: 'سؤال' }], timeoutMs: 100, retries: 0 }), /HTTP 503/)
  assert.equal(calls, 1)
})

test('يضع Groq في تبريد بعد 429 ولا يعيد إرسال الطلبات خلاله', async () => {
  let calls = 0
  const api = createAIProviders({
    env: { GROQ_API_KEY: 'groq-secret', GEMINI_API_KEY: '' },
    rateLimitCooldownMs: 10_000,
    fetchImpl: async () => {
      calls += 1
      return response({ error: { message: 'rate limit' } }, 429)
    },
  })
  await assert.rejects(api.groqChat({ messages: [{ role: 'user', content: 'الأولى' }], retries: 0 }), /HTTP 429/)
  await assert.rejects(api.groqChat({ messages: [{ role: 'user', content: 'الثانية' }], retries: 0 }), /تبريد تلقائي/)
  assert.equal(calls, 1)
  assert.ok(api.status().groq.cooldownMs > 0)
})

test('يشخص رفض مفتاح Gemini بأمان دون عرض نص رد Google الخام', async () => {
  const rawMessage = 'Expected OAuth 2 access token; private provider detail'
  const api = createAIProviders({
    env: { GEMINI_API_KEY: 'gemini-secret' },
    fetchImpl: async () => response({ error: { status: 'UNAUTHENTICATED', message: rawMessage } }, 401),
  })

  await assert.rejects(api.geminiGenerateImage({ prompt: 'صورة' }), error => {
    assert.match(error.message, /HTTP 401/)
    assert.match(error.message, /نص مفتاح Gemini الكامل/)
    assert.doesNotMatch(error.message, /private provider detail|gemini-secret/)
    return true
  })
})

test('يعطي تعليمات واضحة إذا لم يُضبط مفتاح Gemini', async () => {
  const api = createAIProviders({ env: {}, fetchImpl: async () => response({}) })
  await assert.rejects(api.geminiGenerateImage({ prompt: 'صورة' }), /لم يتم ضبط GEMINI_API_KEY/)
})

test('يفسر 429 على أنه حد استخدام أو سعة مؤقتة لا خطأ مفتاح', async () => {
  const api = createAIProviders({
    env: { GEMINI_API_KEY: 'gemini-secret' },
    fetchImpl: async () => response({ error: { status: 'RESOURCE_EXHAUSTED' } }, 429),
  })
  await assert.rejects(api.geminiGenerateImage({ prompt: 'صورة' }), error => {
    assert.match(error.message, /HTTP 429/)
    assert.match(error.message, /حد الاستخدام أو السعة المؤقتة/)
    assert.doesNotMatch(error.message, /gemini-secret/)
    return true
  })
})

test('يستخدم Cloudflare FLUX عند تهيئته ويعيد الصورة دون كشف بيانات الاعتماد', async () => {
  let request
  const bytes = Buffer.from('cloudflare-jpeg')
  const api = createAIProviders({
    env: { CLOUDFLARE_ACCOUNT_ID: 'account-id', CLOUDFLARE_API_TOKEN: 'cloudflare-secret', GEMINI_API_KEY: 'gemini-secret' },
    fetchImpl: async (url, options) => {
      request = { url, options, body: JSON.parse(options.body) }
      return response({ result: { image: bytes.toString('base64') }, success: true })
    },
  })

  const result = await api.generateImage({ prompt: 'A cat running in a garden' })

  assert.match(request.url, /api\.cloudflare\.com\/client\/v4\/accounts\/account-id\/ai\/run\/@cf\/black-forest-labs\/flux-1-schnell/)
  assert.equal(request.options.headers.authorization, 'Bearer cloudflare-secret')
  assert.deepEqual(request.body, { prompt: 'A cat running in a garden', steps: 4 })
  assert.equal(result.provider, 'cloudflare')
  assert.deepEqual(result.buffer, bytes)
  assert.equal(result.mimeType, 'image/jpeg')
  assert.doesNotMatch(JSON.stringify(api.status()), /cloudflare-secret|account-id/)
})

test('يترجم الوصف العربي عبر Cloudflare إلى الإنجليزية قبل إرساله إلى FLUX', async () => {
  const calls = []
  const bytes = Buffer.from('translated-image')
  const api = createAIProviders({
    env: { CLOUDFLARE_ACCOUNT_ID: 'account-id', CLOUDFLARE_API_TOKEN: 'cloudflare-secret' },
    fetchImpl: async (url, options) => {
      const body = JSON.parse(options.body)
      calls.push({ url, body })
      if (url.includes('m2m100-1.2b')) {
        return response({ result: { translated_text: 'A cat walking in a green garden' }, success: true })
      }
      return response({ result: { image: bytes.toString('base64') }, success: true })
    },
  })

  const result = await api.generateImage({ prompt: 'قطة تمشي في حديقة خضراء' })

  assert.match(calls[0].url, /@cf\/meta\/m2m100-1\.2b/)
  assert.deepEqual(calls[0].body, { text: 'قطة تمشي في حديقة خضراء', source_lang: 'ar', target_lang: 'en' })
  assert.match(calls[1].url, /@cf\/black-forest-labs\/flux-1-schnell/)
  assert.deepEqual(calls[1].body, { prompt: 'A cat walking in a green garden', steps: 4 })
  assert.deepEqual(result.buffer, bytes)
})

test('يفرض IMAGE_PROVIDER=gemini ويمنع طلب Cloudflare', async () => {
  let requestUrl
  const bytes = Buffer.from('gemini-jpeg')
  const api = createAIProviders({
    env: { IMAGE_PROVIDER: 'gemini', GEMINI_API_KEY: 'gemini-secret', CLOUDFLARE_ACCOUNT_ID: 'account-id', CLOUDFLARE_API_TOKEN: 'cloudflare-secret' },
    fetchImpl: async (url) => {
      requestUrl = url
      return response({ steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data: bytes.toString('base64') }] }] })
    },
  })

  const result = await api.generateImage({ prompt: 'منظر جبلي' })
  assert.match(requestUrl, /generativelanguage\.googleapis\.com/)
  assert.equal(result.provider, 'gemini')
})

test('يرفض اختيار Cloudflare دون بيانات الحساب أو الرمز قبل الشبكة', async () => {
  let calls = 0
  const api = createAIProviders({
    env: { IMAGE_PROVIDER: 'cloudflare' },
    fetchImpl: async () => { calls += 1; return response({}) },
  })
  await assert.rejects(api.generateImage({ prompt: 'قطة' }), /CLOUDFLARE_ACCOUNT_ID وCLOUDFLARE_API_TOKEN/)
  assert.equal(calls, 0)
})
