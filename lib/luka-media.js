const MAX_IMAGES_PER_REQUEST = 2;
const MAX_PENDING_CHOICES = 200;
const CHOICE_TTL_MS = 3 * 60 * 1000;
const REQUEST_PATTERN = /(?<![\p{L}\p{N}_])(?:ارسل|أرسل|ارسلي|أرسلي|هات|هاتي|جيب|جيبي|أعطني|اعطني|اعطيني|عطني|وريني|أرني|أبغى|ابغى|أبي|ابي|أريد|اريد|ابعت|أبعت|نزّل|نزل|ابحث|بحث|show|send|get|find|search|download|fetch|please)(?![\p{L}\p{N}_])/iu;
const MEDIA_PATTERN = /(?<![\p{L}\p{N}_])(?:صورة|صوره|صور|images?|photos?|pictures?|فيديو|مقطع(?:\s+فيديو)?|كليب|videos?|clips?|أغنية|اغنية|أغاني|اغاني|songs?|music|audio|صوت|ملف\s*PDF|PDF|مستند|ملف|documents?|files?|كتاب|books?)(?![\p{L}\p{N}_])/iu;
const MEDIA_TOKEN_PATTERN = /(?<![\p{L}\p{N}_])(?:صورة|صوره|صور|images?|photos?|pictures?|فيديو|مقطع(?:\s+فيديو)?|كليب|videos?|clips?|أغنية|اغنية|أغاني|اغاني|songs?|music|audio|صوت|ملف\s*PDF|PDF|مستند|ملف|documents?|files?|كتاب|books?)(?![\p{L}\p{N}_])/giu;
const REQUEST_TOKEN_PATTERN = /(?<![\p{L}\p{N}_])(?:ارسل|أرسل|ارسلي|أرسلي|هات|هاتي|جيب|جيبي|أعطني|اعطني|اعطيني|عطني|وريني|أرني|أبغى|ابغى|أبي|ابي|أريد|اريد|ابعت|أبعت|نزّل|نزل|ابحث|بحث|show|send|get|find|search|download|fetch|please|لوكا|يا|لي)(?![\p{L}\p{N}_])/giu;
const ARABIC_DIGITS = Object.freeze({ "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9" });
const pendingChoices = new Map();

function westernDigits(value) {
  return String(value).replace(/[٠-٩]/g, digit => ARABIC_DIGITS[digit]);
}

function extractUrl(value) {
  const match = String(value || "").match(/https?:\/\/[^\s<>]+/iu);
  if (!match) return null;
  const candidate = match[0].replace(/[),،؛.!؟?]+$/u, "");
  try {
    const url = new URL(candidate);
    return ["http:", "https:"].includes(url.protocol) ? url.toString() : null;
  } catch { return null; }
}

