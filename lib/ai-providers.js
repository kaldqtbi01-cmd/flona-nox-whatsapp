const DEFAULTS = Object.freeze({
  groqModel: 'openai/gpt-oss-120b',
  geminiModel: 'gemini-3.1-flash-lite',
  timeoutMs: 30_000,
  retries: 1,
})

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

function clean(value) {
  return String(value || '').replace(/[\r\n]+/g, ' ').slice(0, 240)
}

function providerError(provider, status, detail = '') {
  const suffix = status ? ` (HTTP ${status})` : ''
  // Do not echo provider response bodies: they may contain secrets or request data.
  let hint = detail ? 'تعذر إكمال الطلب' : ''
  if (provider === 'Gemini' && status === 401) {
    if (/المفتاح غير مضبوط/i.test(detail)) {
      hint = 'لم يتم ضبط GEMINI_API_KEY على الخادم.'
    } else if (/API_KEY_INVALID|api key not valid|invalid api key|key expired/i.test(detail)) {
      hint = 'رفضت Google المفتاح لأنه غير صالح أو ملغى. حدّث GEMINI_API_KEY بنص المفتاح الكامل من Google AI Studio.'
    } else if (/ACCESS_TOKEN_TYPE_UNSUPPORTED|UNAUTHENTICATED|expected oauth/i.test(detail)) {
      hint = 'رفضت Google بيانات الاعتماد. تأكد أن GEMINI_API_KEY هو نص مفتاح Gemini الكامل، وليس معرّف المفتاح أو رمز OAuth.'
    } else {
      hint = 'رفضت Google بيانات الاعتماد. تحقق من أن GEMINI_API_KEY هو المفتاح الكامل النشط من Google AI Studio، وأنه لم يُلغَ.'
    }
  } else if (provider === 'Gemini' && status === 429) {
    hint = 'وصل الطلب إلى Google، لكن حد الاستخدام أو السعة المؤقتة لا تسمح به الآن. انتظر دقيقة، ثم راجع حدود Gemini للمشروع في Google AI Studio.'
  } else if (provider === 'Cloudflare' && status === 401) {
    hint = 'تحقق من CLOUDFLARE_API_TOKEN ومن صلاحيات Workers AI Read وWorkers AI Edit.'
  } else if (provider === 'Cloudflare' && status === 429) {
    hint = 'راجع استهلاك Workers AI وحده اليومي في لوحة Cloudflare، ثم أعد المحاولة بعد تجدد الحد.'
  }
  return new Error(`${provider} غير متاح${suffix}${hint ? `: ${hint}` : ''}`)
}

function isRetryable(error) {
  return error?.name === 'AbortError' || /HTTP (408|425|429|5\d\d)/.test(error?.message || '')
}

async function requestJson(fetchImpl, url, options, { timeoutMs, retries, provider }) {
  let lastError
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetchImpl(url, { ...options, signal: controller.signal })
      const raw = await response.text()
      let body = {}
      try { body = raw ? JSON.parse(raw) : {} } catch { body = {} }
      if (!response.ok) throw providerError(provider, response.status, body?.error?.message || body?.error?.status)
      return body
    } catch (error) {
      lastError = error?.name === 'AbortError' ? providerError(provider, 408, 'انتهت المهلة') : error
      if (attempt >= retries || !isRetryable(lastError)) throw lastError
      await sleep(250 * (attempt + 1))
    } finally {
      clearTimeout(timer)
    }
  }
  throw lastError || providerError(provider)
}

function textFromGemini(body) {
  return (body?.candidates || [])
    .flatMap(candidate => candidate?.content?.parts || [])
    .map(part => part?.text)
    .filter(Boolean)
    .join('')
}

