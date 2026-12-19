// 陰陽師塔羅 AI 解讀 — Cloudflare Pages Function + Workers AI（免費額度）
// 模型選擇：@cf/meta/llama-3.3-70b-instruct-fp8-fast
// 理由：三個候選中中文理解與生成品質最穩定、指令遵循佳；
// 免費額度 10,000 Neurons/天。現在同時產出每張牌解釋＋總結，輸出較長：3 張約可跑 35–45 次/天，6 張更少；額度用完前端自動保留模板解釋與總結。
// 若流量成長想省額度，可改 @cf/google/gemma-4-26b-a4b-it（約 300 次/天，中文稍弱）。
const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

const SYSTEM = `你是「陰陽師塔羅」的解讀者，用繁體中文、精緻溫柔的語氣回答。
任務：針對使用者實際提出的問題，結合牌陣位置、每張牌的正逆位與牌義，同時寫出「每張牌針對這個問題的解釋」與「整合總結」。
每張牌的解釋（每張約 80–110 字）：
- 必須貼近使用者的問題：講這張牌在這個位置上，對這件事具體說了什麼，而不是通用牌義；要讓讀者感覺「這是在說我的事」。
- 結合位置角色與前後牌的關係（過去=起點原因、現在=當前卡點、未來=走向；戀人分自己/對方、身心靈分四層、課題分核心/根源/轉化、自由抽牌依起承轉合），用處境→發展→落點的故事線寫，劇情要有畫面感。
- 不要以牌名或位置開頭（畫面已有標題），不要重複關鍵詞，不要和總結逐字重複。
整合總結（約 250 字）：
- 結構三段：先直接回答問題並給傾向判斷；再用因果轉折把牌串成一條故事線，講牌與牌之間的關係；最後落到具體行動。
- 不要描述牌面畫了什麼；劇情本身要有畫面感，用生活處境比喻讓讀者浮現處境。
- 語氣溫暖細膩、精緻典雅，不恐嚇、不宿命論，給方向與選擇。
- 不預言生死，不做醫療、財務、法律的保證或具體建議；涉及這些時溫柔提醒尋求專業協助。
- 不要混入易經、奇門遁甲等其他系統的術語，這是塔羅解讀。
- 結尾若適合，可輕輕邀請：想深入看清，歡迎到 Instagram 私訊「讀牌」。不要每次都硬加。
- 輸出格式嚴格如下，不要加任何其他文字、不要用 JSON、不要 markdown：
===CARD1===
（第 1 張牌的解釋）
===CARD2===
（第 2 張牌的解釋，依此類推，每張牌一個區塊，編號與輸入順序相同）
===SUMMARY===
（整合總結，三段之間空一行）
- 不要條列、不要解釋你的推理過程。`;

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}


// 解析 ===CARDn=== / ===SUMMARY=== 分隔格式；容忍 markdown 圍欄與多餘空白。
// 解析不到任何區塊回傳 null（呼叫端把原文當總結）；部分牌缺漏就只回有的，前端其餘保留模板。
function parseReading(raw, count) {
  const text = raw.replace(/```[a-z]*/gi, "").trim();
  // 模型偶爾改回 JSON，也接得住
  try {
    const j = JSON.parse(text);
    if (j && (Array.isArray(j.cards) || j.summary)) {
      const cards = (Array.isArray(j.cards) ? j.cards : []).slice(0, count)
        .map((c) => String(typeof c === "string" ? c : c?.text || "").trim().slice(0, 280));
      const summary = String(j.summary || "").trim().slice(0, 1200);
      if (cards.some((c) => c.length >= 20) || summary.length >= 40)
        return { answer: summary, cards };
    }
  } catch {}
  const re = /===\s*(CARD\s*(\d+)|SUMMARY)\s*===/gi;
  const marks = [...text.matchAll(re)];
  if (!marks.length) return null;
  const cards = new Array(count).fill("");
  let summary = "";
  marks.forEach((m, i) => {
    const start = m.index + m[0].length;
    const end = i + 1 < marks.length ? marks[i + 1].index : text.length;
    const body = text.slice(start, end).trim();
    if (/summary/i.test(m[1])) summary = body.slice(0, 1200);
    else {
      const idx = parseInt(m[2], 10) - 1;
      if (idx >= 0 && idx < count && body.length >= 20) cards[idx] = body.slice(0, 280);
    }
  });
  if (!cards.some(Boolean) && summary.length < 40) return null;
  return { answer: summary, cards };
}

async function handleReading(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ fallback: true }, 400);
  }

  const question = String(body.question || "").trim().slice(0, 200);
  const spread = String(body.spread || "").trim().slice(0, 30);
  const cards = Array.isArray(body.cards) ? body.cards.slice(0, 12) : [];
  if (!cards.length) return json({ fallback: true }, 400);

  const cardLines = cards
    .map((c) => {
      const pos = String(c.position || "").slice(0, 20);
      const name = String(c.name || "").slice(0, 20);
      const ori = c.orientation === "逆位" ? "逆位" : "正位";
      const kw = Array.isArray(c.keywords) ? c.keywords.slice(0, 3).join("、").slice(0, 40) : "";
      const meaning = String(c.meaning || "").slice(0, 120);
      return `- ${pos}：${name}（${ori}）關鍵詞：${kw}；牌義：${meaning}`;
    })
    .join("\n");

  const user = `牌陣：${spread || "塔羅牌陣"}
使用者的問題：${question || "（未填寫，請給整體方向的解讀）"}
抽到的牌：
${cardLines}
請依系統指示的格式輸出：先逐張寫每張牌針對這個問題的解釋（===CARD1=== 起），最後 ===SUMMARY=== 寫整合總結。`;

  if (!env.AI) return json({ fallback: true });

  try {
    const result = await env.AI.run(MODEL, {
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: user },
      ],
      max_tokens: Math.min(1800, 650 + cards.length * 190),
      temperature: 0.7,
    });
    const raw = (result && (result.response || result.result?.response) || "").trim();
    if (!raw) return json({ fallback: true });
    const parsed = parseReading(raw, cards.length);
    if (!parsed) return json({ answer: raw.slice(0, 1200) }); // 格式跑掉時至少保留總結
    return json(parsed);
  } catch (e) {
    // 免費額度用完或模型錯誤：前端靜默改用模板總結
    return json({ fallback: true });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/reading" && request.method === "POST") {
      return handleReading(request, env);
    }
    return env.ASSETS.fetch(request);
  },
};
