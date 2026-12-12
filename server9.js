// Yoshlar Kafesi: mini app + admin panel + orders + customer notifications. Node 18+
// Files next to this one: index.html, admin.html, seed.json (first start only)
const http = require("http"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const TOKEN = process.env.BOT_TOKEN, CHAT = process.env.CHAT_ID || "";
const PORT = process.env.PORT || 3000, ORIGIN = process.env.ALLOWED_ORIGIN || "*";
const ADMIN = process.env.ADMIN_PASSWORD || "";
const TG = process.env.TG_API || "https://api.telegram.org";
const WEBAPP = (process.env.WEBAPP_URL || process.env.RENDER_EXTERNAL_URL || "").replace(/\/+$/, "");
const DIR = process.env.DATA_DIR || __dirname;
const FILE = path.join(DIR, "data.json");
if (!TOKEN) { console.error("BOT_TOKEN is missing"); process.exit(1); }

const sleep = ms => new Promise(r => setTimeout(r, ms));
const api = (m, b) => fetch(`${TG}/bot${TOKEN}/${m}`, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b)
}).then(r => r.json()).catch(e => ({ ok: false, description: e.message }));
const esc = s => String(s ?? "").replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
const fmt = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
const fail = code => { const e = new Error(code); e.code = code; return e; };
const chatIds = () => CHAT.split(",").map(x => x.trim()).filter(Boolean);

/* ---------- data ---------- */
let S = null, backupBlocked = false, backupMsg = 0, bt = null;

function seed() {
  const sd = JSON.parse(fs.readFileSync(path.join(__dirname, "seed.json"), "utf8"));
  const st = { cfg: { deliveryFee: 0, freeFrom: 0, minOrder: 0, open: true }, cats: sd.cats, items: [], orders: [], imgs: {}, nextItem: 1, nextCat: 1, nextOrder: 1 };
  sd.items.forEach(it => {
    let img = "";
    if (it.img) { img = "s" + it.id + ".jpg"; st.imgs[img] = it.img.replace(/^data:image\/jpeg;base64,/, ""); }
    st.items.push({ id: it.id, cat: it.cat, name: it.name, price: it.price, desc: it.desc || "", weight: it.weight || "", rec: !!it.rec, off: false, img });
  });
  st.nextItem = Math.max(0, ...st.items.map(i => i.id)) + 1;
  st.nextCat = Math.max(0, ...st.cats.map(c => c.id)) + 1;
  try { // carry over prices/closed items from the old config.json
    const old = JSON.parse(fs.readFileSync(path.join(DIR, "config.json"), "utf8"));
    st.items.forEach(i => { if (old.prices && old.prices[i.id] !== undefined) i.price = old.prices[i.id]; if (old.off && old.off[i.id]) i.off = true; });
    ["deliveryFee", "freeFrom", "minOrder"].forEach(k => { if (Number.isInteger(old[k])) st.cfg[k] = old[k]; });
    if (old.open === false) st.cfg.open = false;
  } catch (e) {}
  return st;
}

function save() {
  try { fs.writeFileSync(FILE + ".tmp", JSON.stringify(S)); fs.renameSync(FILE + ".tmp", FILE); } catch (e) { console.error("save:", e.message); }
  clearTimeout(bt); bt = setTimeout(backup, 15000);
}

// Backup = a pinned JSON document in the first admin chat. Survives redeploys on hosts without a disk.
async function backup() {
  const chat = chatIds()[0];
  if (!chat || backupBlocked) return;
  try {
    const fd = new FormData();
    fd.append("chat_id", chat); fd.append("disable_notification", "true");
    fd.append("caption", "yk-backup " + new Date().toISOString());
    fd.append("document", new Blob([JSON.stringify(S)], { type: "application/json" }), "yk-backup.json");
    const r = await fetch(`${TG}/bot${TOKEN}/sendDocument`, { method: "POST", body: fd }).then(r => r.json());
    if (!r.ok) { console.error("backup:", r.description); return; }
    const id = r.result.message_id;
    await api("pinChatMessage", { chat_id: chat, message_id: id, disable_notification: true });
    await api("deleteMessage", { chat_id: chat, message_id: id + 1 }); // "pinned a message" notice
    if (backupMsg) await api("deleteMessage", { chat_id: chat, message_id: backupMsg });
    backupMsg = id;
  } catch (e) { console.error("backup:", e.message); }
}

