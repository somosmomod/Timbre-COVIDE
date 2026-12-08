// Timbre COVIDE - Worker de Cloudflare
// Secretos necesarios: FIREBASE_SA (JSON de la cuenta de servicio) y ADMIN_PASS (clave de administrador)
const PROJECT = "timbre-covide";
const ORIGIN = "https://somosmomod.github.io";
const DN0 = { A: "Pedro Indio Arispe", B: "Norteamérica", C: "Polonia", D: "Calle 13 Metros" };
const FS = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const enc = new TextEncoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
const sha = async s => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
const rnd = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const norm = t => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const str = (v, n) => String(v || "").trim().slice(0, n);

let tok = null, tokExp = 0;
async function gtoken(env) {
  if (tok && Date.now() < tokExp) return tok;
  const sa = JSON.parse(env.FIREBASE_SA), now = Math.floor(Date.now() / 1000);
  const h = b64u(enc.encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const c = b64u(enc.encode(JSON.stringify({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/cloud-platform", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 })));
  const pem = sa.private_key.replace(/-----[^-]+-----/g, "").replace(/\s/g, "");
  const key = await crypto.subtle.importKey("pkcs8", Uint8Array.from(atob(pem), x => x.charCodeAt(0)), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(h + "." + c));
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=" + h + "." + c + "." + b64u(sig) });
  const j = await r.json();
  if (!j.access_token) throw new Error("auth");
  tok = j.access_token; tokExp = Date.now() + 3300e3;
  return tok;
}

async function fs(env, method, path, body) {
  const r = await fetch(FS + path, { method, headers: { Authorization: "Bearer " + await gtoken(env), "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error("fs " + r.status);
  return r.json();
}
const dec = d => d && d.fields && d.fields.d ? JSON.parse(d.fields.d.stringValue) : null;
const get = async (env, col, id) => dec(await fs(env, "GET", `/${col}/${id}`));
const put = (env, col, id, obj, to) => fs(env, "PATCH", `/${col}/${id}?updateMask.fieldPaths=d&updateMask.fieldPaths=to`, { fields: { d: { stringValue: JSON.stringify(obj) }, to: { stringValue: String(to || "") } } });
async function list(env, col) {
  let out = [], pt = "";
  do {
    const r = await fs(env, "GET", `/${col}?pageSize=300${pt ? "&pageToken=" + pt : ""}`);
    if (!r) break;
    (r.documents || []).forEach(x => { const o = dec(x); if (o) out.push(o); });
    pt = r.nextPageToken;
  } while (pt);
  return out;
}
async function ringsOf(env, num) {
  const r = await fs(env, "POST", ":runQuery", { structuredQuery: { from: [{ collectionId: "timbres" }], where: { fieldFilter: { field: { fieldPath: "to" }, op: "EQUAL", value: { stringValue: num } } }, limit: 100 } });
  return (r || []).filter(x => x.document).map(x => dec(x.document));
}

let sc = null, scT = 0;
async function socios(env, force) {
  if (!force && sc && Date.now() - scT < 20000) return sc;
  sc = await list(env, "socios"); scT = Date.now();
  return sc;
}
let dc = null, dcT = 0;
async function doorsMap(env, force) {
  if (!force && dc && Date.now() - dcT < 20000) return dc;
  const l = await list(env, "accesos");
  dc = l.length ? Object.fromEntries(l.map(x => [x.id, x.nombre])) : { ...DN0 };
  dcT = Date.now();
  return dc;
}
const rl = new Map();
function limited(k, max, ms) {
  const n = Date.now(), a = (rl.get(k) || []).filter(t => n - t < ms);
  a.push(n); rl.set(k, a);
  return a.length > max;
}

async function push(env, s, data) {
  const toks = s.fcm || [], keep = [];
  for (const t of toks) {
    const r = await fetch(`https://fcm.googleapis.com/v1/projects/${PROJECT}/messages:send`, {
      method: "POST",
      headers: { Authorization: "Bearer " + await gtoken(env), "Content-Type": "application/json" },
      body: JSON.stringify({ message: { token: t, data, webpush: { headers: { Urgency: "high", TTL: "300" } } } })
    });
    if (r.ok || r.status >= 500) keep.push(t);
  }
  if (keep.length !== toks.length) { s.fcm = keep; await put(env, "socios", s.num, s); sc = null; }
}

export default {
  async fetch(req, env) {
    const cors = { "Access-Control-Allow-Origin": ORIGIN, "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Vary": "Origin" };
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });
    const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
    const u = new URL(req.url), ip = req.headers.get("CF-Connecting-IP") || "x";
    try {
      if (req.method === "GET") {
        const dm0 = u.pathname.match(/^\/d\/([A-Za-z0-9]{1,3})$/);
        if (dm0) { const d = await doorsMap(env), k = dm0[1].toUpperCase(); return d[k] ? J({ nombre: d[k] }) : J({ error: "No encontrado" }, 404); }
        const m = u.pathname.match(/^\/r\/([0-9a-f]{32})$/);
        if (!m) return J({ ok: true });
        if (limited(ip + "poll", 150, 60000)) return J({ error: "Demasiadas consultas" }, 429);
        const r = await get(env, "timbres", m[1]);
        if (!r) return J({ error: "No encontrado" }, 404);
        const out = { reply: r.reply || null };
        if (r.reply && r.call && r.callOk) { const s = await get(env, "socios", r.to); if (s && s.tel) out.tel = s.tel; }
        return J(out);
      }
      const b = await req.json().catch(() => ({}));
      const p = u.pathname;
      const who = async () => {
        if (!b.token) return null;
        const h = await sha(String(b.token));
        return (await socios(env)).find(s => s.registered && s.tokenHash === h) || null;
      };

      if (p === "/search") {
        if (limited(ip + "s", 40, 60000)) return J({ error: "Demasiadas búsquedas" }, 429);
        const q = norm(b.q).trim();
        if (q.length < 3) return J({ r: [] });
        const r = (await socios(env)).filter(s => s.registered && norm([s.nombre, ...(s.fam || []), s.dir, s.ci].join(" ")).includes(q))
          .slice(0, 8).map(s => ({ sid: s.sid, nombre: s.nombre, dir: s.dir, fam: s.fam || [] }));
        return J({ r });
      }

      if (p === "/ring") {
        if (limited(ip + "ring", 8, 600000)) return J({ error: "Ya tocaste varias veces. Esperá unos minutos." }, 429);
        const s = (await socios(env)).find(x => x.registered && x.sid === b.sid);
        if (!s) return J({ error: "Socio no encontrado" }, 404);
        const visitor = str(b.visitor, 60), kind = str(b.kind, 40);
        if (!visitor || !kind) return J({ error: "Faltan datos" }, 400);
        const dmap = await doorsMap(env), door = dmap[b.door] ? b.door : "";
        const audio = typeof b.audio === "string" && b.audio.startsWith("data:audio") && b.audio.length < 350000 ? b.audio : null;
        const id = rnd(16);
        const ring = { id, to: s.num, visitor, kind, door, msg: str(b.msg, 300), audio, call: !!b.call, t: Date.now(), reply: null, callOk: false };
        await put(env, "timbres", id, ring, s.num);
        await push(env, s, { title: "🔔 " + visitor + " está afuera", body: kind + (door ? " · Acceso " + door + " · " + dmap[door] : "") + (ring.msg ? " · " + ring.msg : ""), id });
        return J({ id });
      }

      if (p === "/register") {
        if (limited(ip + "reg", 8, 600000)) return J({ error: "Demasiados intentos. Probá en unos minutos." }, 429);
        const num = String(parseInt(b.num, 10));
        const s = await get(env, "socios", num);
        if (!s || s.hash !== await sha(num + "|" + str(b.clave, 40).toUpperCase())) return J({ error: "Número de socio o clave incorrectos" }, 401);
        if (s.registered) return J({ error: "Este número ya está registrado. Pedile al administrador que lo restablezca." }, 409);
        const dir = str(b.dir, 120);
        if (!dir) return J({ error: "Falta la dirección" }, 400);
        const token = rnd(24);
        Object.assign(s, { registered: true, tokenHash: await sha(token), sid: rnd(8), dir, fam: (Array.isArray(b.fam) ? b.fam : []).slice(0, 10).map(x => str(x, 60)).filter(Boolean), tel: str(b.tel, 15).replace(/\D/g, ""), ci: str(b.ci, 12).replace(/\D/g, ""), fcm: b.fcm ? [str(b.fcm, 400)] : [] });
        await put(env, "socios", num, s); sc = null;
        return J({ token });
      }

      if (p === "/inbox") {
        const s = await who(); if (!s) return J({ error: "Sesión inválida" }, 401);
        const rs = (await ringsOf(env, s.num)).sort((a, c) => c.t - a.t).slice(0, 80).map(r => r.reply ? { ...r, audio: null } : r);
        return J({ me: { nombre: s.nombre, num: s.num, dir: s.dir, fam: s.fam || [], tel: s.tel || "" }, rings: rs });
      }

      if (p === "/update") {
        const s = await who(); if (!s) return J({ error: "Sesión inválida" }, 401);
        if (b.dir !== undefined) s.dir = str(b.dir, 120) || s.dir;
        if (b.fam !== undefined) s.fam = (Array.isArray(b.fam) ? b.fam : []).slice(0, 10).map(x => str(x, 60)).filter(Boolean);
        if (b.tel !== undefined) s.tel = str(b.tel, 15).replace(/\D/g, "");
        if (b.ci !== undefined) s.ci = str(b.ci, 12).replace(/\D/g, "");
        if (b.fcm) s.fcm = [...new Set([...(s.fcm || []), str(b.fcm, 400)])].slice(-5);
        await put(env, "socios", s.num, s); sc = null;
        return J({ ok: true });
      }

      if (p === "/reply") {
        const s = await who(); if (!s) return J({ error: "Sesión inválida" }, 401);
        if (!/^[0-9a-f]{32}$/.test(b.id || "")) return J({ error: "Aviso inválido" }, 400);
        const r = await get(env, "timbres", b.id);
        if (!r || r.to !== s.num) return J({ error: "No encontrado" }, 404);
        r.reply = str(b.text, 80) || "Ya voy"; r.callOk = !!b.callOk; r.audio = null;
        await put(env, "timbres", r.id, r, s.num);
        return J({ ok: true });
      }

      if (p.startsWith("/admin/")) {
        if (limited(ip + "adm", 20, 600000)) return J({ error: "Demasiados intentos" }, 429);
        if (!b.pass || !env.ADMIN_PASS || await sha(b.pass) !== await sha(env.ADMIN_PASS)) return J({ error: "Clave de administrador incorrecta" }, 401);
        if (p === "/admin/import") {
          const rows = (Array.isArray(b.rows) ? b.rows : []).slice(0, 500);
          let n = 0;
          for (const r of rows) {
            const num = String(parseInt(r.num, 10));
            const nombre = str(r.nombre, 80);
            if (num === "NaN" || !nombre) continue;
            const clave = str(r.clave, 40) || "COVIDE" + num.padStart(4, "0");
            const s = (await get(env, "socios", num)) || { num };
            s.nombre = nombre; s.hash = await sha(num + "|" + clave.toUpperCase());
            await put(env, "socios", num, s); n++;
          }
          sc = null;
          return J({ ok: n });
        }
        if (p === "/admin/list") {
          const l = (await socios(env, true)).map(s => ({ num: s.num, nombre: s.nombre, registered: !!s.registered })).sort((a, c) => a.num - c.num);
          return J({ socios: l });
        }
        if (p === "/admin/doors") return J({ doors: await doorsMap(env, true) });
        if (p === "/admin/door") {
          const id = str(b.id, 3).toUpperCase(), nombre = str(b.nombre, 60);
          if (!/^[A-Z0-9]{1,3}$/.test(id)) return J({ error: "Letra inválida" }, 400);
          const cur = await doorsMap(env, true);
          if (!(await list(env, "accesos")).length) for (const k in cur) await put(env, "accesos", k, { id: k, nombre: cur[k] });
          if (b.remove) await fs(env, "DELETE", `/accesos/${id}`);
          else { if (!nombre) return J({ error: "Falta el nombre" }, 400); await put(env, "accesos", id, { id, nombre }); }
          dc = null;
          return J({ doors: await doorsMap(env, true) });
        }
        if (p === "/admin/reset") {
          const num = String(parseInt(b.num, 10));
          const s = await get(env, "socios", num);
          if (!s) return J({ error: "No existe" }, 404);
          Object.assign(s, { registered: false, tokenHash: "", fcm: [] }); delete s.sid;
          await put(env, "socios", num, s); sc = null;
          return J({ ok: true });
        }
      }
      return J({ error: "No encontrado" }, 404);
    } catch (e) {
      return J({ error: "Error del servidor" }, 500);
    }
  }
};
