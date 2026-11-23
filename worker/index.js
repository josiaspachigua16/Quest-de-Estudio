// Quest de Estudio · servidor propio en Cloudflare (Worker + Durable Object con SQLite + Workers AI)
// No requiere configurar nada: las clases y la IA vienen incluidas al desplegar el repositorio.

const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const MODELS = ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/google/gemma-3-12b-it', '@cf/meta/llama-3.1-8b-instruct'];

async function runAI(env, prompt, json, max) {
  // Opción de mayor calidad: definir AI_API_KEY (y AI_PROVIDER = gemini | anthropic | openai) como secreto del Worker.
  if (env.AI_API_KEY) {
    const p = String(env.AI_PROVIDER || 'gemini').toLowerCase(), key = env.AI_API_KEY;
    let url, opt, m;
    if (p === 'anthropic') {
      m = env.AI_MODEL || 'claude-haiku-5-5'; url = 'https://api.anthropic.com/v1/messages';
      opt = { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' }, body: JSON.stringify({ model: m, max_tokens: max, messages: [{ role: 'user', content: prompt }] }) };
    } else if (p === 'openai') {
      m = env.AI_MODEL || 'gpt-4o-mini'; url = 'https://api.openai.com/v1/chat/completions';
      opt = { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key }, body: JSON.stringify(Object.assign({ model: m, temperature: 0.3, max_tokens: max, messages: [{ role: 'user', content: prompt }] }, json ? { response_format: { type: 'json_object' } } : {})) };
    } else {
      m = env.AI_MODEL || 'gemini-2.5-flash'; url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(m) + ':generateContent?key=' + encodeURIComponent(key);
      opt = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: Object.assign({ temperature: 0.3, maxOutputTokens: max }, json ? { responseMimeType: 'application/json' } : {}) }) };
    }
    const r = await fetch(url, opt), j = await r.json().catch(() => null);
    if (!r.ok) throw new Error((j && j.error && (j.error.message || j.error)) || 'Error ' + r.status);
    const t = p === 'anthropic' ? (j.content || []).map(c => c.text || '').join('')
      : p === 'openai' ? (j.choices && j.choices[0] && j.choices[0].message.content)
      : ((j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || []).map(x => x.text || '').join('');
    if (!t) throw new Error('Respuesta vacía');
    return t;
  }
  if (!env.AI) throw new Error('La IA no está disponible');
  let last;
  for (const m of env.AI_MODEL ? [env.AI_MODEL] : MODELS) {
    try {
      const r = await env.AI.run(m, { messages: [{ role: 'system', content: 'Respondés siempre en español. ' + (json ? 'Respondés únicamente con JSON válido, sin texto extra ni bloques de código.' : '') }, { role: 'user', content: prompt }], max_tokens: max, temperature: 0.3 });
      const t = typeof r === 'string' ? r : r && (r.response != null ? (typeof r.response === 'string' ? r.response : JSON.stringify(r.response)) : r.choices && r.choices[0] && r.choices[0].message && r.choices[0].message.content);
      if (t) return t;
    } catch (e) { last = e; }
  }
  throw last || new Error('La IA no respondió');
}