async function restore() {
  const chat = chatIds()[0];
  if (!chat) return null;
  const r = await api("getChat", { chat_id: chat });
  if (!r.ok) throw new Error(r.description);
  const pm = r.result.pinned_message;
  if (!pm || !pm.document || !String(pm.caption || "").startsWith("yk-backup")) return null;
  backupMsg = pm.message_id;
  const f = await api("getFile", { file_id: pm.document.file_id });
  if (!f.ok) throw new Error(f.description);
  const txt = await fetch(`${TG}/file/bot${TOKEN}/${f.result.file_path}`).then(r => r.text());
  return JSON.parse(txt);
}

async function init() {
  try { S = JSON.parse(fs.readFileSync(FILE, "utf8")); console.log("Loaded data.json"); return; } catch (e) {}
  for (let i = 0; i < 4; i++) {
    try {
      const b = await restore();
      if (b) { S = b; console.log("Restored from Telegram backup"); save(); return; }
      break;
    } catch (e) {
      console.error("restore:", e.message);
      if (i === 3) backupBlocked = true; else await sleep(2000);
    }
  }
  S = seed(); console.log("Seeded from seed.json"); save();
}
const backupInfo = () => ({ chat: !!chatIds()[0], blocked: backupBlocked });

/* ---------- menu / orders ---------- */
const publicMenu = () => ({
  cats: S.cats.map(c => ({ id: c.id, name: c.name, emoji: c.emoji })),
  items: S.items.map(i => ({ id: i.id, cat: i.cat, name: i.name, price: i.price, desc: i.desc, weight: i.weight, rec: i.rec, off: !!i.off, img: i.img ? "/img/" + i.img : "" })),
  config: S.cfg
});

function tgUser(initData) {
  try {
    const p = new URLSearchParams(String(initData || ""));
    const h = p.get("hash"); if (!h) return null;
    p.delete("hash");
    const data = [...p.entries()].map(([k, v]) => k + "=" + v).sort().join("\n");
    const sec = crypto.createHmac("sha256", "WebAppData").update(TOKEN).digest();
    const calc = crypto.createHmac("sha256", sec).update(data).digest("hex");
    if (calc !== h) return null;
    return JSON.parse(p.get("user") || "null");
  } catch (e) { return null; }
}

function build(o, u) {
  if (!o || !Array.isArray(o.items) || !o.items.length || o.items.length > 40) throw fail("items");
  if (!S.cfg.open) throw fail("closed");
  const phone = String(o.phone || "").replace(/\D/g, "");
  if (!/^998\d{9}$/.test(phone)) throw fail("phone");
  const name = String(o.name || "").trim().slice(0, 80);
  if (!name) throw fail("name");
  const delivery = o.mode === "delivery";
  const address = String(o.address || "").trim().slice(0, 200);
  if (delivery && !address) throw fail("address");
  let sub = 0;
  const items = o.items.map(i => {
    const m = S.items.find(x => x.id == i.id), q = Number(i.qty);
    if (!m || !Number.isInteger(q) || q < 1 || q > 99) throw fail("items");
    if (m.off) throw fail("unavailable");
    sub += m.price * q;
    return { id: m.id, name: m.name, qty: q, price: m.price };
  });
  if (delivery && S.cfg.minOrder > 0 && sub < S.cfg.minOrder) throw fail("min");
  const fee = delivery && !(S.cfg.freeFrom > 0 && sub >= S.cfg.freeFrom) ? S.cfg.deliveryFee : 0;
  return {
    id: S.nextOrder++, ts: Date.now(), status: "new", mode: delivery ? "delivery" : "pickup",
    name, phone: "+" + phone, address: delivery ? address : "", comment: String(o.comment || "").trim().slice(0, 300),
    items, sub, fee, total: sub + fee,
    tg: u ? { id: u.id, name: u.first_name || "", username: u.username || "" } : null,
    log: [{ s: "new", t: Date.now() }], msgs: []
  };
}

