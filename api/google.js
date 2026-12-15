const crypto = require('node:crypto');
const auth = require('../lib/auth');
const ORIGIN = 'https://jarvis-executive.vercel.app';
const REDIRECT = ORIGIN + '/api/google';
const COOKIE = '__Host-coleto_google_flow';
const SCOPES = Object.freeze({
  gmail: 'https://www.googleapis.com/auth/gmail.metadata',
  calendar: 'https://www.googleapis.com/auth/calendar.events.readonly',
  drive: 'https://www.googleapis.com/auth/drive.metadata.readonly'
});
const SERVICES = Object.keys(SCOPES);
const error = (message, status = 502) => Object.assign(new Error(message), {status});
const CONFIG_NAMES = ['GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET','COLETO_GOOGLE_ENCRYPTION_KEY','SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY'];
function configValues(){return Object.fromEntries(CONFIG_NAMES.map(name=>[name,String(process.env[name]||'').trim()]))}
function configIssues(values=configValues()){
  const issues=CONFIG_NAMES.filter(name=>!values[name]).map(name=>({name,reason:'Missing from production environment'}));
  if(values.COLETO_GOOGLE_ENCRYPTION_KEY&&!/^[a-fA-F0-9]{64}$/.test(values.COLETO_GOOGLE_ENCRYPTION_KEY))issues.push({name:'COLETO_GOOGLE_ENCRYPTION_KEY',reason:'Must contain exactly 64 hexadecimal characters (0–9, a–f).'});
  return issues;
}
function config() {
  const values=configValues();
  if(configIssues(values).length)return null;
  const {GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, COLETO_GOOGLE_ENCRYPTION_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY}=values;
  return {clientId: GOOGLE_CLIENT_ID, clientSecret: GOOGLE_CLIENT_SECRET, key: Buffer.from(COLETO_GOOGLE_ENCRYPTION_KEY, 'hex'), url: SUPABASE_URL.replace(/\/$/, '') + '/rest/v1/coleto_google_connection', serviceKey: SUPABASE_SERVICE_ROLE_KEY};
}
function encrypt(value, key, purpose) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from('coleto-google-v1:' + purpose));
  const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}
