const crypto=require('node:crypto');
const COOKIE='__Host-coleto_session',MAX_AGE=24*60*60,REMEMBER_AGE=7*24*60*60;
const hash=s=>crypto.createHash('sha256').update(String(s||'')).digest();
const equal=(a,b)=>crypto.timingSafeEqual(hash(a),hash(b));
const secret=()=>process.env.COLETO_ACCESS_TOKEN||'';
function configured(){return secret().length>=32}
function bearer(req,key=secret()){return !!key&&equal(req.headers?.authorization,'Bearer '+key)}
function sameOrigin(req){const h=req.headers||{},origin=h.origin,host=String(h.host||'').toLowerCase();if(h['sec-fetch-site']==='cross-site')return false;if(!origin)return h['sec-fetch-site']==='same-origin';try{const o=new URL(origin);return o.protocol==='https:'&&o.host.toLowerCase()===host}catch{return false}}
function sign(payload){return crypto.createHmac('sha256',secret()).update('coleto-session-v1:'+payload).digest('base64url')}
function issue(remember){const now=Math.floor(Date.now()/1000),age=remember?REMEMBER_AGE:MAX_AGE;const payload=Buffer.from(JSON.stringify({v:1,iat:now,exp:now+age,n:crypto.randomBytes(18).toString('base64url')})).toString('base64url');return {value:payload+'.'+sign(payload),age}}
function session(req){if(!configured())return null;const raw=String(req.headers?.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(COOKIE+'='))?.slice(COOKIE.length+1);if(!raw||raw.length>1024)return null;const [payload,sig,...rest]=raw.split('.');if(!payload||!sig||rest.length||!equal(sig,sign(payload)))return null;try{const d=JSON.parse(Buffer.from(payload,'base64url').toString('utf8')),now=Math.floor(Date.now()/1000);if(d.v!==1||!Number.isInteger(d.iat)||!Number.isInteger(d.exp)||d.iat>now+30||d.exp<=now||d.exp-d.iat>REMEMBER_AGE||typeof d.n!=='string')return null;return d}catch{return null}}
function authorized(req){if(!configured())return false;if(bearer(req))return true;if(!session(req))return false;if(!['GET','HEAD'].includes(req.method)&&!sameOrigin(req))return false;return req.headers?.['sec-fetch-site']!=='cross-site'}
function setCookie(res,x){res.setHeader('Set-Cookie',COOKIE+'='+x.value+'; Max-Age='+x.age+'; Path=/; HttpOnly; Secure; SameSite=Strict')}
function clearCookie(res){res.setHeader('Set-Cookie',COOKIE+'=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Strict')}
module.exports={configured,bearer,sameOrigin,authorized,session,issue,setCookie,clearCookie};