export default {
  async fetch(req, env) {
    const u = new URL(req.url), p = u.pathname;
    if (!p.startsWith('/api/')) return env.ASSETS.fetch(req);
    if (p === '/api/health') return J({ ok: true, db: !!env.QUEST, ai: !!(env.AI || env.AI_API_KEY) });
    if (req.method !== 'POST') return J({ message: 'Método no permitido' }, 405);
    const org = req.headers.get('origin');
    if (org) { try { if (new URL(org).host !== u.host) return J({ message: 'Origen no permitido' }, 403); } catch (e) { return J({ message: 'Origen no permitido' }, 403); } }
    if (!env.QUEST) return J({ message: 'Servidor de clases no disponible' }, 503);
    const stub = () => env.QUEST.get(env.QUEST.idFromName('main'));
    const ip = req.headers.get('cf-connecting-ip') || 'x';
    const rl = async (k, limit, win) => (await (await stub().fetch('https://do/rl', { method: 'POST', body: JSON.stringify({ k: k + ':' + ip, limit, win }) })).json()).ok;
    if (p.startsWith('/api/rpc/')) {
      const fn = p.slice(9);
      if (!/^q_[a-z_]+$/.test(fn)) return J({ message: 'No encontrado' }, 404);
      const body = await req.text();
      if (body.length > 25e6) return J({ message: 'El contenido es demasiado grande' }, 413);
      if (fn === 'q_create_class' && !(await rl('mk', 20, 3600000))) return J({ message: 'Demasiadas clases creadas. Probá más tarde.' }, 429);
      return stub().fetch('https://do/rpc/' + fn, { method: 'POST', body });
    }
    if (p === '/api/ai') {
      let b; try { b = await req.json(); } catch (e) { return J({ message: 'Pedido inválido' }, 400); }
      const prompt = String(b.prompt || '');
      if (!prompt || prompt.length > 40000) return J({ message: 'El texto es demasiado largo' }, 413);
      if (!(await rl('ai', +(env.AI_HOURLY || 150), 3600000))) return J({ message: 'Se alcanzó el límite de uso de la IA por hora. Probá más tarde.' }, 429);
      try { return J({ text: await runAI(env, prompt, b.json !== false, Math.min(Math.max(+b.max || 2048, 200), 6000)) }); }
      catch (e) { return J({ message: 'La IA no pudo responder: ' + (e.message || e) }, 502); }
    }
    return J({ message: 'No encontrado' }, 404);
  }
};

const SCHEMA = `
create table if not exists classes(code text primary key, name text not null, owner_name text, owner_hash text not null, rev integer not null default 1, created_at integer not null);
create table if not exists parts(code text not null, i integer not null, d text not null, primary key(code, i));
create table if not exists members(class_code text not null, uid text not null, secret_hash text not null, name text not null, xp integer not null default 0, done integer not null default 0, total integer not null default 0, units integer not null default 0, streak integer not null default 0, wxp text not null default '{}', updated_at integer not null default 0, primary key(class_code, uid));
create table if not exists rl(k text primary key, n integer not null, t integer not null);`;
const CH = 700000;
const sh = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(s))))].map(x => x.toString(16).padStart(2, '0')).join('');
const up = s => String(s || '').trim().toUpperCase();
const cl = (n, max) => Math.max(0, Math.min(Math.floor(+n || 0), max));

