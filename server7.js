// Serves the mini app (index.html), the admin page (admin.html) and receives orders. Node 18+
const http = require("http"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const TOKEN = process.env.BOT_TOKEN, CHAT = process.env.CHAT_ID;
const PORT = process.env.PORT || 3000, ORIGIN = process.env.ALLOWED_ORIGIN || "*";
const ADMIN = process.env.ADMIN_PASSWORD || "";
const TG = process.env.TG_API || "https://api.telegram.org";
const PERSISTENT = !!process.env.DATA_DIR;
const FILE = path.join(process.env.DATA_DIR || __dirname, "config.json");
if (!TOKEN) { console.error("BOT_TOKEN is missing"); process.exit(1); }

const MENU = {
  1:["Toʻy oshi",45000],2:["Qozon kabob",65000],3:["Lagʻmon",35000],4:["Manti",30000],5:["Norin",38000],6:["Shoʻrva",35000],
  7:["Qoʻy goʻshti shashlik",25000],8:["Jigar shashlik",20000],9:["Tovuq shashlik",18000],10:["Lyulya kabob",22000],
  11:["Tandir somsa",9000],12:["Patir non",7000],13:["Oddiy non",5000],
  14:["Achchiq-chuchuk",15000],15:["Shakarob",15000],16:["Suzma salat",18000],
  17:["Koʻk choy",5000],18:["Qora choy",6000],19:["Uy kompoti",12000],20:["Ayron",8000],
  21:["Mastava",30000],22:["Lagʻmon suyuq",33000],23:["Uygʻur lagʻmon",35000],24:["Lagʻmon qovurma",33000],
  25:["Shoʻrva mol goʻshti",35000],26:["Shoʻrva qoʻy goʻshti",40000],27:["Dulma",35000],28:["Chuchvara",35000],
  29:["Pelmen rus",35000],30:["Tushonka",60000],31:["Bifshteks",33000],32:["Achchiq goʻsht",60000],
  33:["Qozoqcha shoʻrva",35000],34:["Chuchvara qaymoqli",40000],35:["Fri goʻshtli",60000],36:["Qush tili",60000],
  37:["Jiz uygʻurcha",60000],38:["Siltama",60000],39:["Assorti",75000],40:["Kasha",25000],
  41:["Shirin guruch",25000],42:["Langet mol goʻshti",60000],43:["Langet tovuq goʻshti",35000],44:["Kotlet",18000],
  45:["Fri",20000],46:["Tuxum",5000],47:["Manti mol goʻshtli (dona)",6000],48:["Manti qovoqli (dona)",3000],
  49:["Manti koʻkli (dona)",3000],50:["Ispancha goʻsht",65000],51:["Choy limonli",15000],52:["Navot",3000],
  53:["Qaymoq",7000],54:["Asal",6000],55:["KFS (1 kg)",85000],56:["KFS suyaksiz",100000],
  57:["Sabzavotli tovuq",35000],58:["Qush tili tovuq goʻshti",35000],59:["Xonim",5000],60:["Qatiq",5000],
  61:["Tuzlangan salat",8000],62:["Yangi salat",15000],63:["Olivye",30000],64:["Sezar",30000],
  65:["Murskoy kapriz",30000],66:["Choy malinali",15000],67:["Mevali choy",35000],68:["Osh lazer",30000],
  69:["Osh devzira",40000]
};
const IMG = {
  61:"tuzlangan-salat",63:"olivye",62:"yangi-salat",64:"sezar",51:"limon-choy",66:"malinali-choy",65:"murskoy-kapriz",67:"mevali-choy",
  40:"kasha",41:"shirin-guruch",46:"tuxum",52:"navot",53:"qaymoq",54:"asal",59:"xonim",60:"qatiq",
  30:"tushonka",35:"fri-goshtli",32:"achchiq-gosht",58:"qush-tili-tovuq",38:"siltama",36:"qush-tili",42:"langet-mol",43:"langet-tovuq",50:"ispancha-gosht",
  44:"kotlet",56:"kfc-suyaksiz",55:"kfc-suyakli",57:"sabzavotli-tovuq",39:"assorti",47:"manti-mol",48:"manti-qovoq",49:"manti-kok",31:"bifshteks",
  68:"osh-lazer",69:"osh-devzira",27:"dulma",28:"chuchvara",34:"chuchvara-qaymoqli",29:"pelmen-rus",
  23:"uygur-lagmon",24:"lagmon-qovurma",21:"mastava",22:"lagmon-suyuq",26:"shorva-qoy",25:"shorva-mol",33:"qozoqcha-shorva"
};
let cfg = { prices: {}, off: {}, deliveryFee: 0, freeFrom: 0, minOrder: 0, open: true };
try { Object.assign(cfg, JSON.parse(fs.readFileSync(FILE, "utf8"))); } catch (e) {}
const price = id => (cfg.prices[id] !== undefined ? cfg.prices[id] : MENU[id][1]);
const publicMenu = () => ({
  items: Object.keys(MENU).map(id => ({ id: +id, name: MENU[id][0], price: price(id), available: !cfg.off[id], image: IMG[id] && fs.existsSync(path.join(__dirname, "img", IMG[id] + ".jpg")) ? "/img/" + IMG[id] + ".jpg" : null })),
  config: { deliveryFee: cfg.deliveryFee, freeFrom: cfg.freeFrom, minOrder: cfg.minOrder, open: cfg.open }
});

const api = (m, b) => fetch(`${TG}/bot${TOKEN}/${m}`, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b)
}).then(r => r.json());
const esc = s => String(s ?? "").replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
const fmt = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
const fail = code => { const e = new Error(code); e.code = code; return e; };