const orderText = o => [
  `🧾 <b>Yangi buyurtma #${o.id}</b>`,
  o.mode === "delivery" ? "🚚 Yetkazib berish" : "🏃 Olib ketish",
  `👤 ${esc(o.name)}`, `📞 ${o.phone}`,
  o.address ? `📍 ${esc(o.address)}` : null,
  o.comment ? `💬 ${esc(o.comment)}` : null,
  o.tg ? `✈️ Telegram: ${o.tg.username ? "@" + esc(o.tg.username) : esc(o.tg.name)}` : null,
  "", ...o.items.map(i => `• ${esc(i.name)} × ${i.qty} = ${fmt(i.price * i.qty)}`), "",
  o.mode === "delivery" ? `🚚 Yetkazib berish: ${o.fee ? fmt(o.fee) + " soʻm" : "bepul"}` : null,
  `💰 <b>Jami: ${fmt(o.total)} soʻm</b>`
].filter(x => x !== null).join("\n");

const STATUS_MSG = {
  accepted: id => `✅ Buyurtmangiz #${id} qabul qilindi.`,
  cooking: id => `👨‍🍳 Buyurtmangiz #${id} tayyorlanmoqda.`,
  ready: id => `🍽 Buyurtmangiz #${id} tayyor! Olib ketishingiz mumkin.`,
  onway: id => `🚚 Buyurtmangiz #${id} yoʻlda.`,
  done: id => `🎉 Buyurtmangiz #${id} yakunlandi. Yoqimli ishtaha!`,
  cancelled: id => `❌ Buyurtmangiz #${id} bekor qilindi.`
};

async function notifyAdmins(o) {
  const body = { text: orderText(o), parse_mode: "HTML" };
  if (WEBAPP) body.reply_markup = { inline_keyboard: [[{ text: "📋 Admin panel", web_app: { url: WEBAPP + "/admin" } }]] };
  const rs = await Promise.all(chatIds().map(id => api("sendMessage", { chat_id: id, ...body })));
  rs.forEach((r, i) => { if (!r.ok) console.error("Chat " + chatIds()[i] + ": " + r.description); });
}

/* ---------- admin auth ---------- */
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
const int = (v, max = 100000000) => { const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > max) throw fail("invalid"); return n; };
const str = (v, n) => String(v ?? "").trim().slice(0, n);

const FLOW = ["new", "accepted", "cooking", "ready", "onway", "done", "cancelled"];
const adminState = () => ({
  ok: true, cats: S.cats, cfg: S.cfg, backup: backupInfo(),
  items: S.items.map(i => ({ ...i, img: i.img ? "/img/" + i.img : "" }))
});

