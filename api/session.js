const auth=require('../lib/auth');
module.exports=async(req,res)=>{
res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
if(req.method==='GET'){const s=auth.session(req);return res.json({authenticated:!!s,expiresAt:s?new Date(s.exp*1000).toISOString():null})}
if(req.method!=='POST')return res.status(405).json({error:'GET or POST required'});
if(!auth.sameOrigin(req))return res.status(403).json({error:'Same-origin request required'});
let b=req.body||{};if(typeof b==='string'){try{b=JSON.parse(b)}catch{return res.status(400).json({error:'Invalid JSON'})}}
if(b.action==='logout'){auth.clearCookie(res);return res.json({ok:true})}
if(b.action!=='login')return res.status(400).json({error:'Invalid action'});
if(!auth.configured())return res.status(503).json({error:'COLETO access token not configured'});
if(!auth.bearer(req))return res.status(401).json({error:'Invalid COLETO access token'});
const s=auth.issue(b.remember===true);auth.setCookie(res,s);return res.json({authenticated:true,expiresAt:new Date(Date.now()+s.age*1000).toISOString()})
};