export class QuestDO {
  constructor(ctx, env) { this.ctx = ctx; this.sql = ctx.storage.sql; ctx.blockConcurrencyWhile(async () => { this.sql.exec(SCHEMA); }); }
  rows(q, ...a) { return this.sql.exec(q, ...a).toArray(); }
  async fetch(req) {
    const u = new URL(req.url), b = await req.json().catch(() => ({}));
    try {
      if (u.pathname === '/rl') return J(this.rl(b));
      const fn = u.pathname.replace(/^\/rpc\//, ''), f = this[fn];
      if (!/^q_/.test(fn) || typeof f !== 'function') return J({ message: 'Función desconocida' }, 404);
      return J(await f.call(this, b));
    } catch (e) { return J({ message: e.message || String(e) }, 400); }
  }
  rl({ k, limit, win }) {
    const now = Date.now(), key = k + ':' + Math.floor(now / win), r = this.rows('select n from rl where k=?', key);
    this.sql.exec('delete from rl where t<?', now - 2 * win);
    if (!r.length) { this.sql.exec('insert into rl(k,n,t) values(?,1,?)', key, now); return { ok: true }; }
    this.sql.exec('update rl set n=n+1 where k=?', key);
    return { ok: r[0].n + 1 <= limit };
  }
  put(code, s) { this.sql.exec('delete from parts where code=?', code); const n = Math.max(1, Math.ceil(s.length / CH)); for (let k = 0; k < n; k++) this.sql.exec('insert into parts(code,i,d) values(?,?,?)', code, k, s.slice(k * CH, (k + 1) * CH)); }
  cls(code) { const r = this.rows('select * from classes where code=?', code); if (!r.length) throw new Error('Clase no encontrada'); return r[0]; }
  async q_create_class(a) {
    const code = up(a.p_code);
    if (code.length < 4 || !String(a.p_name || '').trim() || String(a.p_secret || '').length < 16 || typeof a.p_course !== 'string') throw new Error('Datos inválidos');
    const h = await sh(a.p_secret);
    if (this.rows('select 1 from classes where code=?', code).length) throw new Error('Código en uso');
    this.sql.exec('insert into classes(code,name,owner_name,owner_hash,rev,created_at) values(?,?,?,?,1,?)', code, String(a.p_name).slice(0, 80), String(a.p_owner_name || '').slice(0, 40), h, Date.now());
    this.put(code, a.p_course);
    return { code };
  }
  async q_get_class(a) {
    const code = up(a.p_code), c = this.cls(code), parts = this.rows('select d from parts where code=? order by i', code);
    return { code, name: c.name, owner_name: c.owner_name, course: parts.map(p => p.d).join(''), rev: c.rev };
  }
  async q_join(a) {
    const code = up(a.p_code); this.cls(code);
    const uid = String(a.p_uid || ''), h = await sh(a.p_secret), name = String(a.p_name || '').trim().slice(0, 40);
    if (uid.length < 8 || String(a.p_secret || '').length < 16 || !name) throw new Error('Datos inválidos');
    const m = this.rows('select secret_hash from members where class_code=? and uid=?', code, uid);
    if (m.length) {
      if (m[0].secret_hash !== h) throw new Error('No autorizado');
      this.sql.exec('update members set name=?, updated_at=? where class_code=? and uid=?', name, Date.now(), code, uid);
    } else {
      if (this.rows('select count(*) as n from members where class_code=?', code)[0].n >= 300) throw new Error('La clase está llena');
      this.sql.exec('insert into members(class_code,uid,secret_hash,name,updated_at) values(?,?,?,?,?)', code, uid, h, name, Date.now());
    }
    return { ok: true };
  }
  async q_push(a) {
    const code = up(a.p_code), uid = String(a.p_uid || ''), h = await sh(a.p_secret), m = this.rows('select secret_hash from members where class_code=? and uid=?', code, uid);
    if (!m.length || m[0].secret_hash !== h) throw new Error('No autorizado');
    const w = {}; const src = a.p_wxp && typeof a.p_wxp === 'object' ? a.p_wxp : {};
    Object.keys(src).sort().slice(-12).forEach(k => { if (/^\d{4}-W\d{2}$/.test(k)) w[k] = cl(src[k], 1000000); });
    this.sql.exec('update members set name=?, xp=?, done=?, total=?, units=?, streak=?, wxp=?, updated_at=? where class_code=? and uid=?',
      String(a.p_name || '').trim().slice(0, 40), cl(a.p_xp, 1000000), cl(a.p_done, 5000), cl(a.p_total, 5000), cl(a.p_units, 500), cl(a.p_streak, 5000), JSON.stringify(w), Date.now(), code, uid);
    return { ok: true };
  }
  async q_members(a) {
    const code = up(a.p_code);
    return this.rows('select uid,name,xp,done,total,units,streak,wxp from members where class_code=? order by xp desc', code).map(r => Object.assign({}, r, { wxp: (() => { try { return JSON.parse(r.wxp); } catch (e) { return {}; } })() }));
  }
  async q_leave(a) {
    const code = up(a.p_code), h = await sh(a.p_secret);
    this.sql.exec('delete from members where class_code=? and uid=? and secret_hash=?', code, String(a.p_uid || ''), h);
    return { ok: true };
  }
  async q_delete_class(a) {
    const code = up(a.p_code), c = this.cls(code);
    if (c.owner_hash !== await sh(a.p_secret)) throw new Error('No autorizado');
    this.sql.exec('delete from members where class_code=?', code); this.sql.exec('delete from parts where code=?', code); this.sql.exec('delete from classes where code=?', code);
    return { ok: true };
  }
  async q_update_course(a) {
    const code = up(a.p_code), c = this.cls(code);
    if (typeof a.p_course !== 'string' || c.owner_hash !== await sh(a.p_secret)) throw new Error('No autorizado');
    this.put(code, a.p_course); this.sql.exec('update classes set rev=rev+1 where code=?', code);
    return { rev: c.rev + 1 };
  }
  async q_class_rev(a) { return this.cls(up(a.p_code)).rev; }
}
