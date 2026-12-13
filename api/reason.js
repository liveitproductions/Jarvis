const crypto=require('node:crypto');
module.exports=async(req,res)=>{
res.setHeader('Cache-Control','no-store');
if(req.method!=='POST')return res.status(405).json({error:'POST required'});
const key=process.env.OPENAI_API_KEY, secret=process.env.COLETO_ACCESS_TOKEN;
if(!key||!secret||secret.length<32)return res.status(503).json({error:'AI not configured: set OPENAI_API_KEY and a random COLETO_ACCESS_TOKEN of at least 32 characters.'});
const hash=s=>crypto.createHash('sha256').update(s).digest();
if(!crypto.timingSafeEqual(hash(req.headers.authorization||''),hash('Bearer '+secret)))return res.status(401).json({error:'Invalid access token'});
let b=req.body;if(typeof b==='string'){try{b=JSON.parse(b)}catch{return res.status(400).json({error:'Invalid JSON'})}}
if(!b||typeof b.text!=='string'||!b.text.trim()||b.text.length>12000)return res.status(400).json({error:'Invalid task'});
const roles=['COLETO','SARAH','AVA','BOBBY','ATLAS','HUNTER','SCOUT','PENNY','MILES','NEXUS'];
const modules=['Daily briefing','Email center','Calendar','Documents','Contract radar','Sales intelligence','Marketing','Financial overview','Project management','Task center'];
const run=b.mode==='execute';
try{
const r=await fetch('https://api.openai.com/v1/responses',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({model:process.env.OPENAI_MODEL||'gpt-6.3-astra',store:false,reasoning:{effort:'medium'},max_output_tokens:run?5000:1200,instructions:'You are COLETO chief of staff. Select the best specialist: COLETO strategy, SARAH administration, AVA marketing, BOBBY analytics, ATLAS government contracting, HUNTER sales, SCOUT research, PENNY finance, MILES operations, NEXUS technology. Respect explicit manual override if provided. Select appropriate report module. '+(run?'Produce a useful report or draft using only supplied facts. Clearly identify missing information. No external tools are connected; never claim to have searched, sent, scheduled or changed anything.':'Classify and plan only; do not execute.'),input:JSON.stringify({task:b.text,scope:String(b.scope||'').slice(0,200),currentAgent:String(b.role||'').slice(0,100),manualOverride:!!b.manualOverride}),text:{format:{type:'json_schema',name:'assignment',strict:true,schema:{type:'object',properties:{agent:{type:'string',enum:roles},module:{type:'string',enum:modules},reason:{type:'string'},plan:{type:'array',items:{type:'string'}},report:{type:'string'}},required:['agent','module','reason','plan','report'],additionalProperties:false}}}}),signal:AbortSignal.timeout(55000)});
if(!r.ok)return res.status(502).json({error:'OpenAI request failed ('+r.status+'). Check model access, billing and API key.'});
const d=await r.json();const out=d.output?.flatMap(x=>x.content||[]).find(x=>x.type==='output_text')?.text;if(!out||d.status!=='completed')return res.status(502).json({error:'Incomplete model response'});
const result=JSON.parse(out);if(!roles.includes(result.agent)||!modules.includes(result.module))throw Error('Invalid result');return res.status(200).json(result);
}catch{return res.status(502).json({error:'AI request failed or timed out'})}
};