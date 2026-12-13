// api-server.js — authenticated LAN HTTP API for the RelayBot web panel.
// Mirrors the Discord slash-command writes; permission re-checked against the live DB.
const http = require('http');
const db = require('./db/database.js');
const supporters = require('./utils/supporterManager.js');

const SECRET = process.env.RELAY_API_SECRET || '';
const BOT_OWNER_ID = '182938628643749888';
const PORT = 8898, HOST = '192.168.0.14';
const DIRS = ['BOTH', 'SEND_ONLY', 'RECEIVE_ONLY'];

try { db.exec(`CREATE TABLE IF NOT EXISTS panel_audit (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, actor_id TEXT, is_owner INTEGER, action TEXT, params TEXT, result TEXT)`); } catch(e){ console.error('[API] audit table:', e.message); }
const MUTATING = new Set(['set_direction','set_brand','toggle_webhook_relay','set_cross_mentions','set_cross_replies','block','unblock','map_role','kick_server','create_group','delete_group','link_channel','unlink_channel','send_message','supporter_refresh']);
const _auditStmt = db.prepare('INSERT INTO panel_audit (ts, actor_id, is_owner, action, params, result) VALUES (?,?,?,?,?,?)');
const AUDIT_KEEP = 200;
const _auditPruneStmt = db.prepare('DELETE FROM panel_audit WHERE id NOT IN (SELECT id FROM panel_audit ORDER BY id DESC LIMIT ?)');
function audit(a, action, params, out){ try { const p = { ...(params||{}) }; if (p.content) p.content = String(p.content).slice(0,200); if (p.secret) delete p.secret; _auditStmt.run(Date.now(), a.user_id||null, a.is_owner?1:0, action, JSON.stringify(p), JSON.stringify(out).slice(0,500)); _auditPruneStmt.run(AUDIT_KEEP); } catch(e){} }
try { db.exec(`CREATE TABLE IF NOT EXISTS name_cache (id TEXT PRIMARY KEY, kind TEXT, name TEXT, updated_at INTEGER)`); } catch(e){ console.error('[API] name_cache:', e.message); }
const _memName = new Map(); // id -> {name, exp}  (L1, 5 min)
const _nameGetStmt = db.prepare('SELECT name, updated_at FROM name_cache WHERE id=?');
const _nameSetStmt = db.prepare('INSERT INTO name_cache (id, kind, name, updated_at) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET kind=excluded.kind, name=excluded.name, updated_at=excluded.updated_at');
const _NAME_TTL = 7*24*3600*1000; // DB entries refreshed weekly
const _rl = new Map(); // ip -> {count, reset}
const RL_MAX = 240, RL_WIN = 60000; // 240 requests / 60s per IP
function rateLimited(ip){ const now=Date.now(); let e=_rl.get(ip); if(!e||e.reset<now){ e={count:0,reset:now+RL_WIN}; _rl.set(ip,e);} e.count++; if(_rl.size>5000){ for(const [k,v] of _rl){ if(v.reset<now) _rl.delete(k); } } return e.count>RL_MAX; }
function memName(id){ const e=_memName.get(id); if(e && e.exp>Date.now()) return e.name; return undefined; }
function dbName(id){ const r=_nameGetStmt.get(id); if(r && (Date.now()-r.updated_at)<_NAME_TTL) return r.name; return undefined; }
function saveName(id, kind, name){ try{ _nameSetStmt.run(id, kind, name, Date.now()); }catch(e){} _memName.set(id,{name,exp:Date.now()+300000}); }

const groupByName = n => db.prepare('SELECT group_id, group_name, owner_user_id, owner_guild_id, disable_cross_mentions FROM relay_groups WHERE group_name = ?').get(n);
const groupById  = id => db.prepare('SELECT group_id, group_name, owner_user_id, owner_guild_id FROM relay_groups WHERE group_id = ?').get(id);
const chan = id => db.prepare('SELECT channel_id, guild_id, group_id FROM linked_channels WHERE channel_id = ?').get(id);
const admins = a => a.admin_guild_ids || [];
const canGroup = (g, a) => !!g && (a.is_owner || a.user_id === g.owner_user_id || admins(a).includes(g.owner_guild_id));
function canChannel(c, a){ if(!c) return false; if(a.is_owner || admins(a).includes(c.guild_id)) return true; return canGroup(groupById(c.group_id), a); }