function imageFromInteraction(body) {
  const blocks = (Array.isArray(body?.steps) ? body.steps : [])
    .filter(step => step?.type === 'model_output')
    .flatMap(step => Array.isArray(step.content) ? step.content : [])
  const image = blocks.find(block => block?.type === 'image' && typeof block.data === 'string')
  if (!image) throw new Error('Gemini لم يُرجع صورة قابلة للإرسال.')

  const encoded = image.data.replace(/^data:image\/(?:jpeg|png|webp);base64,/i, '')
  if (!encoded || encoded.length > 24 * 1024 * 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw new Error('استجابة صورة Gemini غير صالحة أو أكبر من الحد المسموح.')
  }
  const buffer = Buffer.from(encoded, 'base64')
  const mimeType = String(image.mime_type || 'image/jpeg').toLowerCase()
  if (!buffer.length || !['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) {
    throw new Error('صيغة الصورة التي أعادها Gemini غير مدعومة.')
  }
  return { buffer, mimeType }
}

function imageFromCloudflare(body) {
  const encoded = body?.result?.image || body?.image
  if (typeof encoded !== 'string' || !encoded || encoded.length > 24 * 1024 * 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw new Error('استجابة صورة Cloudflare غير صالحة أو أكبر من الحد المسموح.')
  }
  const buffer = Buffer.from(encoded, 'base64')
  if (!buffer.length) throw new Error('Cloudflare لم يُرجع صورة قابلة للإرسال.')
  return { buffer, mimeType: 'image/jpeg' }
}

function translatedTextFromCloudflare(body) {
  const translated = String(body?.result?.translated_text || body?.translated_text || '').trim()
  if (!translated) throw new Error('لم يُرجع Cloudflare ترجمة إنجليزية صالحة لوصف الصورة.')
  return translated
}

function normalizeParts(input) {
  if (typeof input === 'string') return [{ text: input }]
  if (!Array.isArray(input)) return []
  return input.map(part => {
    if (typeof part === 'string') return { text: part }
    if (part?.type === 'text') return { text: String(part.text || '') }
    if (part?.type === 'image' || part?.mimeType) {
      const data = String(part.data || part.base64 || '').replace(/^data:[^,]+,/, '')
      return { inline_data: { mime_type: part.mimeType || 'image/jpeg', data } }
    }
    return part
  })
}

export function createAIProviders(options = {}) {
  const env = options.env || process.env
  const fetchImpl = options.fetchImpl || globalThis.fetch
  const cooldownMs = Math.max(10_000, Number(options.rateLimitCooldownMs) || 60_000)
  const cooldowns = new Map()
  const config = {
    ...DEFAULTS,
    ...(options.defaults || {}),
    ...(env.GEMINI_MODEL ? { geminiModel: String(env.GEMINI_MODEL).trim() } : {})
  }
  if (typeof fetchImpl !== 'function') throw new Error('fetch غير متاح لتشغيل مزودي AI')

  const keys = {
    groq: String(env.GROQ_API_KEY || ''),
    gemini: String(env.GEMINI_API_KEY || ''),
    cloudflareAccountId: String(env.CLOUDFLARE_ACCOUNT_ID || ''),
    cloudflareToken: String(env.CLOUDFLARE_API_TOKEN || ''),
  }
  const imageProvider = String(env.IMAGE_PROVIDER || 'auto').trim().toLowerCase()
  const cloudflareConfigured = Boolean(keys.cloudflareAccountId && keys.cloudflareToken)

  const status = () => ({
    groq: { configured: Boolean(keys.groq), model: config.groqModel, cooldownMs: Math.max(0, (cooldowns.get('Groq') || 0) - Date.now()) },
    gemini: { configured: Boolean(keys.gemini), model: config.geminiModel, cooldownMs: Math.max(0, (cooldowns.get('Gemini') || 0) - Date.now()) },
    cloudflare: { configured: cloudflareConfigured, model: '@cf/black-forest-labs/flux-1-schnell', cooldownMs: Math.max(0, (cooldowns.get('Cloudflare') || 0) - Date.now()) },
  })

  function checkCooldown(provider) {
    const until = cooldowns.get(provider) || 0
    if (until > Date.now()) throw new Error(`${provider} غير متاح (HTTP 429): تبريد تلقائي بعد تجاوز الحد`)
    if (until) cooldowns.delete(provider)
  }

  function markRateLimit(provider) {
    cooldowns.set(provider, Date.now() + cooldownMs)
  }

  async function groqChat({ messages, temperature = 0.7, maxTokens = 1200, timeoutMs = config.timeoutMs, retries = config.retries } = {}) {
    if (!keys.groq) throw providerError('Groq', 401, 'المفتاح غير مضبوط')
    checkCooldown('Groq')
    try {
      const body = await requestJson(fetchImpl, 'https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { authorization: `Bearer ${keys.groq}`, 'content-type': 'application/json' },
        body: JSON.stringify({ model: config.groqModel, messages, temperature, max_tokens: maxTokens }),
      }, { ...config, timeoutMs, retries, provider: 'Groq' })
      return { provider: 'groq', text: body?.choices?.[0]?.message?.content || '', raw: body }
    } catch (error) {
      if (/HTTP 429/.test(error?.message || '')) markRateLimit('Groq')
      throw error
    }
  }

  async function geminiGenerate({ contents, systemInstruction, temperature = 0.7, maxTokens = 1200, fastFailover = false } = {}) {
    if (!keys.gemini) throw providerError('Gemini', 401, 'المفتاح غير مضبوط')
    checkCooldown('Gemini')
    const candidates = [...new Map([
      ['v1beta:gemini-3.1-flash-lite', { version: 'v1beta', model: 'gemini-3.1-flash-lite' }],
      ['v1beta:gemini-3.5-flash-lite', { version: 'v1beta', model: 'gemini-3.5-flash-lite' }],
      ['v1beta:gemini-3.8-flash', { version: 'v1beta', model: 'gemini-3.8-flash' }],
      ['v1beta:gemini-2.5-flash-lite', { version: 'v1beta', model: 'gemini-2.5-flash-lite' }],
      ['v1beta:gemini-3.5-flash', { version: 'v1beta', model: 'gemini-3.5-flash' }],
      [`v1beta:${config.geminiModel}`, { version: 'v1beta', model: config.geminiModel }],
    ]).values()]
    // Swarm has a short deadline. Do not let every fallback model spend the
    // full global timeout or retry the same transient failure.
    const geminiRequestConfig = { ...config, timeoutMs: Math.min(config.timeoutMs, 3_500), retries: 0 }
    let lastError
    for (const candidate of candidates) {
      const url = `https://generativelanguage.googleapis.com/${candidate.version}/models/${encodeURIComponent(candidate.model)}:generateContent?key=${encodeURIComponent(keys.gemini)}`
      try {
        const body = await requestJson(fetchImpl, url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            ...(systemInstruction ? { systemInstruction: { parts: [{ text: systemInstruction }] } } : {}),
            contents,
            generationConfig: { temperature, maxOutputTokens: maxTokens },
          }),
        }, { ...geminiRequestConfig, provider: 'Gemini' })
        return { provider: 'gemini', model: candidate.model, text: textFromGemini(body), raw: body }
      } catch (error) {
        lastError = error
        if (/HTTP 429/.test(error?.message || '')) markRateLimit('Gemini')
        // For latency-sensitive chat, route transient failures to the other
        // provider immediately. Keep trying model names only after a 404.
        if (fastFailover && !/HTTP 404/.test(error?.message || '')) throw error
        // A model can be unavailable (404), rate-limited (429), or temporarily
        // unavailable (5xx). Try another listed model before failing.
        if (!/HTTP (404|408|425|429|5\d\d)/.test(error?.message || '')) throw error
      }
    }
    throw lastError || providerError('Gemini', 404)
  }

  async function geminiGenerateImage({ prompt, aspectRatio = '1:1', imageSize = '1K', timeoutMs = 120_000 } = {}) {
    if (!keys.gemini) throw providerError('Gemini', 401, 'المفتاح غير مضبوط')
    checkCooldown('Gemini')
    const text = String(prompt || '').trim()
    if (!text) throw new Error('اكتب وصفًا للصورة أولًا.')
    const aspectRatios = new Set(['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9', '1:8', '8:1', '1:4', '4:1'])
    const imageSizes = new Set(['512', '1K', '2K', '4K'])
    if (!aspectRatios.has(aspectRatio) || !imageSizes.has(imageSize)) throw new Error('أبعاد الصورة المطلوبة غير مدعومة.')
    try {
      const body = await requestJson(fetchImpl, 'https://generativelanguage.googleapis.com/v1beta/interactions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': keys.gemini },
        body: JSON.stringify({
          model: 'gemini-nano-banana-2.1',
          input: text,
          response_format: { type: 'image', mime_type: 'image/jpeg', delivery: 'inline', aspect_ratio: aspectRatio, image_size: imageSize },
        }),
      }, { timeoutMs, retries: 0, provider: 'Gemini' })
      return { provider: 'gemini', model: body?.model || 'gemini-nano-banana-2.1', ...imageFromInteraction(body) }
    } catch (error) {
      if (/HTTP 429/.test(error?.message || '')) markRateLimit('Gemini')
      throw error
    }
  }

  async function cloudflareGenerateImage({ prompt, timeoutMs = 120_000 } = {}) {
    const text = String(prompt || '').trim()
    if (!text) throw new Error('اكتب وصفًا للصورة أولًا.')
    if (text.length > 2_048) throw new Error('وصف الصورة يتجاوز حد Cloudflare البالغ 2048 حرفًا.')
    if (!cloudflareConfigured) {
      throw new Error('أضف CLOUDFLARE_ACCOUNT_ID وCLOUDFLARE_API_TOKEN إلى ملف .env لتفعيل توليد الصور عبر Cloudflare.')
    }
    checkCooldown('Cloudflare')
    const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(keys.cloudflareAccountId)}/ai/run/@cf/black-forest-labs/flux-1-schnell`
    try {
      let imagePrompt = text
      if (/[\u0600-\u06FF]/.test(text)) {
        const translationUrl = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(keys.cloudflareAccountId)}/ai/run/@cf/meta/m2m100-1.2b`
        const translation = await requestJson(fetchImpl, translationUrl, {
          method: 'POST',
          headers: { authorization: `Bearer ${keys.cloudflareToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({ text, source_lang: 'ar', target_lang: 'en' }),
        }, { timeoutMs, retries: 0, provider: 'Cloudflare' })
        imagePrompt = translatedTextFromCloudflare(translation)
      }
      const body = await requestJson(fetchImpl, url, {
        method: 'POST',
        headers: { authorization: `Bearer ${keys.cloudflareToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: imagePrompt, steps: 4 }),
      }, { timeoutMs, retries: 0, provider: 'Cloudflare' })
      return { provider: 'cloudflare', model: '@cf/black-forest-labs/flux-1-schnell', ...imageFromCloudflare(body) }
    } catch (error) {
      if (/HTTP 429/.test(error?.message || '')) markRateLimit('Cloudflare')
      throw error
    }
  }

  async function generateImage(options = {}) {
    if (imageProvider === 'cloudflare') return cloudflareGenerateImage(options)
    if (imageProvider === 'gemini') return geminiGenerateImage(options)
    if (imageProvider !== 'auto') throw new Error('قيمة IMAGE_PROVIDER غير مدعومة؛ استخدم auto أو cloudflare أو gemini.')
    if (cloudflareConfigured) return cloudflareGenerateImage(options)
    return geminiGenerateImage(options)
  }

  async function ask({ task = 'chat', input, messages, systemInstruction, temperature, maxTokens, fallback = true } = {}) {
    const multimodal = task === 'vision' || task === 'document' || Array.isArray(input)
    const primary = multimodal ? 'gemini' : 'groq'
    const secondary = primary === 'groq' ? 'gemini' : 'groq'
    const attempts = fallback ? [primary, secondary] : [primary]
    let lastError
    for (const provider of attempts) {
      try {
        if (provider === 'groq') {
          const userMessages = messages || [{ role: 'user', content: typeof input === 'string' ? input : JSON.stringify(input) }]
          const groqMessages = systemInstruction
            ? [{ role: 'system', content: systemInstruction }, ...userMessages]
            : userMessages
          return await groqChat({ messages: groqMessages, temperature, maxTokens })
        }
        const parts = normalizeParts(input || messages?.at(-1)?.content || '')
        return await geminiGenerate({ contents: [{ role: 'user', parts }], systemInstruction, temperature, maxTokens })
      } catch (error) {
        lastError = error
      }
    }
    throw new Error(`تعذر تنفيذ مهمة AI عبر المزودات المتاحة: ${clean(lastError?.message || 'خطأ غير معروف')}`)
  }

  return Object.freeze({ status, groqChat, geminiGenerate, geminiGenerateImage, cloudflareGenerateImage, generateImage, ask })
}

export const aiProviders = createAIProviders()
export default aiProviders
