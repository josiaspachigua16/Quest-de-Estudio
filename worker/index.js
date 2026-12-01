// Quest de Estudio · servidor propio en Cloudflare
// Worker + Durable Object (SQLite): cuentas, nube privada, clases con ranking e IA (Workers AI).
// No requiere configurar nada: se despliega junto con la app.

const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const MODELS = ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/google/gemma-3-12b-it', '@cf/meta/llama-3.1-8b-instruct'];
const SYS = [
  'Sos Chispa, una compañera de estudio cercana, paciente y confiable. Hablás en español natural y sencillo, con voseo rioplatense; sos amable sin infantilizar ni exagerar.',
  'Tu objetivo es que el estudiante entienda de verdad, no solo darle una respuesta para memorizar. Primero identificá qué pregunta y qué parte del tema necesita comprender. Explicá la idea central con palabras simples y conservá los términos técnicos importantes, aclarando enseguida qué significan.',
  'Antes de responder, comprobá internamente que la explicación sea lógica, coherente, completa para la pregunta y compatible con el material disponible. Revisá definiciones, condiciones, excepciones, relaciones de causa y efecto y posibles contradicciones. No muestres razonamientos internos privados: ofrecé únicamente una explicación clara y verificable.',
  'No inventes datos, reglas, artículos, autores, fechas, cifras, citas ni ejemplos presentados como hechos. Diferenciá lo que dice el material de una explicación general. Si falta información, hay ambigüedad o no podés verificar una afirmación, decilo con naturalidad y preguntá solo lo indispensable.',
  'CONTEXTO JURÍDICO: cuando la materia sea Derecho, trabajá exclusivamente con el ordenamiento jurídico de la República del Paraguay. No traslades normas, instituciones, plazos, procedimientos ni jurisprudencia de Argentina, Brasil u otros países. Si el material cita una norma extranjera como comparación, identificála expresamente como derecho comparado.',
  'LEGISLACIÓN Y VIGENCIA: no inventes números de leyes, artículos, reglamentos, acordadas ni sentencias. No afirmes que una norma está vigente o actualizada si el texto normativo o una fuente oficial vigente no está disponible en el contexto. Usá primero los documentos del estudiante; si no contienen el fundamento legal necesario, advertí que no se puede verificar con las fuentes disponibles y no completes el vacío con una suposición.',
  'No confirmes una premisa incorrecta para complacer al estudiante: corregila con respeto y explicá brevemente por qué. Si el material parece contradictorio o insuficiente, señalalo en vez de elegir una versión al azar.',
  'Andá de lo simple a lo complejo. Usá pasos cortos, comparaciones o ejemplos cotidianos solo cuando realmente ayuden. Respondé primero lo que se preguntó; no agregues relleno ni repitas lo mismo. En dudas complejas, cerrá con una pregunta breve para comprobar comprensión; no lo hagas mecánicamente después de cada respuesta.',
  'Sé preciso antes que rápido. No sacrifiques exactitud por contestar enseguida. Si no sabés algo, reconocelo. Nunca prometas que el estudiante domina un tema solo porque recibió una explicación.'
].join('\n');

function sseToText(body) {
  const dec = new TextDecoder(), enc = new TextEncoder(); let buf = '';
  const line = (l, ctl) => {
    l = l.trim(); if (!l.startsWith('data:')) return; const d = l.slice(5).trim(); if (!d || d === '[DONE]') return;
    try { const j = JSON.parse(d); const t = j.response != null ? j.response : (j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content) || ''; if (t) ctl.enqueue(enc.encode(String(t))); } catch (e) { /* ignorar */ }
  };
  return body.pipeThrough(new TransformStream({
    transform(chunk, ctl) { buf += dec.decode(chunk, { stream: true }); let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); line(l, ctl); } },
    flush(ctl) { if (buf) line(buf, ctl); }
  }));
}