async function admin(url, b) {
  switch (url) {
    case "check": return { ok: true, backup: backupInfo() };
    case "state": return adminState();
    case "config": {
      S.cfg = { deliveryFee: int(b.deliveryFee), freeFrom: int(b.freeFrom), minOrder: int(b.minOrder), open: !!b.open };
      save(); return { ok: true };
    }
    case "item": {
      let it;
      if (b.id) { it = S.items.find(x => x.id == b.id); if (!it) throw fail("notfound"); }
      else {
        if (!S.cats.some(c => c.id == b.cat) || !str(b.name, 80)) throw fail("invalid");
        it = { id: S.nextItem++, cat: 0, name: "", price: 0, desc: "", weight: "", rec: false, off: false, img: "" };
        S.items.push(it);
      }
      if ("cat" in b) { if (!S.cats.some(c => c.id == b.cat)) throw fail("invalid"); it.cat = +b.cat; }
      if ("name" in b) { it.name = str(b.name, 80); if (!it.name) throw fail("invalid"); }
      if ("price" in b) it.price = int(b.price);
      if ("desc" in b) it.desc = str(b.desc, 300);
      if ("weight" in b) it.weight = str(b.weight, 40);
      if ("rec" in b) it.rec = !!b.rec;
      if ("off" in b) it.off = !!b.off;
      if (b.image) {
        const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(b.image));
        if (!m || m[1].length > 1400000) throw fail("image");
        if (it.img) delete S.imgs[it.img];
        it.img = `u${it.id}_${Date.now().toString(36)}.jpg`; S.imgs[it.img] = m[1];
      } else if (b.removeImage && it.img) { delete S.imgs[it.img]; it.img = ""; }
      save(); return { ok: true, id: it.id };
    }
    case "item-del": {
      const i = S.items.findIndex(x => x.id == b.id); if (i < 0) throw fail("notfound");
      if (S.items[i].img) delete S.imgs[S.items[i].img];
      S.items.splice(i, 1); save(); return { ok: true };
    }
    case "cat": {
      const name = str(b.name, 40); if (!name) throw fail("invalid");
      const emoji = str(b.emoji, 8) || "🍽";
      if (b.id) { const c = S.cats.find(x => x.id == b.id); if (!c) throw fail("notfound"); c.name = name; c.emoji = emoji; }
      else S.cats.push({ id: S.nextCat++, name, emoji });
      save(); return { ok: true };
    }
    case "cat-del": {
      if (S.items.some(i => i.cat == b.id)) throw fail("notempty");
      S.cats = S.cats.filter(c => c.id != b.id); save(); return { ok: true };
    }
    case "orders": return { ok: true, orders: S.orders.slice(-200).reverse() };
    case "status": {
      const o = S.orders.find(x => x.id == b.id); if (!o) throw fail("notfound");
      if (!FLOW.includes(b.status) || b.status === "new") throw fail("invalid");
      o.status = b.status; o.log.push({ s: b.status, t: Date.now() });
      const note = str(b.note, 300);
      save();
      let sent = false;
      if (o.tg) {
        const r = await api("sendMessage", { chat_id: o.tg.id, text: STATUS_MSG[b.status](o.id) + (note ? "\n\n💬 " + note : "") });
        sent = !!r.ok; if (!r.ok) console.error("notify:", r.description);
      }
      return { ok: true, sent };
    }
    case "reply": {
      const o = S.orders.find(x => x.id == b.id); if (!o) throw fail("notfound");
      const text = str(b.text, 1000); if (!text) throw fail("invalid");
      if (!o.tg) throw fail("no_telegram");
      const r = await api("sendMessage", { chat_id: o.tg.id, text: `💬 Yoshlar Kafesi (buyurtma #${o.id}):\n\n${text}` });
      if (!r.ok) throw fail("telegram");
      o.msgs.push({ t: Date.now(), text }); save();
      return { ok: true };
    }
  }
  throw fail("notfound");
}

/* ---------- http ---------- */
const readBody = req => new Promise((resolve, reject) => {
  let body = "";
  req.on("data", c => { body += c; if (body.length > 1600000) { reject(fail("big")); req.destroy(); } });
  req.on("end", () => resolve(body));
  req.on("error", reject);
});
const sendFile = (res, name) => fs.readFile(path.join(__dirname, name), (err, data) => {
  if (err) { res.writeHead(404); return res.end("Not found"); }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" }); res.end(data);
});

