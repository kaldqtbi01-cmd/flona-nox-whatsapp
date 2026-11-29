import fs from "node:fs";
import { spawn } from "node:child_process";
import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import crypto from "node:crypto";

export function safeName(value = "media") {
  return String(value).normalize("NFKC")
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
    .replace(/\s+/g, " ").trim().slice(0, 100) || "media";
}
export function randomId() { return crypto.randomBytes(12).toString("hex"); }
export function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); }

export function run(command, args, { timeout = 180000, timeoutMs = timeout, cwd, maxOutput = 2_000_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let stdout = "", stderr = "", settled = false;
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      error ? reject(error) : resolve(result);
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(new Error(`${command} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    child.stdout.on("data", chunk => {
      stdout += chunk.toString();
      if (stdout.length > maxOutput) {
        child.kill("SIGKILL");
        finish(new Error(`${command} output exceeded the configured limit`));
      }
    });
    child.stderr.on("data", chunk => { stderr = (stderr + chunk.toString()).slice(-maxOutput); });
    child.once("error", error => finish(error));
    child.once("close", code => code === 0
      ? finish(null, { stdout, stderr })
      : finish(new Error(`${command} exited ${code}: ${stderr.slice(-4000)}`)));
  });
}

function isNonPublicIPv4(address) {
  const octets = address.split(".").map(Number);
  if (octets.length !== 4 || octets.some(value => !Number.isInteger(value) || value < 0 || value > 255)) return true;
  const [a, b, c] = octets;
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113);
}

function isNonPublicIPv6(address) {
  const value = address.toLowerCase().split("%")[0];
  if (value.startsWith("::ffff:")) {
    const mapped = value.slice("::ffff:".length);
    if (net.isIPv4(mapped)) return isNonPublicIPv4(mapped);
    return true;
  }
  // Accept only global-unicast 2000::/3, excluding special-use/transition ranges.
  return !/^[23]/.test(value) || value.startsWith("2001:db8:") ||
    value.startsWith("2002:") || value.startsWith("64:ff9b:");
}

function normalizeHost(value) {
  return String(value || "").toLowerCase().replace(/^\[|\]$/g, "").replace(/^\*\./, "").replace(/\.$/, "");
}
function hostAllowed(host, allowedHosts) {
  return allowedHosts.some(entry => {
    const allowed = normalizeHost(entry);
    return allowed && (host === allowed || host.endsWith(`.${allowed}`));
  });
}

async function resolvePinnedPublicAddress(url, allowedHosts) {
  const host = normalizeHost(url.hostname);
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
    throw new Error("الوصول إلى النطاقات المحلية غير مسموح.");
  }
  if (!allowedHosts.length || !hostAllowed(host, allowedHosts)) {
    throw new Error("هذا النطاق غير موجود في قائمة التنزيل المسموحة.");
  }
  const family = net.isIP(host);
  if (family === 4) {
    if (isNonPublicIPv4(host)) throw new Error("الوصول إلى IP داخلي أو محجوز غير مسموح.");
    return { address: host, family };
  }
  if (family === 6) {
    if (isNonPublicIPv6(host)) throw new Error("الوصول إلى IP داخلي أو محجوز غير مسموح.");
    return { address: host, family };
  }
  const records = await dns.lookup(host, { all: true, verbatim: true });
  if (!records.length || records.some(record =>
    (record.family === 4 && isNonPublicIPv4(record.address)) ||
    (record.family === 6 && isNonPublicIPv6(record.address)))) {
    throw new Error("النطاق يحل إلى عنوان داخلي أو غير عام.");
  }
  return records[0];
}

export async function validatePublicHttpUrl(input, allowedHosts = []) {
  let url;
  try { url = new URL(input); } catch { throw new Error("الرابط غير صالح."); }
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("يسمح بروابط HTTP وHTTPS فقط.");
  if (url.username || url.password) throw new Error("الروابط التي تحتوي بيانات دخول مرفوضة.");
  url.hash = "";
  await resolvePinnedPublicAddress(url, allowedHosts);
  return url;
}

export function getEnvInt(name, fallback, min, max) {
  const value = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

export function extFromMime(mime = "") {
  const normalized = mime.toLowerCase().split(";")[0].trim();
  const map = {
    "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif",
    "video/mp4": ".mp4", "video/webm": ".webm", "video/quicktime": ".mov",
    "audio/mpeg": ".mp3", "audio/mp4": ".m4a", "audio/aac": ".aac",
    "audio/ogg": ".ogg", "audio/wav": ".wav", "audio/webm": ".webm",
    "application/pdf": ".pdf",
  };
  return map[normalized] || "";
}
export function isAllowedMediaMime(mime = "") {
  return /^(image\/(jpeg|png|webp|gif)|video\/(mp4|webm|quicktime)|audio\/(mpeg|mp4|aac|ogg|wav|webm)|application\/pdf)$/i
    .test(mime.split(";")[0].trim());
}

function sniffMediaMime(buffer, declaredMime) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (buffer.length >= 6 && ["GIF87a", "GIF89a"].includes(buffer.toString("ascii", 0, 6))) return "image/gif";
  if (buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (buffer.length >= 5 && buffer.toString("ascii", 0, 5) === "%PDF-") return "application/pdf";
  if (buffer.length >= 12 && buffer.toString("ascii", 4, 8) === "ftyp") {
    return declaredMime.startsWith("audio/") ? "audio/mp4" : "video/mp4";
  }
  if (buffer.length >= 4 && buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) {
    return declaredMime.startsWith("audio/") ? "audio/webm" : "video/webm";
  }
  if (buffer.length >= 4 && buffer.toString("ascii", 0, 4) === "OggS") return "audio/ogg";
  if (buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WAVE") return "audio/wav";
  if (buffer.length >= 3 && buffer.toString("ascii", 0, 3) === "ID3") return "audio/mpeg";
  if (buffer.length >= 2 && buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0) return "audio/mpeg";
  if (buffer.length >= 2 && buffer[0] === 0xff && (buffer[1] & 0xf6) === 0xf0) return "audio/aac";
  return null;
}

function normalizeMime(value) {
  const mime = String(value || "").toLowerCase().split(";")[0].trim();
  if (["image/jpg", "image/pjpeg"].includes(mime)) return "image/jpeg";
  if (mime === "application/x-pdf") return "application/pdf";
  return mime;
}

function requestOnce(url, pinnedAddress, timeoutMs) {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === "https:" ? https : http;
    const host = normalizeHost(url.hostname);
    const options = {
      protocol: url.protocol,
      hostname: host,
      port: url.port || undefined,
      path: `${url.pathname}${url.search}`,
      method: "GET",
      headers: { "User-Agent": "LUKA-Media-Engine/1.0", Accept: "image/*,audio/*,video/*,application/pdf" },
      lookup: (_hostname, _options, callback) => callback(null, pinnedAddress.address, pinnedAddress.family),
    };
    if (url.protocol === "https:" && !net.isIP(host)) options.servername = host;
    const request = transport.request(options, resolve);
    request.setTimeout(timeoutMs, () => request.destroy(new Error("انتهت مهلة تنزيل الملف.")));
    request.once("error", reject);
    request.end();
  });
}

export async function downloadHttpFile(input, destination, { maxBytes, timeoutMs, allowedHosts = [], maxRedirects = 3 } = {}) {
  let url = await validatePublicHttpUrl(input, allowedHosts);
  let response;
  for (let redirects = 0; redirects <= maxRedirects; redirects += 1) {
    const address = await resolvePinnedPublicAddress(url, allowedHosts);
    response = await requestOnce(url, address, timeoutMs);
    if (![301, 302, 303, 307, 308].includes(response.statusCode)) break;
    const location = response.headers.location;
    response.resume();
    if (!location || redirects === maxRedirects) throw new Error("تعذر اتباع تحويل المصدر بأمان.");
    url = await validatePublicHttpUrl(new URL(location, url).toString(), allowedHosts);
  }

  const status = Number(response?.statusCode || 0);
  if (status < 200 || status >= 300) {
    response.resume();
    throw new Error(`فشل المصدر: HTTP ${status}`);
  }
  const declaredMime = normalizeMime(response.headers["content-type"]);
  if (!isAllowedMediaMime(declaredMime)) {
    response.resume();
    throw new Error(`نوع الملف غير مسموح: ${declaredMime || "unknown"}`);
  }
  const contentLength = Number(response.headers["content-length"] || 0);
  if (contentLength > maxBytes) {
    response.destroy();
    throw new Error("حجم الملف يتجاوز الحد المسموح.");
  }

  const output = fs.createWriteStream(destination, { flags: "wx", mode: 0o600 });
  const prefix = [];
  let prefixLength = 0;
  let total = 0;
  try {
    for await (const chunk of response) {
      total += chunk.length;
      if (total > maxBytes) throw new Error("حجم الملف تجاوز الحد المسموح أثناء التنزيل.");
      if (prefixLength < 8192) {
        const sample = chunk.subarray(0, 8192 - prefixLength);
        prefix.push(sample);
        prefixLength += sample.length;
      }
      if (!output.write(chunk)) await new Promise((resolve, reject) => {
        output.once("drain", resolve);
        output.once("error", reject);
      });
    }
    await new Promise((resolve, reject) => {
      output.once("error", reject);
      output.end(resolve);
    });
    if (!total) throw new Error("الملف فارغ.");
    const sniffedMime = sniffMediaMime(Buffer.concat(prefix), declaredMime);
    if (!sniffedMime || !isAllowedMediaMime(sniffedMime)) throw new Error("تعذر التحقق من نوع الملف الحقيقي.");
    const compatible = sniffedMime === declaredMime ||
      (declaredMime === "video/mp4" && sniffedMime === "audio/mp4") ||
      (declaredMime === "audio/mp4" && sniffedMime === "video/mp4") ||
      (declaredMime === "video/webm" && sniffedMime === "audio/webm") ||
      (declaredMime === "audio/webm" && sniffedMime === "video/webm");
    if (!compatible) throw new Error("نوع الملف الحقيقي لا يطابق نوع المحتوى المعلن.");
    return { mime: sniffedMime, size: total };
  } catch (error) {
    output.destroy();
    await fs.promises.rm(destination, { force: true }).catch(() => {});
    throw error;
  }
}