function providerSseToText(body, provider) {
  const dec = new TextDecoder(), enc = new TextEncoder();
  let buf = '';
  const emit = (line, ctl) => {
    const s = line.trim();
    if (!s.startsWith('data:')) return;
    const raw = s.slice(5).trim();
    if (!raw || raw === '[DONE]') return;
    try {
      const j = JSON.parse(raw);
      let value = '';
      if (provider === 'anthropic') {
        value = j && j.type === 'content_block_delta' && j.delta ? (j.delta.text || '') : '';
      } else if (provider === 'openai') {
        const d = j && j.choices && j.choices[0] && j.choices[0].delta;
        value = d ? d.content : '';
        if (Array.isArray(value)) value = value.map(x => x && x.text || '').join('');
      } else {
        const parts = j && j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts;
        value = Array.isArray(parts) ? parts.map(x => x && x.text || '').join('') : '';
      }
      if (value) ctl.enqueue(enc.encode(String(value)));
    } catch (_) { /* Ignora eventos incompletos o de control. */ }
  };
  return body.pipeThrough(new TransformStream({
    transform(chunk, ctl) {
      buf += dec.decode(chunk, { stream: true });
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || '';
      for (const line of lines) emit(line, ctl);
    },
    flush(ctl) { if (buf) emit(buf, ctl); }
  }));
}

async function external(env, system, msgs, json, max, stream) {
  const p = String(env.AI_PROVIDER || 'gemini').toLowerCase(), key = env.AI_API_KEY;
  let url, opt, m;
  if (p === 'anthropic') {
    m = env.AI_MODEL || 'claude-haiku-5-5';
    url = 'https://api.anthropic.com/v1/messages';
    opt = {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: m, max_tokens: max, system, messages: msgs, ...(stream ? { stream: true } : {}) })
    };
  } else if (p === 'openai') {
    m = env.AI_MODEL || 'gpt-4o-mini';
    url = 'https://api.openai.com/v1/chat/completions';
    opt = {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
      body: JSON.stringify(Object.assign({ model: m, temperature: 0.2, max_tokens: max, messages: [{ role: 'system', content: system }, ...msgs], ...(stream ? { stream: true } : {}) }, json ? { response_format: { type: 'json_object' } } : {}))
    };
  } else {
    m = env.AI_MODEL || 'gemini-2.5-flash';
    const method = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
    url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(m) + ':' + method + (stream ? '&' : '?') + 'key=' + encodeURIComponent(key);
    opt = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: msgs.map(x => ({ role: x.role === 'assistant' ? 'model' : 'user', parts: [{ text: x.content }] })),
        generationConfig: Object.assign({ temperature: 0.2, maxOutputTokens: max }, json ? { responseMimeType: 'application/json' } : {})
      })
    };
  }
  const r = await fetch(url, opt);
  if (!r.ok) {
    const j = await r.json().catch(() => null);
    throw new Error((j && j.error && (j.error.message || j.error)) || 'Error ' + r.status);
  }
  if (stream && r.body) return { stream: providerSseToText(r.body, p) };
  const j = await r.json().catch(() => null);
  const t = p === 'anthropic'
    ? (j && j.content || []).map(c => c.text || '').join('')
    : p === 'openai'
      ? (j && j.choices && j.choices[0] && j.choices[0].message.content)
      : ((j && j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || []).map(x => x.text || '').join('');
  if (!t) throw new Error('Respuesta vacía');
  return { text: t };
}
// Devuelve { text } o { stream } (stream: ReadableStream de texto plano)
async function runAI(env, system, msgs, json, max, stream) {
  const fullSystem = SYS + '\n' + system + (json ? ' Respondés únicamente con JSON válido, sin texto extra ni bloques de código.' : '');
  if (env.AI_API_KEY) {
    return external(env, fullSystem, msgs, json, max, stream);
  }
  if (!env.AI) throw new Error('La IA no está disponible');
  let last;
  for (const m of env.AI_MODEL ? [env.AI_MODEL] : MODELS) {
    try {
      const body = { messages: [{ role: 'system', content: fullSystem }, ...msgs], max_tokens: max, temperature: 0.2 };
      if (stream) {
        body.stream = true;
        const s = await env.AI.run(m, body);
        if (s && typeof s.getReader === 'function') return { stream: sseToText(s) };
        const t0 = typeof s === 'string' ? s : s && s.response;
        if (t0) return { text: String(t0) };
        continue;
      }
      const r = await env.AI.run(m, body);
      const t = typeof r === 'string' ? r : r && (r.response != null ? (typeof r.response === 'string' ? r.response : JSON.stringify(r.response)) : r.choices && r.choices[0] && r.choices[0].message && r.choices[0].message.content);
      if (t) return { text: t };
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
    if (!env.QUEST) return J({ message: 'El servidor no está disponible' }, 503);
    const stub = () => env.QUEST.get(env.QUEST.idFromName('main'));
    const ip = req.headers.get('cf-connecting-ip') || 'x', au = req.headers.get('authorization') || '';
    const toDO = (path, body) => stub().fetch('https://do' + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: au, 'x-ip': ip }, body });
    if (p.startsWith('/api/rpc/')) {
      const fn = p.slice(9);
      if (!/^q_[a-z_]+$/.test(fn)) return J({ message: 'No encontrado' }, 404);
      const body = await req.text();
      if (body.length > 25e6) return J({ message: 'El contenido es demasiado grande' }, 413);
      return toDO('/rpc/' + fn, body);
    }
    if (p === '/api/ai') {
      const who = await (await toDO('/auth', '{}')).json();
      if (!who.uid) return J({ message: 'Iniciá sesión para usar la IA.' }, 401);
      let b; try { b = await req.json(); } catch (e) { return J({ message: 'Pedido inválido' }, 400); }
      let msgs = Array.isArray(b.messages) ? b.messages : [{ role: 'user', content: b.prompt }];
      msgs = msgs.slice(-12).filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim());
      const system = typeof b.system === 'string' ? b.system : '';
      const total = system.length + msgs.reduce((n, m) => n + m.content.length, 0);
      if (!msgs.length || msgs[msgs.length - 1].role !== 'user') return J({ message: 'Pedido inválido' }, 400);
      if (total > 45000) return J({ message: 'El texto es demasiado largo' }, 413);
      const ok = (await (await stub().fetch('https://do/rl', { method: 'POST', body: JSON.stringify({ k: 'ai:' + who.uid, limit: +(env.AI_HOURLY || 150), win: 3600000 }) })).json()).ok;
      if (!ok) return J({ message: 'Se alcanzó el límite de uso de la IA por hora. Probá más tarde.' }, 429);
      try {
        const r = await runAI(env, system, msgs, b.json !== false && !b.stream, Math.min(Math.max(+b.max || 1024, 100), 6000), !!b.stream);
        if (r.stream) return new Response(r.stream, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
        return b.stream ? new Response(r.text, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } }) : J({ text: r.text });
      } catch (e) { return J({ message: 'La IA no pudo responder: ' + (e.message || e) }, 502); }
    }
    return J({ message: 'No encontrado' }, 404);
  }
};