async function handle(client, action, p, a){
  switch(action){
    case 'ping': return { ok:true, pong:true };

    case 'set_direction': {
      if(!DIRS.includes(p.direction)) return {error:'bad direction'};
      const g=groupByName(p.group_name); if(!canGroup(g,a)) return {error:'forbidden'};
      return { ok:true, changed: db.prepare('UPDATE linked_channels SET direction=? WHERE channel_id=? AND group_id=?').run(p.direction,p.channel_id,g.group_id).changes };
    }
    case 'set_brand': {
      const c=chan(p.channel_id); if(!canChannel(c,a)) return {error:'forbidden'};
      return { ok:true, changed: db.prepare('UPDATE linked_channels SET brand_name=? WHERE channel_id=?').run((p.name||'').slice(0,40),p.channel_id).changes };
    }
    case 'toggle_webhook_relay': {
      const c=chan(p.channel_id); if(!canChannel(c,a)) return {error:'forbidden'};
      const v=p.value?1:0;
      return { ok:true, process_bot_messages:v, changed: db.prepare('UPDATE linked_channels SET process_bot_messages=? WHERE channel_id=?').run(v,p.channel_id).changes };
    }
    case 'set_cross_mentions': {
      const g=groupByName(p.group_name); if(!canGroup(g,a)) return {error:'forbidden'};
      const v=p.disable?1:0;
      return { ok:true, disable_cross_mentions:v, changed: db.prepare('UPDATE relay_groups SET disable_cross_mentions=? WHERE group_id=?').run(v,g.group_id).changes };
    }
    case 'set_cross_replies': {
      const g=groupByName(p.group_name); if(!canGroup(g,a)) return {error:'forbidden'};
      const v=p.disable?1:0;
      return { ok:true, disable_cross_replies:v, changed: db.prepare('UPDATE relay_groups SET disable_cross_replies=? WHERE group_id=?').run(v,g.group_id).changes };
    }
    case 'block': {
      const g=groupByName(p.group_name); if(!canGroup(g,a)) return {error:'forbidden'};
      return { ok:true, changed: db.prepare("INSERT OR IGNORE INTO group_blacklist (group_id, blocked_id, type) VALUES (?,?,'MANUAL')").run(g.group_id,String(p.target_id)).changes };
    }
    case 'unblock': {
      const g=groupByName(p.group_name); if(!canGroup(g,a)) return {error:'forbidden'};
      return { ok:true, removed: db.prepare('DELETE FROM group_blacklist WHERE group_id=? AND blocked_id=?').run(g.group_id,String(p.target_id)).changes };
    }
    case 'map_role': {
      const g=groupByName(p.group_name); if(!g) return {error:'no such group'};
      if(!(a.is_owner || admins(a).includes(String(p.guild_id)) || canGroup(g,a))) return {error:'forbidden'};
      return { ok:true, changed: db.prepare('INSERT OR REPLACE INTO role_mappings (group_id, guild_id, role_name, role_id) VALUES (?,?,?,?)').run(g.group_id,String(p.guild_id),String(p.common_name),String(p.role_id)).changes };
    }
    case 'kick_server': {
      const g=groupByName(p.group_name); if(!canGroup(g,a)) return {error:'forbidden'};
      const r=db.prepare('DELETE FROM linked_channels WHERE group_id=? AND guild_id=?').run(g.group_id,String(p.server_id));
      db.prepare('DELETE FROM role_mappings WHERE group_id=? AND guild_id=?').run(g.group_id,String(p.server_id));
      return { ok:true, removed:r.changes };
    }
    case 'create_group': {
      const name=String(p.group_name||'').trim(); if(!name) return {error:'name required'};
      const guildId=String(p.owner_guild_id||''); if(!(a.is_owner || admins(a).includes(guildId))) return {error:'forbidden'};
      if(groupByName(name)) return {error:'name taken'};
      db.prepare('INSERT INTO relay_groups (group_name, owner_guild_id, owner_user_id) VALUES (?,?,?)').run(name, guildId, String(a.user_id||BOT_OWNER_ID));
      return { ok:true, created:name };
    }
    case 'delete_group': {
      const g=groupByName(p.group_name); if(!canGroup(g,a)) return {error:'forbidden'};
      return { ok:true, removed: db.prepare('DELETE FROM relay_groups WHERE group_id=?').run(g.group_id).changes };
    }
    case 'unlink_channel': {
      const c=chan(p.channel_id); if(!canChannel(c,a)) return {error:'forbidden'};
      try { const ch=await client.channels.fetch(p.channel_id); const whs=await ch.fetchWebhooks(); for(const w of whs.values()){ if(w.owner && w.owner.id===client.user.id) await w.delete('Relay unlinked via panel'); } } catch(e){}
      return { ok:true, removed: db.prepare('DELETE FROM linked_channels WHERE channel_id=?').run(p.channel_id).changes };
    }
    case 'link_channel': {
      if(chan(p.channel_id)) return {error:'already linked'};
      const g=groupByName(p.group_name); if(!g) return {error:'no such group'};
      const dir = DIRS.includes(p.direction)?p.direction:'BOTH';
      let ch; try{ ch=await client.channels.fetch(p.channel_id); }catch(e){ return {error:'bot cannot see that channel'}; }
      if(!(a.is_owner || admins(a).includes(ch.guildId) || canGroup(g,a))) return {error:'forbidden'};
      let wh; try{ wh=await ch.createWebhook({name:'RelayBot'}); }catch(e){ return {error:'webhook create failed: '+e.message}; }
      db.prepare('INSERT INTO linked_channels (channel_id, guild_id, group_id, webhook_url, direction) VALUES (?,?,?,?,?)').run(p.channel_id, ch.guildId, g.group_id, wh.url, dir);
      const out = { ok:true, linked:p.channel_id, direction:dir };
      const recvN = db.prepare("SELECT COUNT(*) c FROM linked_channels WHERE group_id=? AND guild_id=? AND direction IN ('BOTH','RECEIVE_ONLY')").get(g.group_id, ch.guildId).c;
      if (dir !== 'SEND_ONLY' && recvN > 1) out.warning = `This server now has ${recvN} channels receiving from "${g.group_name}". Every relayed message will post ${recvN} times here (duplicate messages). Set the extras to SEND_ONLY or unlink them.`;
      return out;
    }
    case 'send_message': {
      const content=String(p.content||'').slice(0,1900); if(!content) return {error:'content required'};
      const am = p.allow_mentions ? {parse:['users','roles']} : {parse:[]};
      const post = async (cid) => { try{ const ch=await client.channels.fetch(cid); await ch.send({content, allowedMentions:am}); return true; }catch(e){ return false; } };
      if(p.scope==='channel'){
        const c=chan(p.channel_id);
        const ok = a.is_owner || (c && (admins(a).includes(c.guild_id) || canChannel(c,a)));
        if(!ok) return {error:'forbidden'};
        return { ok: await post(p.channel_id), scope:'channel' };
      }
      if(p.scope==='group'){
        const g=groupByName(p.group_name); if(!canGroup(g,a)) return {error:'forbidden'};
        const rows=db.prepare("SELECT channel_id, guild_id FROM linked_channels WHERE group_id=? AND direction IN ('BOTH','RECEIVE_ONLY')").all(g.group_id);
        const seen=new Set(), targets=[]; for(const r of rows){ if(seen.has(r.guild_id)) continue; seen.add(r.guild_id); targets.push(r.channel_id); }
        let sent=0; for(const cid of targets){ if(await post(cid)) sent++; }
        return { ok:true, scope:'group', guilds:targets.length, sent };
      }
      if(p.scope==='all'){
        if(!a.is_owner) return {error:'forbidden'};
        const rows=db.prepare("SELECT channel_id, guild_id FROM linked_channels WHERE direction IN ('BOTH','RECEIVE_ONLY')").all();
        const seen=new Set(), targets=[]; for(const r of rows){ if(seen.has(r.guild_id)) continue; seen.add(r.guild_id); targets.push(r.channel_id); }
        let sent=0; for(const cid of targets){ if(await post(cid)) sent++; }
        return { ok:true, scope:'all', guilds:targets.length, sent };
      }
      return {error:'bad scope'};
    }
    case 'stats': {
      const d = supporters.getSupporterDetail();
      const subs = db.prepare('SELECT COUNT(*) c FROM guild_subscriptions WHERE is_active=1').get().c;
      const donors = new Set([...d.patrons, ...d.api]);
      return { ok:true, patrons:d.patrons.length, voters:d.voters.length, subscribers:d.api.length, subscribedGuilds:subs, donorTotal: donors.size + subs, supporterTotal:d.total, headlineTotal: d.total + subs, guilds: client.guilds.cache.size };
    }
    case 'list_supporters': {
      if(!a.is_owner) return {error:'forbidden'};
      return { ok:true, ...supporters.getSupporterDetail() };
    }
    case 'get_audit': {
      if(!a.is_owner) return {error:'forbidden'};
      const rows = db.prepare('SELECT ts, actor_id, is_owner, action, params, result FROM panel_audit ORDER BY id DESC LIMIT ?').all(AUDIT_KEEP);
      return { ok:true, count:rows.length, entries: rows };
    }
    case 'resolve': {
      if(!a.is_owner) return {error:'forbidden'};
      const out = { guilds:{}, channels:{}, users:{} };
      let _fetched = 0; const _MAXF = 100; // cap live Discord lookups per call
      const resolveOne = async (rawId, kind) => {
        const id = String(rawId);
        let n = memName(id); if (n !== undefined) return n;
        n = dbName(id); if (n !== undefined) { _memName.set(id,{name:n,exp:Date.now()+300000}); return n; }
        try {
          if (kind==='guild') { const g=client.guilds.cache.get(id); n = g?g.name:null; }
          else if (kind==='channel') { let c=client.channels.cache.get(id); if(!c && _fetched<_MAXF){ _fetched++; c=await client.channels.fetch(id).catch(()=>null); } else if(!c){ return null; } n = c?(c.name||null):null; }
          else { let u=client.users.cache.get(id); if(!u && _fetched<_MAXF){ _fetched++; u=await client.users.fetch(id).catch(()=>null); } else if(!u){ return null; } n = u?u.username:null; }
        } catch(e){ n=null; }
        saveName(id, kind, n);
        return n;
      };
      for (const id of (p.guilds||[]).slice(0,300)) out.guilds[id] = await resolveOne(id,'guild');
      for (const id of (p.channels||[]).slice(0,300)) out.channels[id] = await resolveOne(id,'channel');
      for (const id of (p.users||[]).slice(0,300)) out.users[id] = await resolveOne(id,'user');
      return { ok:true, ...out };
    }
    case 'supporter_refresh': {
      if(!a.is_owner) return {error:'forbidden'};
      await supporters.fetchSupporterIds();
      supporters.refreshSupportedGuilds(client).catch(()=>{}); // background; guild sweep is slow
      return { ok:true, refreshed:true, ...supporters.getSupporterDetail() };
    }
    case 'list_guilds': {
      if(!a.is_owner) return {error:'forbidden'};
      const subs = new Set(db.prepare('SELECT guild_id FROM guild_subscriptions WHERE is_active=1').all().map(r=>r.guild_id));
      const guilds = client.guilds.cache.map(g => ({ id:g.id, name:g.name, members:g.memberCount, subscribed: subs.has(g.id) }))
        .sort((x,y)=> y.members - x.members);
      return { ok:true, count:guilds.length, guilds };
    }
    case 'subscription_status': {
      if(!a.is_owner) return {error:'forbidden'};
      const rows = db.prepare('SELECT guild_id, is_active, expires_at FROM guild_subscriptions ORDER BY is_active DESC').all();
      const out = rows.map(r => ({ guild_id:r.guild_id, name: (client.guilds.cache.get(r.guild_id)||{}).name || null, is_active:!!r.is_active, expires_at:r.expires_at }));
      return { ok:true, count:out.length, active: out.filter(r=>r.is_active).length, subscriptions:out };
    }
    default: return { error:'unknown action' };
  }
}