function build(o) {
  if (!o || !Array.isArray(o.items) || !o.items.length || o.items.length > 40) throw fail("items");
  if (!cfg.open) throw fail("closed");
  const phone = String(o.phone || "").replace(/\D/g, "");
  if (!/^998\d{9}$/.test(phone)) throw fail("phone");
  const name = String(o.name || "").trim().slice(0, 80);
  if (!name) throw fail("name");
  const delivery = o.mode === "delivery";
  const address = String(o.address || "").trim().slice(0, 200);
  if (delivery && !address) throw fail("address");
  let sub = 0;
  const lines = o.items.map(i => {
    const m = MENU[i.id], q = Number(i.qty);
    if (!m || !Number.isInteger(q) || q < 1 || q > 99) throw fail("items");
    if (cfg.off[i.id]) throw fail("unavailable");
    const p = price(i.id);
    sub += p * q;
    return `• ${esc(m[0])} × ${q} = ${fmt(p * q)}`;
  });
  if (delivery && cfg.minOrder > 0 && sub < cfg.minOrder) throw fail("min");
  const fee = delivery && !(cfg.freeFrom > 0 && sub >= cfg.freeFrom) ? cfg.deliveryFee : 0;
  const text = [
    `🧾 <b>Yangi buyurtma #${esc(String(o.id || "").slice(0, 12))}</b>`,
    delivery ? "🚚 Yetkazib berish" : "🏃 Olib ketish",
    `👤 ${esc(name)}`,
    `📞 +${phone}`,
    delivery ? `📍 ${esc(address)}` : null,
    o.comment ? `💬 ${esc(String(o.comment).slice(0, 300))}` : null,
    "", ...lines, "",
    delivery ? `🚚 Yetkazib berish: ${fee ? fmt(fee) + " soʻm" : "bepul"}` : null,
    `💰 <b>Jami: ${fmt(sub + fee)} soʻm</b>`
  ].filter(x => x !== null).join("\n");
  return text;
}

const hash = s => crypto.createHash("sha256").update(String(s)).digest();
const bad = new Map();
function authed(req) {
  const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
  const b = bad.get(ip) || { n: 0, until: 0 };
  if (b.until > Date.now()) return "locked";
  const ok = !!ADMIN && crypto.timingSafeEqual(hash(req.headers["x-admin-password"] || ""), hash(ADMIN));
  if (ok) { bad.delete(ip); return "ok"; }
  b.n++; if (b.n >= 10) { b.n = 0; b.until = Date.now() + 15 * 60 * 1000; }
  bad.set(ip, b);
  return "no";
}
const int = (v, max = 10000000) => { const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > max) throw fail("invalid"); return n; };
function save(b) {
  const next = { prices: {}, off: {}, deliveryFee: int(b.deliveryFee), freeFrom: int(b.freeFrom), minOrder: int(b.minOrder), open: !!b.open };
  Object.keys(MENU).forEach(id => {
    if (b.prices && b.prices[id] !== undefined) next.prices[id] = int(b.prices[id]);
    if (b.off && b.off[id]) next.off[id] = true;
  });
  const tmp = FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(next));
  fs.renameSync(tmp, FILE);
  cfg = next;
}
const readBody = req => new Promise((resolve, reject) => {
  let body = "";
  req.on("data", c => { body += c; if (body.length > 50000) { reject(fail("big")); req.destroy(); } });
  req.on("end", () => resolve(body));
  req.on("error", reject);
});
const sendFile = (res, name) => fs.readFile(path.join(__dirname, name), (err, data) => {
  if (err) { res.writeHead(404); return res.end("Not found"); }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" }); res.end(data);
});

