// Serves the mini app (index.html) and receives orders. Node 18+
const http = require("http"), fs = require("fs"), path = require("path");
const TOKEN = process.env.BOT_TOKEN, CHAT = process.env.CHAT_ID;
const PORT = process.env.PORT || 3000, ORIGIN = process.env.ALLOWED_ORIGIN || "*";
if (!TOKEN) { console.error("BOT_TOKEN is missing"); process.exit(1); }

const MENU = {
  1:["Toʻy oshi",45000],2:["Qozon kabob",65000],3:["Lagʻmon",35000],4:["Manti",30000],5:["Norin",38000],6:["Shoʻrva",35000],
  7:["Qoʻy goʻshti shashlik",25000],8:["Jigar shashlik",20000],9:["Tovuq shashlik",18000],10:["Lyulya kabob",22000],
  11:["Tandir somsa",9000],12:["Patir non",7000],13:["Oddiy non",5000],
  14:["Achchiq-chuchuk",15000],15:["Shakarob",15000],16:["Suzma salat",18000],
  17:["Koʻk choy",5000],18:["Qora choy",6000],19:["Uy kompoti",12000],20:["Ayron",8000]
};
const api = (m, b) => fetch(`https://api.telegram.org/bot${TOKEN}/${m}`, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b)
}).then(r => r.json());
const esc = s => String(s ?? "").replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
const fmt = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ");

function build(o) {
  if (!o || !Array.isArray(o.items) || !o.items.length || o.items.length > 40) throw new Error("items");
  const phone = String(o.phone || "").replace(/\D/g, "");
  if (!/^998\d{9}$/.test(phone)) throw new Error("phone");
  const name = String(o.name || "").trim().slice(0, 80);
  if (!name) throw new Error("name");
  const delivery = o.mode === "delivery";
  const address = String(o.address || "").trim().slice(0, 200);
  if (delivery && !address) throw new Error("address");
  let total = 0;
  const lines = o.items.map(i => {
    const m = MENU[i.id], q = Number(i.qty);
    if (!m || !Number.isInteger(q) || q < 1 || q > 99) throw new Error("item");
    total += m[1] * q;
    return `• ${esc(m[0])} × ${q} = ${fmt(m[1] * q)}`;
  });
  return [
    `🧾 <b>Yangi buyurtma #${esc(String(o.id || "").slice(0, 12))}</b>`,
    delivery ? "🚚 Yetkazib berish" : "🏃 Olib ketish",
    `👤 ${esc(name)}`,
    `📞 +${phone}`,
    delivery ? `📍 ${esc(address)}` : null,
    o.comment ? `💬 ${esc(String(o.comment).slice(0, 300))}` : null,
    "", ...lines, "", `💰 <b>Jami: ${fmt(total)} soʻm</b>`
  ].filter(x => x !== null).join("\n");
}

http.createServer((req, res) => {
  const h = { "Access-Control-Allow-Origin": ORIGIN, "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Content-Type": "application/json" };
  if (req.method === "OPTIONS") { res.writeHead(204, h); return res.end(); }
  if (req.method === "GET" && (req.url === "/" || req.url.startsWith("/?") || req.url === "/index.html")) {
    return fs.readFile(path.join(__dirname, "index.html"), (err, data) => {
      if (err) { res.writeHead(404); return res.end("index.html not found"); }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); res.end(data);
    });
  }
  if (req.method !== "POST" || req.url !== "/order") { res.writeHead(200, h); return res.end('{"ok":true}'); }
  let body = "";
  req.on("data", c => { body += c; if (body.length > 20000) req.destroy(); });
  req.on("end", async () => {
    try {
      if (!CHAT) throw new Error("CHAT_ID is missing");
      const text = build(JSON.parse(body));
      const r = await api("sendMessage", { chat_id: CHAT, text, parse_mode: "HTML" });
      if (!r.ok) throw new Error(r.description);
      res.writeHead(200, h); res.end('{"ok":true}');
    } catch (e) {
      console.error(e.message);
      res.writeHead(400, h); res.end('{"ok":false}');
    }
  });
}).listen(PORT, () => console.log("Listening on " + PORT));

// Without CHAT_ID: send any message to the bot and it replies with the chat ID.
if (!CHAT) (async function poll(off = 0) {
  try {
    const r = await api("getUpdates", { offset: off, timeout: 25 });
    for (const u of r.result || []) {
      off = u.update_id + 1;
      const c = u.message && u.message.chat;
      if (c) await api("sendMessage", { chat_id: c.id, text: "Chat ID: " + c.id });
    }
  } catch (e) { await new Promise(r => setTimeout(r, 3000)); }
  setImmediate(() => poll(off));
})();
