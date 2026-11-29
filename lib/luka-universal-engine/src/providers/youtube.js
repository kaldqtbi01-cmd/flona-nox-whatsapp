import path from "node:path";
import fs from "node:fs";
import { existsSync } from "node:fs";
import ffmpegPath from "ffmpeg-static";
import { run, safeName } from "../utils.js";
import { ensureYtDlp } from "../../../yt-dlp.js";

const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"]);

function validateYoutubeUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error("رابط YouTube غير صالح."); }
  if (url.protocol !== "https:" || !YOUTUBE_HOSTS.has(url.hostname.toLowerCase()) || url.username || url.password) {
    throw new Error("يسمح بروابط YouTube العامة فقط.");
  }
  url.hash = "";
  return url.toString();
}

export class YouTubeProvider {
  constructor({ ytdlp = process.env.YTDLP_BIN || process.env.YTDLP_PATH || "yt-dlp",
    resolveBinary,
    ffmpeg = process.env.FFMPEG_BIN || ffmpegPath || "ffmpeg",
    timeoutMs = 180000, maxBytes = 64 * 1024 * 1024 } = {}) {
    this.ytdlp = ytdlp;
    this.resolveBinary = resolveBinary || (async () => {
      if (process.env.YTDLP_BIN) return process.env.YTDLP_BIN;
      if (ytdlp !== "yt-dlp" && existsSync(ytdlp)) return ytdlp;
      return ensureYtDlp({ allowDownload: true });
    });
    this.ffmpeg = ffmpeg;
    this.timeoutMs = timeoutMs;
    this.maxBytes = maxBytes;
  }

  async search(query, limit = 5) {
    const term = String(query || "").trim();
    if (!term) throw new Error("اكتب عبارة البحث أولاً.");
    if (term.length > 200) throw new Error("عبارة البحث طويلة جدًا.");
    const binary = await this.resolveBinary();
    const count = Math.min(10, Math.max(1, Number(limit) || 5));
    const { stdout } = await run(binary, [
      "--js-runtimes", "node", "--skip-download", `ytsearch${count}:${term}`, "--dump-single-json",
      "--flat-playlist", "--no-warnings", "--no-progress", "--ignore-errors", "--no-playlist",
    ], { timeoutMs: this.timeoutMs, maxOutput: 4_000_000 });
    let data;
    try { data = JSON.parse(stdout); } catch { throw new Error("تعذر تحليل نتائج YouTube."); }
    const entries = Array.isArray(data.entries) ? data.entries : [data];
    return entries.filter(Boolean).map(entry => {
      const id = String(entry.id || "");
      const raw = String(entry.webpage_url || entry.original_url || entry.url || "");
      let url = /^https:\/\//i.test(raw) ? raw : "";
      if (!url && /^[\w-]{11}$/.test(id)) url = `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
      try { url = validateYoutubeUrl(url); } catch { return null; }
      return {
        id,
        title: String(entry.title || "بدون عنوان").slice(0, 180),
        channel: String(entry.channel || entry.uploader || "").slice(0, 120),
        duration: Number.isFinite(Number(entry.duration)) ? Number(entry.duration) : null,
        thumbnail: entry.thumbnail || null,
        url,
        source: "youtube",
      };
    }).filter(Boolean).slice(0, count);
  }

  async fetchMedia(videoUrl, { kind = "video", outputDir, onProgress } = {}) {
    const url = validateYoutubeUrl(videoUrl);
    if (!outputDir) throw new Error("مجلد المهمة غير محدد.");
    fs.mkdirSync(outputDir, { recursive: true, mode: 0o700 });
    const binary = await this.resolveBinary();
    const template = path.join(outputDir, `${Date.now()}-%(id)s.%(ext)s`);
    const args = ["--js-runtimes", "node", "--no-warnings", "--no-progress", "--no-playlist", "--restrict-filenames", "--socket-timeout", "30",
      "--retries", "1", "--max-filesize", `${Math.floor(this.maxBytes / 1024 / 1024)}M`, "--no-part", "-o", template];
    if (this.ffmpeg) args.push("--ffmpeg-location", this.ffmpeg);
    if (kind === "audio") args.push("-f", "bestaudio/best", "-x", "--audio-format", "mp3");
    else args.push("-f", "bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/best", "--merge-output-format", "mp4");
    // No cookies, authentication, DRM workarounds, or subscription circumvention are used.
    args.push(url);
    onProgress?.({ stage: "downloading" });
    await run(binary, args, { timeoutMs: this.timeoutMs, maxOutput: 1_000_000 });
    const files = fs.readdirSync(outputDir).map(name => path.join(outputDir, name))
      .filter(file => fs.statSync(file).isFile() && !file.endsWith(".part"));
    if (!files.length) throw new Error("لم ينتج المصدر ملفًا قابلاً للإرسال.");
    const filePath = files.sort((left, right) => fs.statSync(right).mtimeMs - fs.statSync(left).mtimeMs)[0];
    const info = fs.statSync(filePath);
    if (!info.size || info.size > this.maxBytes) {
      fs.rmSync(filePath, { force: true });
      throw new Error("حجم الملف غير مقبول للإرسال.");
    }
    const extension = path.extname(filePath).toLowerCase();
    const mime = kind === "audio" ? "audio/mpeg" : extension === ".webm" ? "video/webm" : "video/mp4";
    return { filePath, mime, size: info.size, fileName: safeName(path.basename(filePath)) };
  }
}