http.createServer(async (req, res) => {
  const h = { "Access-Control-Allow-Origin": ORIGIN, "Access-Control-Allow-Headers": "Content-Type, X-Admin-Password", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Content-Type": "application/json", "Cache-Control": "no-store" };
  const json = (code, obj) => { res.writeHead(code, h); res.end(JSON.stringify(obj)); };
  const url = req.url.split("?")[0];
  if (req.method === "OPTIONS") { res.writeHead(204, h); return res.end(); }
  if (req.method === "GET" && (url === "/" || url === "/index.html")) return sendFile(res, "index.html");
  if (req.method === "GET" && url === "/admin") return sendFile(res, "admin.html");
  if (req.method === "GET" && /^\/img\/[a-z0-9-]+\.jpg$/.test(url)) {
    return fs.readFile(path.join(__dirname, url), (err, data) => {
      if (err) { res.writeHead(404); return res.end("Not found"); }
      res.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=604800" }); res.end(data);
    });
  }
  if (req.method === "GET" && url === "/api/menu") return json(200, publicMenu());
  try {
    if (req.method === "POST" && (url === "/api/admin/check" || url === "/api/admin/save")) {
      if (!ADMIN) return json(503, { ok: false, error: "no_admin_password" });
      const a = authed(req);
      if (a === "locked") return json(429, { ok: false, error: "locked" });
      if (a !== "ok") return json(401, { ok: false, error: "password" });
      if (url === "/api/admin/check") return json(200, { ok: true, persistent: PERSISTENT });
      save(JSON.parse(await readBody(req)));
      return json(200, { ok: true, persistent: PERSISTENT });
    }
    if (req.method === "POST" && url === "/order") {
      if (!CHAT) throw fail("no_chat");
      const text = build(JSON.parse(await readBody(req)));
      const ids = CHAT.split(",").map(x => x.trim()).filter(Boolean);
      const rs = await Promise.all(ids.map(id => api("sendMessage", { chat_id: id, text, parse_mode: "HTML" })));
      rs.forEach((r, i) => { if (!r.ok) console.error("Chat " + ids[i] + ": " + r.description); });
      if (!rs.some(r => r.ok)) throw fail("telegram");
      return json(200, { ok: true });
    }
    return json(200, { ok: true });
  } catch (e) {
    console.error(e.code || e.message);
    return json(e.code === "invalid" || e.code === "big" ? 400 : e.code ? 400 : 500, { ok: false, error: e.code || "server" });
  }
}).listen(PORT, () => console.log("Listening on " + PORT));

// Bot: greets on /start and opens the mini app. Without CHAT_ID, any other message returns the chat ID.
const WEBAPP = process.env.WEBAPP_URL || process.env.RENDER_EXTERNAL_URL || "";
const GREET = name => `Assalomu alaykum${name ? ", " + name : ""}! 👋\n\nYoshlar Kafesiga xush kelibsiz! 🍽\nMenyuni ochib, ota-bobolarimiz retseptlaridagi issiq taomlarga buyurtma bering.`;
if (WEBAPP) api("setChatMenuButton", { menu_button: { type: "web_app", text: "Menyu", web_app: { url: WEBAPP } } }).catch(() => {});
(async function poll(off = 0) {
  try {
    const r = await api("getUpdates", { offset: off, timeout: 25 });
    for (const u of r.result || []) {
      off = u.update_id + 1;
      const m = u.message, c = m && m.chat;
      if (!c) continue;
      if (/^\/start/.test(m.text || "")) {
        const body = { chat_id: c.id, text: GREET(m.from && m.from.first_name) };
        if (WEBAPP) body.reply_markup = { inline_keyboard: [[{ text: "🍽 Menyuni ochish", web_app: { url: WEBAPP } }]] };
        await api("sendMessage", body);
      } else if (!CHAT) await api("sendMessage", { chat_id: c.id, text: "Chat ID: " + c.id });
    }
  } catch (e) { await new Promise(r => setTimeout(r, 3000)); }
  setImmediate(() => poll(off));
})();