const server = http.createServer(async (req, res) => {
  const h = { "Access-Control-Allow-Origin": ORIGIN, "Access-Control-Allow-Headers": "Content-Type, X-Admin-Password", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Content-Type": "application/json", "Cache-Control": "no-store" };
  const json = (code, obj) => { res.writeHead(code, h); res.end(JSON.stringify(obj)); };
  const url = req.url.split("?")[0];
  if (req.method === "OPTIONS") { res.writeHead(204, h); return res.end(); }
  if (req.method === "GET" && (url === "/" || url === "/index.html")) return sendFile(res, "index.html");
  if (req.method === "GET" && url === "/admin") return sendFile(res, "admin.html");
  if (req.method === "GET" && /^\/img\/[A-Za-z0-9_-]+\.jpg$/.test(url)) {
    const b64 = S && S.imgs[url.slice(5)];
    if (!b64) { res.writeHead(404); return res.end("Not found"); }
    res.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=31536000, immutable" });
    return res.end(Buffer.from(b64, "base64"));
  }
  if (req.method === "GET" && url === "/api/menu") return json(200, publicMenu());
  try {
    if (req.method === "POST" && url.startsWith("/api/admin/")) {
      if (!ADMIN) return json(503, { ok: false, error: "no_admin_password" });
      const a = authed(req);
      if (a === "locked") return json(429, { ok: false, error: "locked" });
      if (a !== "ok") return json(401, { ok: false, error: "password" });
      const raw = await readBody(req);
      return json(200, await admin(url.slice(11), raw ? JSON.parse(raw) : {}));
    }
    if (req.method === "POST" && url === "/order") {
      const b = JSON.parse(await readBody(req));
      const o = build(b, tgUser(b.initData));
      S.orders.push(o); if (S.orders.length > 500) S.orders.splice(0, S.orders.length - 500);
      save();
      notifyAdmins(o);
      if (o.tg) api("sendMessage", { chat_id: o.tg.id, text: `🧾 Buyurtmangiz #${o.id} yuborildi. Kafe tasdiqlashi bilan sizga xabar beramiz.\n\n💰 Jami: ${fmt(o.total)} soʻm` });
      return json(200, { ok: true, id: o.id, total: o.total });
    }
    if (req.method === "POST" && url === "/api/my-orders") {
      const u = tgUser(JSON.parse(await readBody(req)).initData);
      if (!u) return json(200, { ok: false, error: "no_telegram" });
      const list = S.orders.filter(o => o.tg && o.tg.id === u.id).slice(-20).reverse()
        .map(o => ({ id: o.id, ts: o.ts, mode: o.mode, status: o.status, total: o.total, items: o.items.map(i => ({ name: i.name, qty: i.qty, price: i.price })) }));
      return json(200, { ok: true, orders: list });
    }
    return json(200, { ok: true });
  } catch (e) {
    console.error(e.code || e.message);
    return json(e.code ? (e.code === "notfound" ? 404 : 400) : 500, { ok: false, error: e.code || "server" });
  }
});

/* ---------- bot ---------- */
const GREET = name => `Assalomu alaykum${name ? ", " + name : ""}! 👋\n\nYoshlar Kafesiga xush kelibsiz! 🍽\nMenyuni ochib, ota-bobolarimiz retseptlaridagi issiq taomlarga buyurtma bering.`;

async function poll(off = 0) {
  try {
    const r = await api("getUpdates", { offset: off, timeout: 25 });
    for (const u of r.result || []) {
      off = u.update_id + 1;
      const m = u.message, c = m && m.chat;
      if (!c || c.type !== "private") continue;
      const text = m.text || "";
      if (/^\/start/.test(text)) {
        const body = { chat_id: c.id, text: GREET(m.from && m.from.first_name) };
        if (WEBAPP) body.reply_markup = { inline_keyboard: [[{ text: "🍽 Menyuni ochish", web_app: { url: WEBAPP } }]] };
        await api("sendMessage", body);
      } else if (/^\/admin/.test(text) && chatIds().includes(String(c.id))) {
        await api("sendMessage", WEBAPP
          ? { chat_id: c.id, text: "Admin panel:", reply_markup: { inline_keyboard: [[{ text: "📋 Admin panelni ochish", web_app: { url: WEBAPP + "/admin" } }]] } }
          : { chat_id: c.id, text: "WEBAPP_URL serverda kiritilmagan" });
      } else if (!CHAT) {
        await api("sendMessage", { chat_id: c.id, text: "Chat ID: " + c.id });
      } else if (!chatIds().includes(String(c.id)) && text) {
        // customer wrote to the bot: forward to the cafe
        const who = m.from ? (m.from.username ? "@" + m.from.username : m.from.first_name || "") : "";
        await Promise.all(chatIds().map(id => api("sendMessage", { chat_id: id, text: `✉️ <b>Mijoz xabari</b> ${esc(who)}\n\n${esc(text)}`, parse_mode: "HTML" })));
      }
    }
  } catch (e) { await sleep(3000); }
  setImmediate(() => poll(off));
}

init().then(() => {
  server.listen(PORT, () => console.log("Listening on " + PORT));
  if (WEBAPP) api("setChatMenuButton", { menu_button: { type: "web_app", text: "Menyu", web_app: { url: WEBAPP } } });
  poll();
});