module.exports = function(client){
  const server = http.createServer((req,res)=>{
    if(req.method!=='POST'){ res.writeHead(405); return res.end('POST only'); }
    const _ip = (req.socket && req.socket.remoteAddress) || 'unknown';
    if(rateLimited(_ip)){ res.writeHead(429); return res.end('{"error":"rate limited"}'); }
    let body=''; req.on('data',d=>{ body+=d; if(body.length>65536) req.destroy(); });
    req.on('end', async ()=>{
      res.setHeader('Content-Type','application/json');
      let j; try{ j=JSON.parse(body||'{}'); }catch(e){ res.writeHead(400); return res.end('{"error":"bad json"}'); }
      if(!SECRET || j.secret!==SECRET){ res.writeHead(403); return res.end('{"error":"forbidden"}'); }
      const a=j.actor||{}; a.is_owner = a.is_owner===true || a.user_id===BOT_OWNER_ID;
      try{ const out=await handle(client, j.action, j.params||{}, a); if (MUTATING.has(j.action)) audit(a, j.action, j.params||{}, out); res.writeHead(out.error?400:200); res.end(JSON.stringify(out)); }
      catch(e){ res.writeHead(500); res.end(JSON.stringify({error:String(e.message||e)})); }
    });
  });
  server.listen(PORT, HOST, ()=>console.log(`[API] RelayBot panel API on http://${HOST}:${PORT}`));
  return server;
};
