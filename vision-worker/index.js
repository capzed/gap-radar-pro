const MODEL = "gemini-3.8-flash";
const ALLOWED_ORIGIN = "https://capzed.github.io";
const requestBuckets = new Map();
const cors = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
  "Vary": "Origin"
};
function reply(data, status=200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}
function cleanPrice(value) {
  if (value === null || value === undefined || value === "") return null;
  const s = String(value).replace(/,/g, "").trim();
  return /^\d+(?:\.\d+)?$/.test(s) ? s : null;
}
export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    if (origin !== ALLOWED_ORIGIN) return new Response("Forbidden origin", { status: 403 });
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "POST") return reply({ error: "Method not allowed" }, 405);
    const clientIp = request.headers.get("CF-Connecting-IP") || "unknown";
    const now = Date.now();
    const bucket = requestBuckets.get(clientIp) || { start: now, count: 0 };
    if (now - bucket.start > 60_000) { bucket.start = now; bucket.count = 0; }
    bucket.count++;
    requestBuckets.set(clientIp, bucket);
    if (bucket.count > 10) return reply({ error: "Rate limit reached (10 image analyses per minute). Please wait and retry." }, 429);
    if (requestBuckets.size > 5000) requestBuckets.clear();
    if (!env.GEMINI_API_KEY) return reply({ error: "AI service is not configured: missing GEMINI_API_KEY secret" }, 503);
    try {
      const body = await request.json();
      let mimeType = String(body.mimeType || "");
      let imageBase64 = String(body.imageBase64 || "");
      if (body.chartUrl) {
        let chart;
        try { chart = new URL(String(body.chartUrl)); } catch { return reply({ error: "Invalid chart URL" }, 400); }
        if (chart.protocol !== "https:" || !["thefreechart.com", "www.thefreechart.com"].includes(chart.hostname)) return reply({ error: "Only public HTTPS TheFreeChart share links are supported" }, 400);
        const page = await fetch(chart.href, { headers: { "User-Agent": "Mozilla/5.0 (compatible; LeveL-Radar-PRO/1.0)", "Accept": "text/html" }, redirect: "follow" });
        if (!page.ok) return reply({ error: "TheFreeChart page could not be opened (HTTP " + page.status + "). Try uploading a screenshot instead." }, 502);
        const html = await page.text();
        const meta = html.match(/<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]+content=["']([^"']+)["']/i) || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:image|twitter:image)["']/i);
        if (!meta || !meta[1]) return reply({ error: "The shared page did not expose a preview image. The chart may be rendered dynamically; please upload a screenshot for now." }, 422);
        const imageUrl = new URL(meta[1].replace(/&amp;/g, "&"), chart.href);
        if (imageUrl.protocol !== "https:" || !["thefreechart.com", "www.thefreechart.com"].includes(imageUrl.hostname)) return reply({ error: "The chart preview image is hosted outside the supported TheFreeChart domain. Please upload a screenshot." }, 422);
        const imageResponse = await fetch(imageUrl.href, { headers: { "User-Agent": "Mozilla/5.0", "Accept": "image/avif,image/webp,image/png,image/jpeg" } });
        if (!imageResponse.ok) return reply({ error: "Could not download the chart preview image. Please upload a screenshot." }, 502);
        const contentType = (imageResponse.headers.get("Content-Type") || "").split(";")[0].toLowerCase();
        if (!["image/png", "image/jpeg", "image/webp"].includes(contentType)) return reply({ error: "The shared chart preview is not a supported image. Please upload a screenshot." }, 422);
        const bytes = new Uint8Array(await imageResponse.arrayBuffer());
        if (!bytes.length || bytes.length > 8 * 1024 * 1024) return reply({ error: "The chart preview image is empty or larger than 8 MB." }, 413);
        let binary = "";
        for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        imageBase64 = btoa(binary);
        mimeType = contentType;
      }
      if (!["image/png", "image/jpeg", "image/webp"].includes(mimeType)) return reply({ error: "Upload a PNG, JPEG or WEBP image, or provide a supported TheFreeChart share link." }, 400);
      if (!imageBase64 || imageBase64.length > 11_200_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(imageBase64)) return reply({ error: "Invalid image payload or image exceeds 8 MB" }, 413);
      const prompt = `You are a precise trading-chart visual data extractor. Inspect the attached screenshot itself; do not use OCR assumptions or infer missing prices.
Return ONLY valid JSON with this exact shape:
{
  "symbol": "BTCUSDT or null",
  "direction": "LONG or SHORT or null",
  "timeframe": "5m or null",
  "take_profits": {"TP1": "decimal string or null", "TP2": "decimal string or null", "TP3": "decimal string or null", "TP4": "decimal string or null", "TP5": "decimal string or null"},
  "stop_loss": "decimal string or null",
  "uncertain_fields": []
}
Rules:
- First locate the price scale and the RIGHT EDGE of the chart. The TP/SL tags are usually attached to the right edge; inspect that area carefully.
- Analyze the screenshot in two passes: (1) identify each TP/SL horizontal line and its label (TP1, TP2, etc.); (2) inspect the far-right price-scale tags and match by the exact vertical height of the corresponding line.
- A TP label is yellow text on the chart. Its price is the dark number inside a yellow rounded rectangle at the right price scale. The label and its price tag must be on the SAME horizontal line. Match by vertical center, not by nearest numerical value or reading order.
- IMPORTANT: A yellow price rectangle that is vertically offset from every TP label/line is NOT a TP. Do not assign it to the closest TP just because it is nearby. In particular, if a separate current-price marker overlaps a TP row, do not read the current-price marker as the TP price.
- For each TP1–TP5, return the price only when the corresponding yellow rectangle is clearly on the same horizontal row. Preserve the exact TP number. Never renumber tags top-to-bottom.
- If a TP label/line is visible but its price rectangle is hidden by a red current-price marker, overlapping tag, clipped edge, or unreadable digits, return null for that TP and add its label to uncertain_fields. Do not substitute another nearby yellow price tag.
- The SL price is the dark number inside the dark-red/red stop-loss price rectangle on the same horizontal row as the red SL line. Do not read the current-price marker as SL.
- Symbol: read the chart's visible market/symbol heading. Direction: use an explicit LONG/SHORT label if present. If absent, infer direction ONLY from a clearly drawn risk/reward position tool: green target zone above the entry divider with red stop zone below means LONG; green target zone below and red stop zone above means SHORT. Otherwise null.
- Transcribe every visible digit and decimal point exactly, preserving formatting. Do not calculate, estimate, round, normalize, or invent any value.
- Entry is intentionally manual; do not extract or return an entry.
- Ignore axis tick labels, candle prices, indicator values, and unrelated price-scale tags not aligned with a TP/SL line.`;
      const modelsToTry = [MODEL, "gemini-3.5-flash-lite"];
      let upstream = null;
      let data = {};
      let lastError = "";
      for (const model of modelsToTry) {
        const endpoint = "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent?key=" + encodeURIComponent(env.GEMINI_API_KEY);
        try {
          upstream = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: mimeType, data: imageBase64 } }] }],
              generationConfig: { temperature: 0, responseMimeType: "application/json", maxOutputTokens: 1200 }
            })
          });
          data = await upstream.json().catch(() => ({}));
          if (upstream.ok) break;
          lastError = (data.error && data.error.message) || ("Gemini API error " + upstream.status);
          if (![429, 500, 502, 503, 504].includes(upstream.status)) break;
        } catch (err) {
          lastError = err?.message || "Gemini network error";
        }
      }
      if (!upstream || !upstream.ok) {
        const status = upstream?.status === 429 ? 429 : 502;
        const message = lastError || "Gemini vision models are temporarily unavailable. Please retry shortly.";
        return reply({ error: "All vision models are temporarily unavailable: " + message }, status);
      }
      const raw = data.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("") || "";
      let parsed;
      try { parsed = JSON.parse(raw.replace(/^```json\s*/i, "").replace(/\s*```$/, "")); }
      catch { return reply({ error: "AI returned unreadable structured data. Please retry or enter levels manually." }, 502); }
      const result = {
        symbol: typeof parsed.symbol === "string" && /^[A-Z0-9]{2,15}USDT(?:\.P)?$/i.test(parsed.symbol.trim()) ? parsed.symbol.toUpperCase().replace(".P", "") : null,
        direction: ["LONG", "SHORT"].includes(String(parsed.direction || "").toUpperCase()) ? String(parsed.direction).toUpperCase() : null,
        timeframe: typeof parsed.timeframe === "string" && parsed.timeframe.length <= 8 ? parsed.timeframe : null,
        take_profits: {},
        stop_loss: cleanPrice(parsed.stop_loss),
        uncertain_fields: Array.isArray(parsed.uncertain_fields) ? parsed.uncertain_fields.filter(x => typeof x === "string").slice(0, 10) : []
      };
      for (let i = 1; i <= 5; i++) result.take_profits["TP" + i] = cleanPrice(parsed.take_profits?.["TP" + i]);
      return reply({ result });
    } catch (error) {
      return reply({ error: error?.message || "Unexpected AI service error" }, 500);
    }
  }
};