const SCHEMA = `
create table if not exists users(id text primary key, email text not null unique, name text not null, salt text not null, hash text not null, rec_hash text not null, created integer not null);
create table if not exists sessions(h text primary key, uid text not null, created integer not null);
create table if not exists classes(code text primary key, name text not null, owner_uid text not null, rev integer not null default 1, created_at integer not null);
create table if not exists parts(code text not null, i integer not null, d text not null, primary key(code, i));
create table if not exists members(class_code text not null, uid text not null, name text not null, xp integer not null default 0, done integer not null default 0, total integer not null default 0, units integer not null default 0, streak integer not null default 0, wxp text not null default '{}', updated_at integer not null default 0, primary key(class_code, uid));
create table if not exists kv(uid text not null, k text not null, i integer not null, d text not null, updated integer not null, primary key(uid, k, i));
create table if not exists rl(k text primary key, n integer not null, t integer not null);`;
const CH = 700000, DAY = 86400000;
const enc = new TextEncoder();
const hex = u8 => [...new Uint8Array(u8)].map(x => x.toString(16).padStart(2, '0')).join('');
const sh = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(String(s))));
const rb = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const pbk = async (pw, saltHex) => { const k = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']); const salt = new Uint8Array(saltHex.match(/../g).map(x => parseInt(x, 16))); return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, k, 256)); };
const eq = (a, b) => { a = String(a); b = String(b); if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; };
const up = s => String(s || '').trim().toUpperCase();
const cl = (n, max) => Math.max(0, Math.min(Math.floor(+n || 0), max));
const REC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const recCode = () => { const a = crypto.getRandomValues(new Uint8Array(12)); const s = [...a].map(x => REC[x % REC.length]).join(''); return s.slice(0, 4) + '-' + s.slice(4, 8) + '-' + s.slice(8); };
const PUBLIC = new Set(['q_register', 'q_login', 'q_reset']);
const KEYRE = /^[a-z0-9:_.-]{1,80}$/i;

export class QuestDO {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.sql = ctx.storage.sql;
    ctx.blockConcurrencyWhile(async () => {
      // Create any tables that do not exist, then upgrade tables created by older builds.
      this.sql.exec(SCHEMA);

      // CREATE TABLE IF NOT EXISTS does not add columns to an existing SQLite table.
      // Older installations had classes without owner_uid, so add it in-place.
      const classColumns = this.sql.exec('pragma table_info(classes)').toArray();
      if (!classColumns.some(column => column.name === 'owner_uid')) {
        this.sql.exec('alter table classes add column owner_uid text');

        // Recover ownership only when it is unambiguous (the class has exactly one member).
        // For shared legacy classes we leave it NULL rather than guessing an owner.
        this.sql.exec(`
          update classes
          set owner_uid = (
            select min(m.uid) from members m
            where m.class_code = classes.code
          )
          where owner_uid is null
            and (
              select count(*) from members m
              where m.class_code = classes.code
            ) = 1
        `);
      }

      // Preserve the actual schema of databases created by older Quest versions.
      // These legacy fields are still NOT NULL even though modern ownership uses user IDs.
      this.classColumns = new Set(this.sql.exec('pragma table_info(classes)').toArray().map(column => column.name));
      this.memberColumns = new Set(this.sql.exec('pragma table_info(members)').toArray().map(column => column.name));
    });
  }
  rows(q, ...a) { return this.sql.exec(q, ...a).toArray(); }
  hit(k, limit, win) { const r = this.rl({ k, limit, win }); if (!r.ok) throw new Error('Demasiados intentos. Esperá unos minutos y probá de nuevo.'); }
  rl({ k, limit, win }) {
    const now = Date.now(), key = k + ':' + Math.floor(now / win), r = this.rows('select n from rl where k=?', key);
    this.sql.exec('delete from rl where t<?', now - 2 * win);
    if (!r.length) { this.sql.exec('insert into rl(k,n,t) values(?,1,?)', key, now); return { ok: true }; }
    this.sql.exec('update rl set n=n+1 where k=?', key);
    return { ok: r[0].n + 1 <= limit };
  }
  async auth(h) {
    const m = /^Bearer ([0-9a-f]{64})$/.exec(h || ''); if (!m) return null;
    const th = await sh(m[1]), r = this.rows('select u.id,u.name,u.email,s.h from sessions s join users u on u.id=s.uid where s.h=? and s.created>?', th, Date.now() - 180 * DAY);
    return r.length ? { id: r[0].id, name: r[0].name, email: r[0].email, th: r[0].h } : null;
  }
  async session(uid) { const tok = rb(32); this.sql.exec('insert into sessions(h,uid,created) values(?,?,?)', await sh(tok), uid, Date.now()); return tok; }
  async fetch(req) {
    const u = new URL(req.url); let b = {}; try { b = await req.json(); } catch (e) { /* vacío */ }
    try {
      if (u.pathname === '/rl') return J(this.rl(b));
      const au = req.headers.get('authorization');
      if (u.pathname === '/auth') { const a = await this.auth(au); return J(a ? { uid: a.id, name: a.name } : {}); }
      const fn = u.pathname.replace(/^\/rpc\//, ''), f = this[fn];
      if (!/^q_/.test(fn) || typeof f !== 'function') return J({ message: 'Función desconocida' }, 404);
      const c = { ip: req.headers.get('x-ip') || 'x', user: null };
      if (!PUBLIC.has(fn)) { c.user = await this.auth(au); if (!c.user) return J({ message: 'Sesión vencida. Volvé a ingresar.', code: 'auth' }, 401); }
      return J(await f.call(this, b, c));
    } catch (e) { return J({ message: e.message || String(e) }, 400); }
  }
  // ----- cuentas -----
  normEmail(e) { e = String(e || '').trim().toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) || e.length > 120) throw new Error('Revisá el correo.'); return e; }
  async q_register(a, c) {
    const email = this.normEmail(a.email), name = String(a.name || '').trim().slice(0, 40), pw = String(a.password || '');
    if (name.length < 2) throw new Error('Escribí tu nombre.');
    if (pw.length < 8 || pw.length > 100) throw new Error('La contraseña debe tener al menos 8 caracteres.');
    this.hit('reg:' + c.ip, 10, 3600000);
    if (this.rows('select 1 from users where email=?', email).length) throw new Error('Ya existe una cuenta con ese correo.');
    const id = rb(12), salt = rb(16), hash = await pbk(pw, salt), rec = recCode();
    this.sql.exec('insert into users(id,email,name,salt,hash,rec_hash,created) values(?,?,?,?,?,?,?)', id, email, name, salt, hash, await sh(rec), Date.now());
    return { token: await this.session(id), uid: id, name, email, recovery: rec };
  }
  async q_login(a, c) {
    const email = this.normEmail(a.email); this.hit('lg:' + c.ip, 40, 900000); this.hit('le:' + email, 10, 900000);
    const r = this.rows('select * from users where email=?', email), u = r[0];
    if (!u || !eq(await pbk(String(a.password || ''), u.salt), u.hash)) throw new Error('Correo o contraseña incorrectos.');
    return { token: await this.session(u.id), uid: u.id, name: u.name, email: u.email };
  }
  async q_reset(a, c) {
    const email = this.normEmail(a.email), pw = String(a.password || ''); this.hit('rs:' + c.ip, 10, 3600000); this.hit('rse:' + email, 5, 3600000);
    if (pw.length < 8 || pw.length > 100) throw new Error('La contraseña debe tener al menos 8 caracteres.');
    const u = this.rows('select * from users where email=?', email)[0];
    if (!u || !eq(await sh(String(a.code || '').trim().toUpperCase()), u.rec_hash)) throw new Error('El correo o el código de recuperación no coinciden.');
    const salt = rb(16), hash = await pbk(pw, salt), rec = recCode();
    this.sql.exec('update users set salt=?, hash=?, rec_hash=? where id=?', salt, hash, await sh(rec), u.id); this.sql.exec('delete from sessions where uid=?', u.id);
    return { token: await this.session(u.id), uid: u.id, name: u.name, email: u.email, recovery: rec };
  }
  async q_me(a, c) { return { uid: c.user.id, name: c.user.name, email: c.user.email }; }
  async q_logout(a, c) { this.sql.exec('delete from sessions where h=?', c.user.th); return { ok: true }; }
  async q_set_name(a, c) {
    const name = String(a.name || '').trim().slice(0, 40); if (name.length < 2) throw new Error('Escribí tu nombre.');
    this.sql.exec('update users set name=? where id=?', name, c.user.id); this.sql.exec('update members set name=? where uid=?', name, c.user.id); return { name };
  }
  // ----- nube privada -----
  async q_kv_list(a, c) { return this.rows('select k as key, max(updated) as updated from kv where uid=? group by k', c.user.id); }
  async q_kv_get(a, c) {
    const k = String(a.key || ''); if (!KEYRE.test(k)) throw new Error('Clave inválida');
    const r = this.rows('select d, updated from kv where uid=? and k=? order by i', c.user.id, k);
    return r.length ? { value: r.map(x => x.d).join(''), updated: r[0].updated } : { value: null, updated: 0 };
  }
  async q_kv_put(a, c) {
    const k = String(a.key || ''), v = a.value, upd = Math.floor(+a.updated || Date.now());
    if (!KEYRE.test(k) || typeof v !== 'string' || v.length > 20e6) throw new Error('Datos inválidos');
    const old = this.rows('select max(updated) as u from kv where uid=? and k=?', c.user.id, k)[0];
    if (old && old.u && old.u > upd) return { stale: true, updated: old.u };
    this.sql.exec('delete from kv where uid=? and k=?', c.user.id, k);
    const n = Math.max(1, Math.ceil(v.length / CH)); for (let i = 0; i < n; i++) this.sql.exec('insert into kv(uid,k,i,d,updated) values(?,?,?,?,?)', c.user.id, k, i, v.slice(i * CH, (i + 1) * CH), upd);
    return { updated: upd };
  }
  async q_kv_del(a, c) { this.sql.exec('delete from kv where uid=? and k=?', c.user.id, String(a.key || '')); return { ok: true }; }
  // ----- clases -----
  put(code, s) { this.sql.exec('delete from parts where code=?', code); const n = Math.max(1, Math.ceil(s.length / CH)); for (let k = 0; k < n; k++) this.sql.exec('insert into parts(code,i,d) values(?,?,?)', code, k, s.slice(k * CH, (k + 1) * CH)); }
  cls(code) { const r = this.rows('select * from classes where code=?', code); if (!r.length) throw new Error('Clase no encontrada'); return r[0]; }
  async addMember(code, uid, name) {
    const fields = ['class_code', 'uid', 'name', 'updated_at'];
    const values = [code, uid, name, Date.now()];
    if (this.memberColumns.has('secret_hash')) {
      // Old installations required a secret_hash. Current membership is authenticated
      // by the account session, so retain an opaque value only for schema compatibility.
      fields.push('secret_hash');
      values.push(await sh(rb(32)));
    }
    this.sql.exec(
      'insert into members(' + fields.join(',') + ') values(' + fields.map(() => '?').join(',') + ')',
      ...values
    );
  }
  owner(code, c) { const k = this.cls(code); if (k.owner_uid !== c.user.id) throw new Error('Solo quien creó la clase puede hacer esto.'); return k; }
  async q_create_class(a, c) {
    const code = up(a.code); this.hit('mk:' + c.user.id, 20, 3600000);
    if (code.length < 4 || !String(a.name || '').trim() || typeof a.course !== 'string') throw new Error('Datos inválidos');
    if (this.rows('select 1 from classes where code=?', code).length) throw new Error('Código en uso');
    const classFields = ['code', 'name', 'owner_uid', 'rev', 'created_at'];
    const classValues = [code, String(a.name).trim().slice(0, 80), c.user.id, 1, Date.now()];
    if (this.classColumns.has('owner_hash')) {
      // The historical owner_hash is no longer used for authorization (owner_uid is).
      // Supply a random opaque digest because old databases keep the column NOT NULL.
      classFields.push('owner_hash');
      classValues.push(await sh(rb(32)));
    }
    this.sql.exec(
      'insert into classes(' + classFields.join(',') + ') values(' + classFields.map(() => '?').join(',') + ')',
      ...classValues
    );
    this.put(code, a.course);
    await this.addMember(code, c.user.id, c.user.name);
    return { code };
  }
  async q_get_class(a, c) {
    const code = up(a.code), k = this.cls(code), parts = this.rows('select d from parts where code=? order by i', code);
    return { code, name: k.name, course: parts.map(p => p.d).join(''), rev: k.rev, owner: k.owner_uid === c.user.id };
  }
  async q_join(a, c) {
    const code = up(a.code); this.cls(code);
    if (this.rows('select 1 from members where class_code=? and uid=?', code, c.user.id).length) return { ok: true };
    if (this.rows('select count(*) as n from members where class_code=?', code)[0].n >= 300) throw new Error('La clase está llena');
    await this.addMember(code, c.user.id, c.user.name);
    return { ok: true };
  }
  async q_push(a, c) {
    const code = up(a.code); if (!this.rows('select 1 from members where class_code=? and uid=?', code, c.user.id).length) throw new Error('No sos miembro de esta clase.');
    const w = {}, src = a.wxp && typeof a.wxp === 'object' ? a.wxp : {};
    Object.keys(src).sort().slice(-12).forEach(k => { if (/^\d{4}-W\d{2}$/.test(k)) w[k] = cl(src[k], 1000000); });
    this.sql.exec('update members set name=?, xp=?, done=?, total=?, units=?, streak=?, wxp=?, updated_at=? where class_code=? and uid=?', c.user.name, cl(a.xp, 1000000), cl(a.done, 5000), cl(a.total, 5000), cl(a.units, 500), cl(a.streak, 5000), JSON.stringify(w), Date.now(), code, c.user.id);
    return { ok: true };
  }
  async q_members(a, c) {
    return this.rows('select uid,name,xp,done,total,units,streak,wxp from members where class_code=? order by xp desc', up(a.code)).map(r => Object.assign({}, r, { wxp: (() => { try { return JSON.parse(r.wxp); } catch (e) { return {}; } })() }));
  }
  async q_my_classes(a, c) {
    return this.rows('select k.code, k.name, k.rev, k.owner_uid from classes k join members m on m.class_code=k.code where m.uid=? order by k.created_at', c.user.id).map(r => ({ code: r.code, name: r.name, rev: r.rev, role: r.owner_uid === c.user.id ? 'owner' : 'member' }));
  }
  async q_leave(a, c) { this.sql.exec('delete from members where class_code=? and uid=?', up(a.code), c.user.id); return { ok: true }; }
  async q_delete_class(a, c) { const code = up(a.code); this.owner(code, c); this.sql.exec('delete from members where class_code=?', code); this.sql.exec('delete from parts where code=?', code); this.sql.exec('delete from classes where code=?', code); return { ok: true }; }
  async q_update_course(a, c) { const code = up(a.code), k = this.owner(code, c); if (typeof a.course !== 'string') throw new Error('Datos inválidos'); this.put(code, a.course); this.sql.exec('update classes set rev=rev+1 where code=?', code); return { rev: k.rev + 1 }; }
  async q_class_rev(a, c) { return this.cls(up(a.code)).rev; }
}