function decrypt(value, key, purpose) {
  const b = Buffer.from(value, 'base64url');
  if (b.length < 29 || b.length > 8192) throw Error('Invalid envelope');
  const cipher = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0,12));
  cipher.setAAD(Buffer.from('coleto-google-v1:' + purpose));
  cipher.setAuthTag(b.subarray(12,28));
  return JSON.parse(Buffer.concat([cipher.update(b.subarray(28)), cipher.final()]).toString('utf8'));
}
function setFlow(res, value, age = 600) {res.setHeader('Set-Cookie', COOKIE + '=' + value + '; Max-Age=' + age + '; Path=/; HttpOnly; Secure; SameSite=Lax');}
function clearFlow(res) {setFlow(res,'',0);}
function flow(req,c) {
  const v = String(req.headers?.cookie || '').split(';').map(s=>s.trim()).find(s=>s.startsWith(COOKIE+'='))?.slice(COOKIE.length+1);
  if (!v || v.length > 5000) return null;
  try {
    const f = decrypt(v,c.key,'flow');
    if (!f || !Number.isFinite(f.exp) || Date.now() >= f.exp || f.exp > Date.now()+600000 || !Array.isArray(f.services) || f.services.some(s=>!SERVICES.includes(s))) return null;
    return f;
  } catch {return null;}
}
function equal(a,b) {return typeof a === 'string' && typeof b === 'string' && crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(),crypto.createHash('sha256').update(b).digest());}
function redirect(res,status) {
  res.status(303);res.setHeader('Location',ORIGIN+'/?integration=google&status='+status);return res.end();
}
async function db(c,method='GET',body) {
  const endpoint = c.url + (method === 'POST' ? '' : method==='DELETE'?'?id=eq.owner':'?id=eq.owner&select=id,encrypted_refresh,scopes,connected_at');
  const headers = {apikey:c.serviceKey, Authorization:'Bearer '+c.serviceKey, 'Content-Type':'application/json', Prefer:'return=minimal'};
  const r=await fetch(endpoint,{method,headers,...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(12000)});
  if (!r.ok) throw error(r.status===404?'Install the Phase 6 integration schema in Supabase.':r.status===409?'A Google connection already exists. Disconnect it first.':'Google connection storage is unavailable.',r.status===409?409:503);
  return method==='GET'?(await r.json())[0]||null:null;
}
async function token(c,params) {
  const r=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:c.clientId,client_secret:c.clientSecret,...params}),signal:AbortSignal.timeout(12000)});
  const d=await r.json().catch(()=>({}));
  if(!r.ok) throw error(d.error==='invalid_grant'?'Google authorization expired or was revoked. Reconnect Google.':'Google authorization failed. Check OAuth settings and consent.',d.error==='invalid_grant'?409:502);
  if(typeof d.access_token!=='string')throw error('Google returned an incomplete token response.');
  return d;
}
async function googleGet(path,access,params={}) {
  const u=new URL(path);for(const [k,v] of Object.entries(params))for(const val of Array.isArray(v)?v:[v])u.searchParams.append(k,String(val));
  const r=await fetch(u.toString(),{headers:{Authorization:'Bearer '+access,Accept:'application/json'},signal:AbortSignal.timeout(12000)});
  if(!r.ok)throw error(r.status===401?'Google authorization expired. Reconnect Google.':r.status===403?'Google denied this service. Check granted scope and whether its API is enabled.':r.status===429?'Google rate limit reached. Try again later.':'Google data request failed.',r.status===401?409:502);
  return r.json();
}
const bounded = (value,n=400) => String(value??'').slice(0,n);
async function readData(service,access) {
  if(service==='gmail'){
    const base='https://gmail.googleapis.com/gmail/v1/users/me/messages';
    const list=await googleGet(base,access,{maxResults:15,labelIds:'INBOX',fields:'messages(id,threadId),resultSizeEstimate'});
    const rows=await Promise.all((list.messages||[]).slice(0,15).map(async ({id})=>{
      const d=await googleGet(base+'/'+encodeURIComponent(id),access,{format:'metadata',metadataHeaders:['From','Subject','Date'],fields:'id,threadId,internalDate,labelIds,payload(headers)'});
      const header=name=>d.payload?.headers?.find(h=>h.name?.toLowerCase()===name.toLowerCase())?.value||'';
      return {id:bounded(d.threadId||d.id,100),title:bounded(header('Subject')||'(No subject)'),subtitle:bounded(header('From')),date:bounded(header('Date')),unread:(d.labelIds||[]).includes('UNREAD')};
    }));
    return rows;
  }
  if(service==='calendar'){
    const now=new Date(), end=new Date(now.getTime()+30*86400000);
    const d=await googleGet('https://www.googleapis.com/calendar/v3/calendars/primary/events',access,{timeMin:now.toISOString(),timeMax:end.toISOString(),singleEvents:true,orderBy:'startTime',maxResults:30,fields:'items(id,summary,start,end,status,htmlLink),nextPageToken'});
    return (d.items||[]).slice(0,30).filter(x=>x.status!=='cancelled').map(x=>({id:bounded(x.id,200),title:bounded(x.summary||'(Untitled event)'),date:bounded(x.start?.dateTime||x.start?.date),end:bounded(x.end?.dateTime||x.end?.date),url:bounded(x.htmlLink,1500)}));
  }
  if(service==='drive'){
    const d=await googleGet('https://www.googleapis.com/drive/v3/files',access,{q:'trashed = false',pageSize:25,orderBy:'modifiedTime desc',fields:'nextPageToken,files(id,name,mimeType,modifiedTime,webViewLink)'});
    return (d.files||[]).slice(0,25).map(x=>({id:bounded(x.id,200),title:bounded(x.name),subtitle:bounded(x.mimeType,150),date:bounded(x.modifiedTime),url:bounded(x.webViewLink,1500)}));
  }
  throw error('Unknown service',400);
}
module.exports=async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
  const action=typeof req.query?.action==='string'?req.query.action:req.method==='GET'&&(req.query?.code||req.query?.error||req.query?.state)?'callback':'status', c=config();
  // Redirect callback only records a short-lived encrypted authorization code. Finalize requires
  // the original authenticated session, same-origin POST and the same browser flow cookie.
  if(action==='callback'&&req.method==='GET'){
    if(!c)return redirect(res,'configuration');
    const f=flow(req,c),state=req.query?.state,code=req.query?.code;
    if(!f||f.phase!=='start'||!equal(f.state,state)){clearFlow(res);return redirect(res,'invalid');}
    if(req.query?.error||typeof code!=='string'||!code||code.length>2048){clearFlow(res);return redirect(res,'cancelled');}
    const updated={...f,phase:'finish',code,exp:Math.min(f.exp,Date.now()+300000)};
    setFlow(res,encrypt(updated,c.key,'flow'),Math.max(1,Math.floor((updated.exp-Date.now())/1000)));return redirect(res,'ready');
  }
  if(!auth.authorized(req))return res.status(401).json({error:'Unauthorized'});
  try{
    if(action==='status'&&req.method==='GET'){
      if(!c)return res.json({configured:false,connected:false,services:[],pending:false,issues:configIssues()});
      const row=await db(c), f=flow(req,c), session=auth.session(req);
      return res.json({configured:true,connected:!!row,services:SERVICES.filter(s=>row?.scopes?.includes(SCOPES[s])),connectedAt:row?.connected_at||null,pending:!!(session&&f?.phase==='finish'&&equal(f.session,session.n))});
    }
    if(!c)throw error('Configure GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and COLETO_GOOGLE_ENCRYPTION_KEY in Vercel first.',503);
    if(action==='start'&&req.method==='POST'){
      const session=auth.session(req);
      if(!session||!auth.sameOrigin(req))throw error('Use your secure session in a regular browser for Google authorization.',403);
      if(String(req.headers?.host).toLowerCase()!==new URL(ORIGIN).host)throw error('Connect Google from the production COLETO domain.',400);
      const b=typeof req.body==='string'?JSON.parse(req.body):req.body;
      const selected=Array.isArray(b?.services)?[...new Set(b.services)]:[];
      if(!selected.length||selected.some(x=>!SERVICES.includes(x)))throw error('Choose at least one read-only service.',400);
      // Ensure the connection table exists before requesting authorization.
      if(await db(c))throw error('Disconnect the existing Google connection before changing services or accounts.',409);
      const state=crypto.randomBytes(32).toString('base64url'),verifier=crypto.randomBytes(48).toString('base64url');
      const f={phase:'start',state,verifier,services:selected,session:session.n,exp:Date.now()+600000};
      const url=new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.search=new URLSearchParams({client_id:c.clientId,redirect_uri:REDIRECT,response_type:'code',scope:selected.map(s=>SCOPES[s]).join(' '),state,code_challenge:crypto.createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',access_type:'offline',prompt:'consent select_account',include_granted_scopes:'false'}).toString();
      setFlow(res,encrypt(f,c.key,'flow'));return res.json({url:url.toString()});
    }
    if(action==='finish'&&req.method==='POST'){
      const session=auth.session(req),f=flow(req,c);
      if(!session||!auth.sameOrigin(req)||!f||f.phase!=='finish'||!equal(session.n,f.session))throw error('Authorization flow expired or session changed. Connect again.',409);
      clearFlow(res);
      const t=await token(c,{grant_type:'authorization_code',code:f.code,redirect_uri:REDIRECT,code_verifier:f.verifier});
      const granted=String(t.scope||'').split(/\s+/).filter(Boolean);
      const approved=f.services.map(s=>SCOPES[s]).filter(s=>granted.includes(s));
      if(!approved.length||typeof t.refresh_token!=='string'||!t.refresh_token)throw error('Google did not grant an offline read-only connection. Try again and select the desired services.',409);
      if(granted.some(s=>!approved.includes(s)))throw error('Google returned additional permissions. Revoke the app in Google Account and authorize only the requested services.',409);
      const row=await db(c);
      if(row)throw error('Disconnect the previous Google connection before connecting a new account.',409);
      await db(c,'POST',{id:'owner',encrypted_refresh:encrypt(t.refresh_token,c.key,'credential'),scopes:approved,connected_at:new Date().toISOString()});
      return res.json({connected:true,services:SERVICES.filter(s=>approved.includes(SCOPES[s]))});
    }
    if(action==='data'&&req.method==='POST'){
      const b=typeof req.body==='string'?JSON.parse(req.body):req.body, service=b?.service;
      if(!SERVICES.includes(service))throw error('Unknown service',400);
      const row=await db(c);
      if(!row?.scopes?.includes(SCOPES[service]))throw error('Connect and consent to this service first.',409);
      let refresh;try{refresh=decrypt(row.encrypted_refresh,c.key,'credential')}catch{throw error('Stored credential cannot be decrypted. Reconnect after restoring the encryption key.',409)}
      const t=await token(c,{grant_type:'refresh_token',refresh_token:refresh});
      if(typeof t.scope==='string'&&!t.scope.split(/\s+/).includes(SCOPES[service]))throw error('Google consent for this service was removed. Reconnect.',409);
      return res.json({service,rows:await readData(service,t.access_token),fetchedAt:new Date().toISOString()});
    }
    if(action==='disconnect'&&req.method==='POST'){
      const row=await db(c);
      if(row){
        let refresh;try{refresh=decrypt(row.encrypted_refresh,c.key,'credential')}catch{throw error('Restore the encryption key, or revoke COLETO in Google Account before requesting local removal.',409)}
        const r=await fetch('https://oauth2.googleapis.com/revoke',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token:refresh}),signal:AbortSignal.timeout(12000)});
        if(!r.ok){const d=await r.json().catch(()=>({}));if(d.error!=='invalid_token')throw error('Google revocation failed. No stored connection was removed; retry or revoke in Google Account.');}
        await db(c,'DELETE');
      }
      clearFlow(res);return res.json({connected:false,services:[]});
    }
    return res.status(405).json({error:'Unsupported action or method'});
  }catch(err){return res.status(err.status||502).json({error:err.status?err.message:'Google integration request failed. No credentials were exposed.'});}
};
