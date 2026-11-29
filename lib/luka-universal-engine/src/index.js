import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { YouTubeProvider } from "./providers/youtube.js";
import { WebSearchProvider } from "./providers/web.js";
import { DirectFileProvider } from "./providers/direct.js";
import { ensureDir, getEnvInt, randomId, safeName, run } from "./utils.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"]);

function isYoutubeUrl(value) {
  try { return YOUTUBE_HOSTS.has(new URL(value).hostname.toLowerCase()); }
  catch { return false; }
}

function mediaKind(mime) {
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("image/")) return "image";
  return "document";
}

export class LukaUniversalMediaEngine {
  constructor({
    sendMedia,
    imageSearch,
    logger = console,
    tempDir,
    maxBytes,
    timeoutMs,
    allowedDownloadHosts,
    ytdlp = process.env.YTDLP_BIN || process.env.YTDLP_PATH || "yt-dlp",
    ffmpeg = process.env.FFMPEG_BIN || "ffmpeg",
    youtubeProvider,
    webProvider,
    directProvider,
  } = {}) {
    if (typeof sendMedia !== "function") throw new TypeError("sendMedia callback is required.");
    this.sendMedia = sendMedia;
    this.imageSearch = imageSearch;
    this.logger = logger;
    this.ffmpeg = ffmpeg;
    this.maxBytes = maxBytes || getEnvInt("LUKA_MEDIA_MAX_MB", 64, 1, 512) * 1024 * 1024;
    this.timeoutMs = timeoutMs || getEnvInt("LUKA_MEDIA_TIMEOUT_MS", 180000, 10000, 900000);
    this.tempDir = path.resolve(tempDir || process.env.LUKA_TEMP_DIR || path.join(os.tmpdir(), "luka-media"));
    ensureDir(this.tempDir);
    this.youtube = youtubeProvider || new YouTubeProvider({ ytdlp, timeoutMs: this.timeoutMs, maxBytes: this.maxBytes });
    this.web = webProvider || new WebSearchProvider({ timeoutMs: this.timeoutMs });
    const configuredHosts = allowedDownloadHosts ??
      (process.env.LUKA_ALLOWED_DOWNLOAD_HOSTS || "").split(",").map(value => value.trim()).filter(Boolean);
    // Pinterest's public image CDN is the only built-in direct-download exception.
    this.direct = directProvider || new DirectFileProvider({
      maxBytes: this.maxBytes,
      timeoutMs: this.timeoutMs,
      allowedHosts: [...new Set(["pinimg.com", ...configuredHosts])],
    });
  }

  async search({ query, source = "auto", mediaType = "auto", limit = 5 } = {}) {
    const term = String(query || "").trim();
    if (!term) throw new Error("اكتب وصف المحتوى المطلوب.");
    if (term.length > 200) throw new Error("عبارة البحث طويلة؛ اختصرها إلى 200 حرف أو أقل.");
    const count = Math.max(1, Math.min(10, Number(limit) || 5));
    let selectedSource = source;
    if (selectedSource === "auto") {
      selectedSource = mediaType === "image" ? "pinterest" :
        (mediaType === "audio" || mediaType === "video") ? "youtube" : "web";
    }
    if (selectedSource === "youtube") return this.youtube.search(term, count);
    if (selectedSource === "web") return this.web.search(term, count);
    if (selectedSource === "pinterest" || selectedSource === "images") {
      if (typeof this.imageSearch !== "function") throw new Error("بحث الصور غير متاح حاليًا.");
      const items = await this.imageSearch(term, count);
      return (Array.isArray(items) ? items : []).filter(item => item?.image_large_url)
        .slice(0, count).map((item, index) => ({
          title: String(item.title || `صورة ${index + 1}`).slice(0, 180),
          url: item.image_large_url,
          source: "pinterest",
        }));
    }
    throw new Error(`مصدر البحث غير مدعوم: ${selectedSource}`);
  }

  async retrieve({ chatId, query, source = "auto", mediaType = "auto", url, caption = "" } = {}) {
    if (typeof chatId !== "string" || !chatId.trim()) throw new Error("chatId موثوق مطلوب.");
    const id = randomId();
    const workDir = path.join(this.tempDir, id);
    ensureDir(workDir);
    let media;
    try {
      let selectedUrl = String(url || "").trim();
      let selectedSource = source;
      if (!selectedUrl) {
        const results = await this.search({ query, source, mediaType, limit: 5 });
        if (!results.length) throw new Error("لم أعثر على نتائج مناسبة.");
        if (results.length > 1) {
          return {
            status: "choices",
            results: results.slice(0, 5).map(({ title, url: resultUrl, source: resultSource, duration, channel }) => ({
              title, url: resultUrl, source: resultSource, duration, channel,
            })),
          };
        }
        selectedUrl = results[0].url;
        selectedSource = results[0].source || source;
      }

      if (isYoutubeUrl(selectedUrl)) {
        media = await this.youtube.fetchMedia(selectedUrl, {
          kind: mediaType === "audio" ? "audio" : "video",
          outputDir: workDir,
        });
      } else {
        media = await this.direct.fetch(selectedUrl, workDir);
      }
      if (!media?.filePath || !media?.mime || !Number.isFinite(media.size) || media.size <= 0) {
        throw new Error("المصدر لم ينتج ملف وسائط صالحًا.");
      }
      if (media.size > this.maxBytes) throw new Error("الملف يتجاوز حد الإرسال المضبوط.");
      const kind = mediaKind(media.mime);
      const delivery = await this.sendMedia({
        chatId,
        filePath: media.filePath,
        mime: media.mime,
        fileName: safeName(media.fileName || path.basename(media.filePath)),
        caption: String(caption || "").slice(0, 1000),
        kind,
        source: selectedSource,
      });
      return { status: "sent", kind, fileName: media.fileName, size: media.size, delivery };
    } catch (error) {
      this.logger.error?.("[LUKA MEDIA ENGINE]", String(error?.message || error));
      throw error;
    } finally {
      // Baileys delivery is awaited before deleting the temporary task directory.
      await fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async healthCheck() {
    const checks = {};
    try { await run(this.youtube.ytdlp, ["--version"], { timeout: 10000, maxOutput: 20000 }); checks["yt-dlp"] = true; }
    catch { checks["yt-dlp"] = false; }
    try { await run(this.ffmpeg, ["-version"], { timeout: 10000, maxOutput: 20000 }); checks.ffmpeg = true; }
    catch { checks.ffmpeg = false; }
    return { ok: checks["yt-dlp"], checks, maxBytes: this.maxBytes, tempDir: this.tempDir };
  }
}

export default LukaUniversalMediaEngine;
