const crypto=require('node:crypto');
const equal=(a,b)=>crypto.timingSafeEqual(crypto.createHash('sha256').update(a||'').digest(),crypto.createHash('sha256').update(b||'').digest());
module.exports=async(req,res)=>{
res.setHeader('Cache-Control','no-store');
const url=process.env.SUPABASE_URL, key=process.env.SUPABASE_SERVICE_ROLE_KEY, secret=process.env.COLETO_ACCESS_TOKEN;
if(!secret||!equal(req.headers.authorization,'Bearer '+secret))return res.status(401).json({error:'Unauthorized'});
if(!url||!key)return res.status(503).json({error:'Scheduled reports require Supabase configuration'});
if(req.method!=='GET')return res.status(405).json({error:'GET required'});
try{const r=await fetch(url+'/rest/v1/coleto_scheduled_reports?select=*&order=created_at.desc&limit=100',{headers:{apikey:key,Authorization:'Bearer '+key}});if(!r.ok)throw Error();return res.json({reports:await r.json()})}catch{return res.status(502).json({error:'Unable to load scheduled reports'})}
};