function cleanQuery(value) {
  return String(value || "")
    .replace(/https?:\/\/[^\s<>]+/giu, " ")
    .replace(/@\d+/gu, " ")
    .replace(/(?<![\p{L}\p{N}_])[0-9٠-٩]{1,2}(?![\p{L}\p{N}_])\s*(?=(?:صور|صورة|صوره|images?|photos?)(?![\p{L}\p{N}_]))/giu, " ")
    .replace(REQUEST_TOKEN_PATTERN, " ")
    .replace(MEDIA_TOKEN_PATTERN, " ")
    .replace(/(?<![\p{L}\p{N}_])(?:رابط|الرابط|لينك|links?|url|يوتيوب|youtube|بنترست|بينترست|pinterest|لنا|من فضلك|لو سمحت|قبلها|عن|حول|من|هذا|هذه|ذا|ذي|the|a|an|me|for|to|of|from)(?![\p{L}\p{N}_])/giu, " ")
    .replace(/\s+(?:عشان كذا|عشان|علشان|بسبب|لأن|لان|كي|لكي)\s+[\s\S]*$/u, "")
    .replace(/^[\s،,:：؛.!؟?\-]+|[\s،,:：؛.!؟?\-]+$/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

function requestKind(value) {
  if (/(?:صورة|صوره|صور|image|photo|picture)/iu.test(value)) return "image";
  if (/(?:فيديو|مقطع|كليب|video|clip)/iu.test(value)) return "video";
  if (/(?:أغنية|اغنية|أغاني|اغاني|song|music|audio|صوت)/iu.test(value)) return "audio";
  if (/(?:PDF|مستند|ملف|document|file|كتاب|book)/iu.test(value)) return "document";
  return null;
}

function mediaLabel(kind) {
  return ({ image: "الصورة", video: "الفيديو", audio: "الصوت أو الأغنية", document: "الملف" })[kind] || "الوسيط";
}

export function buildLukaBaileysPayload({ filePath, mime, fileName, caption = "", kind }) {
  if (kind === "video") return { video: { url: filePath }, mimetype: mime, caption };
  if (kind === "image") return { image: { url: filePath }, mimetype: mime, caption };
  if (kind === "audio") return { audio: { url: filePath }, mimetype: mime, fileName, ptt: false };
  return { document: { url: filePath }, mimetype: mime, fileName, caption };
}

export async function createLukaMediaEngine({ m, conn, pinterestSearch, engineOptions = {} }) {
  const { default: LukaUniversalMediaEngine } = await import("./luka-universal-engine/src/index.js");
  return new LukaUniversalMediaEngine({
    ...engineOptions,
    imageSearch: pinterestSearch,
    logger: engineOptions.logger || { warn: (...args) => console.warn(...args), error: (...args) => console.error(...args) },
    sendMedia: async ({ chatId, filePath, mime, fileName, caption, kind }) => {
      // chatId comes from the trusted message context and is never model-controlled.
      if (chatId !== m.chat) throw new Error("رفض إرسال الوسيط إلى محادثة غير المحادثة الحالية.");
      const payload = buildLukaBaileysPayload({ filePath, mime, fileName, caption, kind });
      return conn.sendMessage(chatId, payload, { quoted: m });
    },
  });
}

async function engineFor({ m, conn, pinterestSearch, engine, engineOptions }) {
  if (engine) return engine;
  return createLukaMediaEngine({ m, conn, pinterestSearch, engineOptions });
}

function choiceKey(m) {
  return typeof m?.chat === "string" && m.chat && typeof m?.sender === "string" && m.sender
    ? `${m.chat}:${m.sender}`
    : null;
}
function saveChoices(m, request, results) {
  const key = choiceKey(m);
  if (!key) return;
  const now = Date.now();
  for (const [key, entry] of pendingChoices) if (entry.expiresAt <= now) pendingChoices.delete(key);
  if (pendingChoices.size >= MAX_PENDING_CHOICES) pendingChoices.delete(pendingChoices.keys().next().value);
  pendingChoices.set(key, { request, results, expiresAt: now + CHOICE_TTL_MS });
}

function formatChoices(results) {
  return `وجدت أكثر من نتيجة؛ اختر رقمًا بالرد على هذه الرسالة خلال 3 دقائق:\n${results.map((item, index) => {
    const duration = Number.isFinite(Number(item.duration)) && item.duration > 0
      ? ` — ${Math.floor(item.duration / 60)}:${String(Math.floor(item.duration % 60)).padStart(2, "0")}` : "";
    return `${index + 1}. ${String(item.title || "نتيجة").slice(0, 100)}${duration}\n${item.url}`;
  }).join("\n")}`;
}

export function parseLukaMediaRequest(text) {
  const value = String(text || "").replace(/@\d+/g, " ").trim();
  if (!value || !REQUEST_PATTERN.test(value) || !MEDIA_PATTERN.test(value)) return null;
  const kind = requestKind(value);
  if (!kind) return null;
  const url = extractUrl(value);
  const countMatch = kind === "image" ? value.match(/([0-9٠-٩]{1,2})\s*(?:صور|صورة|صوره|images?)/iu) : null;
  const count = kind === "image"
    ? Math.max(1, Math.min(MAX_IMAGES_PER_REQUEST, Number(westernDigits(countMatch?.[1] || "2")) || 2))
    : 1;
  const source = /(?:youtube|يوتيوب)/iu.test(value) ? "youtube" :
    /(?:pinterest|بنترست|بينترست)/iu.test(value) ? "pinterest" : "auto";
  return {
    kind,
    query: cleanQuery(value),
    count,
    source,
    url,
    linkOnly: /(?:رابط|الرابط|لينك|link|url)/iu.test(value),
  };
}

async function searchForRequest(engine, request) {
  return engine.search({
    query: request.query,
    source: request.source,
    mediaType: request.kind,
    limit: request.kind === "image" ? request.count : 5,
  });
}

async function sendOfficialLinks({ request, m, conn, engine }) {
  if (request.url) {
    await conn.sendMessage(m.chat, { text: `هذا رابط المصدر الذي طلبته:\n${request.url}` }, { quoted: m });
    return { status: "link", url: request.url };
  }
  const results = await searchForRequest(engine, request);
  if (!results.length) throw new Error("لم أعثر على روابط مناسبة.");
  const links = results.slice(0, 3).map((item, index) => `${index + 1}. ${String(item.title || "نتيجة").slice(0, 120)}\n${item.url}`).join("\n");
  await conn.sendMessage(m.chat, { text: `روابط النتائج المتاحة:\n${links}` }, { quoted: m });
  return { status: "links", results: results.slice(0, 3) };
}

export async function sendLukaMediaRequest({ request, m, conn, pinterestSearch, engine: suppliedEngine, engineOptions }) {
  if (!request?.query && !request?.url) {
    const prompt = request?.kind === "image"
      ? "ما موضوع الصورة التي تريدها؟"
      : request?.kind === "video"
        ? "ما اسم الفيديو الذي تريده؟"
        : request?.kind === "audio"
          ? "ما اسم الأغنية أو المقطع الصوتي؟"
          : "ما اسم الملف أو موضوع المستند؟";
    await conn.sendMessage(m.chat, { text: prompt }, { quoted: m });
    return { status: "need_query" };
  }
  if (request.linkOnly && request.url) return sendOfficialLinks({ request, m, conn });
  const engine = await engineFor({ m, conn, pinterestSearch, engine: suppliedEngine, engineOptions });
  if (request.linkOnly) return sendOfficialLinks({ request, m, conn, engine });

  const label = mediaLabel(request.kind);
  await conn.sendMessage(m.chat, { text: `⏳ أبحث عن ${label} وأتحقق من الملف قبل إرساله...` }, { quoted: m });

  if (request.kind === "image" && !request.url) {
    const results = await searchForRequest(engine, request);
    if (!results.length) throw new Error("لم أجد صورًا مناسبة؛ جرّب وصفًا آخر.");
    const sent = [];
    for (const [index, item] of results.slice(0, request.count).entries()) {
      try {
        const result = await engine.retrieve({
          chatId: m.chat,
          url: item.url,
          mediaType: "image",
          caption: `🖼️ ${String(item.title || request.query).slice(0, 160)} (${index + 1}/${Math.min(request.count, results.length)})`,
        });
        if (result.status === "sent") sent.push(result);
      } catch (error) {
        if (!sent.length) throw error;
        console.warn("[LUKA MEDIA IMAGE] Skipped invalid image result:", String(error?.message || error));
      }
    }
    if (!sent.length) throw new Error("لم أتمكن من إرسال صورة متحققة.");
    return { status: "sent", count: sent.length };
  }

  try {
    const result = await engine.retrieve({
      chatId: m.chat,
      url: request.url || undefined,
      query: request.query,
      source: request.source,
      mediaType: request.kind,
      caption: request.kind === "video" ? `🎬 ${request.query || "فيديو"}` : "",
    });
    if (result.status === "choices") {
      saveChoices(m, request, result.results);
      await conn.sendMessage(m.chat, { text: formatChoices(result.results) }, { quoted: m });
      return result;
    }
    return result;
  } catch (error) {
    const sourceUrl = request.url;
    if (sourceUrl) {
      const reason = String(error?.message || "تعذر تنزيل الملف").slice(0, 240);
      await conn.sendMessage(m.chat, { text: `تعذر جلب الملف نفسه (${reason}). هذا رابط المصدر:\n${sourceUrl}` }, { quoted: m });
      return { status: "link", url: sourceUrl, reason };
    }
    throw error;
  }
}

export async function handleLukaMediaChoice({ text, m, conn, pinterestSearch, engine, engineOptions }) {
  const key = choiceKey(m);
  if (!key) return false;
  const pending = pendingChoices.get(key);
  if (!pending) return false;
  if (pending.expiresAt <= Date.now()) {
    pendingChoices.delete(key);
    return false;
  }
  const numberText = westernDigits(String(text || "").trim());
  if (!/^\d{1,2}$/.test(numberText)) return false;
  const index = Number(numberText) - 1;
  if (index < 0 || index >= pending.results.length) {
    await conn.sendMessage(m.chat, { text: `اختر رقمًا من 1 إلى ${pending.results.length}.` }, { quoted: m });
    return true;
  }
  pendingChoices.delete(key);
  const selected = pending.results[index];
  await sendLukaMediaRequest({
    request: { ...pending.request, query: selected.title || pending.request.query, url: selected.url, linkOnly: false, source: selected.source || pending.request.source },
    m, conn, pinterestSearch, engine, engineOptions,
  });
  return true;
}

export function clearPendingLukaMediaChoices() { pendingChoices.clear(); }
