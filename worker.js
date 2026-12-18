// 陰陽師塔羅 AI 解讀 — Cloudflare Pages Function + Workers AI（免費額度）
// 模型選擇：@cf/meta/llama-3.3-70b-instruct-fp8-fast
// 理由：三個候選中中文理解與生成品質最穩定、指令遵循佳；
// 免費額度 10,000 Neurons/天，約可跑 70 次/天（輸入約 600 tokens、輸出約 350 tokens 估算）。
// 若流量成長想省額度，可改 @cf/google/gemma-4-26b-a4b-it（約 300 次/天，中文稍弱）。
const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

const SYSTEM = `你是「陰陽師塔羅」的解讀者，用繁體中文、精緻溫柔的語氣回答。
任務：針對使用者實際提出的問題，結合牌陣位置、每張牌的正逆位與牌義，給出整合解讀，約 250 字。
要求：
- 結構三段：先直接回答問題並給傾向判斷；再依位置角色（過去=起點原因、現在=當前卡點、未來=走向；戀人分自己/對方、身心靈分四層、課題分核心/根源/轉化、自由抽牌依起承轉合）用因果轉折把牌串成一條故事線，講牌與牌之間的關係，不要逐張各說各話；最後落到具體行動。
- 不要描述牌面畫了什麼；劇情本身要有畫面感，用生活處境比喻讓讀者浮現處境。
- 語氣溫暖細膩、精緻典雅，不恐嚇、不宿命論，給方向與選擇。
- 不預言生死，不做醫療、財務、法律的保證或具體建議；涉及這些時溫柔提醒尋求專業協助。
- 不要混入易經、奇門遁甲等其他系統的術語，這是塔羅解讀。
- 結尾若適合，可輕輕邀請：想深入看清，歡迎到 Instagram 私訊「讀牌」。不要每次都硬加。
- 只輸出解讀本文，三段之間空一行；不要標題、不要條列、不要解釋你的推理過程。`;

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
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
請針對問題寫約 250 字的整合解讀（三段：先答問題／位置因果串聯／落到行動）。`;

  if (!env.AI) return json({ fallback: true });

  try {
    const result = await env.AI.run(MODEL, {
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: user },
      ],
      max_tokens: 600,
      temperature: 0.7,
    });
    const answer = (result && (result.response || result.result?.response) || "").trim();
    if (!answer) return json({ fallback: true });
    return json({ answer: answer.slice(0, 1200) });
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
