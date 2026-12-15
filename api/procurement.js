const crypto=require('node:crypto');
module.exports=async(req,res)=>{
res.setHeader('Cache-Control','no-store');
const hash=s=>crypto.createHash('sha256').update(s).digest(),secret=process.env.COLETO_ACCESS_TOKEN;
if(!secret||!crypto.timingSafeEqual(hash(req.headers.authorization||''),hash('Bearer '+secret)))return res.status(401).json({error:'Unauthorized'});
if(req.method!=='POST')return res.status(405).json({error:'POST required'});
const b=req.body||{},q=String(b.keyword||'').slice(0,200),offset=Math.max(0,Math.min(10000,Number(b.offset)||0));
try{
if(b.dataset==='awards'){
const filters={award_type_codes:['A','B','C','D'],time_period:[{start_date:b.from||'2025-01-01',end_date:b.to||new Date().toISOString().slice(0,10)}]};
if(q)filters.keywords=[q];if(/^\d{2,6}$/.test(b.naics||''))filters.naics_codes={require:[b.naics]};
const r=await fetch('https://api.usaspending.gov/api/v2/search/spending_by_award/',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({filters,fields:['Award ID','Recipient Name','Award Amount','Awarding Agency','Awarding Sub Agency','Start Date','End Date','Description','generated_internal_id'],page:Math.floor(offset/25)+1,limit:25,sort:'Award Amount',order:'desc',subawards:false}),signal:AbortSignal.timeout(25000)});
if(!r.ok)throw Error('USAspending HTTP '+r.status);const d=await r.json();return res.json({rows:d.results||[],more:!!d.page_metadata?.hasNext,source:'USAspending.gov'});
}
if(b.dataset!=='opportunities')return res.status(400).json({error:'Unsupported dataset'});
if(!process.env.SAM_API_KEY)return res.status(503).json({error:'Set SAM_API_KEY in Vercel Production to enable official opportunity search.'});
const fmt=s=>{const [y,m,d]=s.split('-');return m+'/'+d+'/'+y};const today=new Date(),start=new Date(today.getTime()-90*86400000);
const p=new URLSearchParams({api_key:process.env.SAM_API_KEY,postedFrom:fmt(b.from||start.toISOString().slice(0,10)),postedTo:fmt(b.to||today.toISOString().slice(0,10)),limit:'25',offset:String(offset)});
for(const [k,v] of Object.entries({title:q,ncode:b.naics,ptype:b.type,typeOfSetAside:b.setAside,state:b.state}))if(v)p.set(k,String(v).slice(0,200));
const r=await fetch('https://api.sam.gov/opportunities/v2/search?'+p,{signal:AbortSignal.timeout(25000)});if(!r.ok)throw Error('SAM.gov HTTP '+r.status);const d=await r.json();return res.json({rows:d.opportunitiesData||[],total:d.totalRecords,more:offset+25<d.totalRecords,source:'SAM.gov'});
}catch(err){return res.status(502).json({error:/^(SAM.gov|USAspending) HTTP \d+$/.test(err.message)?err.message:'Government data request failed'});}
};