import path from "node:path";
import { downloadHttpFile, extFromMime, safeName } from "../utils.js";

export class DirectFileProvider {
  constructor({ maxBytes, timeoutMs, allowedHosts = [] }) {
    this.maxBytes = maxBytes; this.timeoutMs = timeoutMs; this.allowedHosts = allowedHosts;
  }
  async fetch(url, outputDir) {
    const target = path.join(outputDir, `${Date.now()}-${Math.random().toString(16).slice(2)}`);
    const meta = await downloadHttpFile(url, target, {
      maxBytes: this.maxBytes, timeoutMs: this.timeoutMs, allowedHosts: this.allowedHosts
    });
    const ext = extFromMime(meta.mime);
    const finalPath = `${target}${ext}`;
    const fs = await import("node:fs/promises");
    await fs.rename(target, finalPath);
    return { filePath: finalPath, mime: meta.mime, size: meta.size,
      fileName: safeName(path.basename(finalPath)) };
  }
}
