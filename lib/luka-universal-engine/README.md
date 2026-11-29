# LUKA Universal Media Engine

Standalone Node.js module intended for integration into an existing LUKA AI / Baileys WhatsApp bot. It does **not** connect to WhatsApp itself and does **not** modify any bot repository. The host application injects a `sendMedia` callback that uses its existing Baileys socket.

## Capabilities

- YouTube search via `yt-dlp` and media retrieval for sources/content the operator is authorized to download.
- Web search through Brave Search or Tavily (API key optional; required for web search).
- Direct public media/PDF downloads with MIME, size, and basic SSRF checks.
- Audio/video/image/document delivery through the host's existing Baileys integration.
- Per-task temporary directories and cleanup.
- Explicit `choices` response when search results are ambiguous.

## Requirements

- Node.js 20+
- `yt-dlp` installed and available in PATH
- FFmpeg/FFprobe recommended for media compatibility and inspection
- Optional Brave Search API key or Tavily API key for web search

Install `yt-dlp` and FFmpeg using the operating system's trusted package manager. Do not configure cookies, DRM bypasses, or account/subscription circumvention. Respect copyright, platform terms, and permissions. If download is not permitted, send the official viewing link instead.

## Quick start

```js
import LukaUniversalMediaEngine from "./lib/luka-universal-engine/src/index.js";

const lukaMedia = new LukaUniversalMediaEngine({
  // This callback must be adapted to the actual Baileys version in FLONA.
  sendMedia: async ({ chatId, filePath, mime, fileName, caption, kind }) => {
    const message = kind === "video"
      ? { video: { url: filePath }, mimetype: mime, caption }
      : kind === "image"
      ? { image: { url: filePath }, mimetype: mime, caption }
      : kind === "audio"
      ? { audio: { url: filePath }, mimetype: mime, fileName, ptt: false }
      : { document: { url: filePath }, mimetype: mime, fileName, caption };

    return sock.sendMessage(chatId, message);
  }
});

// Search YouTube
const results = await lukaMedia.search({ query: "موضوع الفيديو", source: "youtube" });

// Retrieve a selected result and send it as a WhatsApp video
const sent = await lukaMedia.retrieve({
  chatId: "1234567890@s.whatsapp.net",
  url: results[0].url,
  mediaType: "video",
  caption: "تم جلب الفيديو"
});
```

**Important:** `sock` above is a placeholder for FLONA's already-authenticated Baileys socket. Do not create a second WhatsApp connection. Confirm the exact message shape and media limits against the installed Baileys fork before integration.

## LUKA tool contract

Expose a tool to the LUKA agent with an input schema similar to:

```json
{
  "type": "object",
  "properties": {
    "action": { "type": "string", "enum": ["search", "retrieve"] },
    "query": { "type": "string" },
    "source": { "type": "string", "enum": ["auto", "youtube", "web"] },
    "mediaType": { "type": "string", "enum": ["auto", "video", "audio", "image", "document"] },
    "url": { "type": "string" },
    "chatId": { "type": "string" }
  },
  "required": ["action", "chatId"]
}
```

The LUKA tool handler should:
1. Call `search()` when action is `search`.
2. Present a short list and ask the user to choose if results are ambiguous.
3. Call `retrieve()` with the chosen result URL when action is `retrieve`.
4. Report success only when `retrieve()` returns `status: "sent"`.
5. If a provider cannot legally or technically provide the file, return the official source URL rather than claiming a download.

## Integration notes for Manus

Give Manus this folder and ask it to:
- Inspect the current FLONA repository and the real LUKA AI tool/function architecture.
- Place this module in the appropriate location without replacing existing files.
- Adapt only the `sendMedia` callback to the actual installed Baileys fork and existing socket.
- Register a LUKA tool with the contract above.
- Ensure the tool receives the current chat ID from the trusted message context, never from untrusted model-generated arguments.
- Preserve all plugins, auth/session files, configuration, and existing AI providers.
- Add dependency checks and tests.
- Do not claim support for downloading arbitrary websites: web search results are pages, not necessarily direct media files.
- Do not use cookies, DRM circumvention, paywall bypass, or subscription bypass.

## Security notes

Direct downloads are disabled for arbitrary hosts unless `LUKA_ALLOWED_DOWNLOAD_HOSTS` is configured. The downloader rejects local/private network targets, non-HTTP(S) URLs, unexpected MIME types, and oversized files. For production use, also enforce egress firewall rules and revalidate every redirect target if redirect support is ever added.
