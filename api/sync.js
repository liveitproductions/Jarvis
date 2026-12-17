const auth=require('../lib/auth');
const maxBytes=2*1024*1024;
const allowed=['tasks','settings','reports','favorites','savedSearches','pursuits','crm'];
function validate(payload){if(!payload||typeof payload!=='object'||Array.isArray(payload)||payload.version!==1)return false;if(Object.keys(payload).some(k=>k!=='version'&&!allowed.includes(k)))return false;for(const key of ['tasks','reports','favorites','savedSearches','pursuits','crm']){if(key==='crm'&&payload[key]===undefined)continue;if(!Array.isArray(payload[key])||payload[key].length>25000||payload[key].some(x=>!x||typeof x!=='object'||Array.isArray(x)))return false;}
if(!payload.settings||typeof payload.settings!=='object'||Array.isArray(payload.settings)||Object.keys(payload.settings).some(k=>!['greeting','autoSpeak','activeWorkspace','companyNaics'].includes(k)))return false;
const profiles=payload.settings.companyNaics;if(profiles!==undefined&&(!profiles||typeof profiles!=='object'||Array.isArray(profiles)||Object.entries(profiles).some(([scope,codes])=>!['All businesses','Omnium Productions','Wings Over Enid','Coleto Prime','Red Moon Catering','SupplyIQ'].includes(scope)||!Array.isArray(codes)||codes.length<1||codes.length>12||codes.some(x=>typeof x!=='string'||!/^\d{6}$/.test(x)))))return false;
return Buffer.byteLength(JSON.stringify(payload),'utf8')<=maxBytes}
module.exports=async(req,res)=>{
res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
if(!auth.authorized(req))return res.status(401).json({error:'Unauthorized'});
if(!['GET','POST'].includes(req.method))return res.status(405).json({error:'GET or POST required'});
const url=process.env.SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY;
if(!url||!key)return res.status(503).json({error:'Supabase configuration missing'});
const base=url+'/rest/v1/coleto_workspace_snapshots',headers={apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'};
async function latest(){const r=await fetch(base+'?select=revision,payload,created_at&order=revision.desc&limit=1',{headers,signal:AbortSignal.timeout(15000)});if(!r.ok){if(r.status===404)throw Object.assign(Error('Install Phase 5 SQL in Supabase first.'),{status:503});throw Error('Cloud snapshot request failed (HTTP '+r.status+')')}return (await r.json())[0]||{revision:0,payload:null,created_at:null}}
try{
 if(req.method==='GET')return res.json(await latest());
 let b=req.body;if(typeof b==='string'){try{b=JSON.parse(b)}catch{return res.status(400).json({error:'Invalid JSON'})}}
 if(!b||!Number.isSafeInteger(b.expectedRevision)||b.expectedRevision<0||!validate(b.payload))return res.status(400).json({error:'Invalid snapshot or snapshot exceeds 2 MB'});
 const row=await latest();if(row.revision!==b.expectedRevision)return res.status(409).json({error:'Cloud changed since last sync',revision:row.revision});
 const next=row.revision+1,r=await fetch(base,{method:'POST',headers:{...headers,Prefer:'return=representation'},body:JSON.stringify({revision:next,payload:b.payload}),signal:AbortSignal.timeout(15000)});
 if(r.status===409)return res.status(409).json({error:'Another device synchronized first; refresh'});
 if(!r.ok)throw Error('Cloud snapshot write failed (HTTP '+r.status+')');
 const saved=(await r.json())[0];return res.json({revision:saved.revision,created_at:saved.created_at});
}catch(err){return res.status(err.status||502).json({error:err.status?err.message:'Cloud synchronization unavailable. Check database configuration.'})}
};
