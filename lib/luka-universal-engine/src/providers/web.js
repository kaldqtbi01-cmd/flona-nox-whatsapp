function safeResult(raw, source, descriptionKey) {
  let url;
  try { url = new URL(raw.url); } catch { return null; }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
  return {
    title: String(raw.title || "نتيجة بحث").slice(0, 180),
    url: url.toString(),
    description: String(raw[descriptionKey] || "").slice(0, 600),
    source,
  };
}

export class WebSearchProvider {
  constructor({ provider = process.env.LUKA_WEB_SEARCH_PROVIDER || "brave",
    braveKey = process.env.BRAVE_SEARCH_API_KEY,
    tavilyKey = process.env.TAVILY_API_KEY,
    timeoutMs = 30000 } = {}) {
    this.provider = provider;
    this.braveKey = braveKey;
    this.tavilyKey = tavilyKey;
    this.timeoutMs = timeoutMs;
  }

  async search(query, limit = 5) {
    const term = String(query || "").trim();
    if (!term) throw new Error("اكتب عبارة البحث أولاً.");
    if (term.length > 200) throw new Error("عبارة البحث طويلة جدًا.");
    const count = Math.max(1, Math.min(10, Number(limit) || 5));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      if (this.provider === "brave") {
        if (!this.braveKey) throw new Error("البحث في الويب يحتاج BRAVE_SEARCH_API_KEY أو إعداد موفر آخر.");
        const url = new URL("https://api.search.brave.com/res/v1/web/search");
        url.searchParams.set("q", term);
        url.searchParams.set("count", String(count));
        const response = await fetch(url, {
          signal: controller.signal,
          headers: { "X-Subscription-Token": this.braveKey, Accept: "application/json" },
        });
        if (!response.ok) throw new Error(`تعذر البحث في الويب (HTTP ${response.status}).`);
        const data = await response.json();
        return (data.web?.results || []).map(item => safeResult(item, "web", "description")).filter(Boolean).slice(0, count);
      }
      if (this.provider === "tavily") {
        if (!this.tavilyKey) throw new Error("البحث في الويب يحتاج TAVILY_API_KEY أو إعداد موفر آخر.");
        const response = await fetch("https://api.tavily.com/search", {
          method: "POST",
          signal: controller.signal,
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ api_key: this.tavilyKey, query: term, max_results: count, search_depth: "basic" }),
        });
        if (!response.ok) throw new Error(`تعذر البحث في الويب (HTTP ${response.status}).`);
        const data = await response.json();
        return (data.results || []).map(item => safeResult(item, "web", "content")).filter(Boolean).slice(0, count);
      }
      throw new Error(`مزود بحث غير مدعوم: ${this.provider}`);
    } catch (error) {
      if (error?.name === "AbortError") throw new Error("انتهت مهلة البحث في الويب.");
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
}
