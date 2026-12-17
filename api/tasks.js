const crypto=require('node:crypto');
const auth=require('../lib/auth');
const reason=require('./reason');
const agents=['COLETO','SARAH','AVA','BOBBY','ATLAS','HUNTER','SCOUT','PENNY','MILES','NEXUS'];
const scopes=['All businesses','Omnium Productions','Wings Over Enid','Coleto Prime','Red Moon Catering','SupplyIQ'];
module.exports=async(req,res)=>{
res.setHeader('Cache-Control','no-store');
const secret=process.env.COLETO_ACCESS_TOKEN,url=process.env.SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY;
const hash=s=>crypto.createHash('sha256').update(s).digest();
if(!auth.authorized(req))return res.status(401).json({error:'Unauthorized'});
if(!url||!key)return res.status(503).json({error:'Database not configured'});
const base=url+'/rest/v1/coleto_tasks',headers={apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',Prefer:'return=representation'};
async function db(q='',method='GET',body){const r=await fetch(base+q,{method,headers,...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error('Cloud tasks HTTP '+r.status+'; check Phase 4 schema');return r.json()}
try{
if(req.method==='GET')return res.json({tasks:await db('?order=created_at.desc&limit=200')});
if(req.method!=='POST')return res.status(405).json({error:'POST required'});
const b=typeof req.body==='string'?JSON.parse(req.body):req.body||{};
if(b.action==='create'){
if(!scopes.includes(b.scope)||!agents.includes(b.agent)||typeof b.text!=='string'||!b.text.trim()||b.text.length>8000)return res.status(400).json({error:'Invalid assignment'});
return res.json({task:(await db('','POST',{scope:b.scope,agent:b.agent,body:b.text,priority:['low','normal','high','urgent'].includes(b.priority)?b.priority:'normal',due_at:b.due_at||null}))[0]});
}
if(!/^[0-9a-f-]{36}$/i.test(b.id||''))return res.status(400).json({error:'Invalid task ID'});
const q='?id=eq.'+b.id;
const transitions={approve:['pending','approved'],reject:['pending','rejected'],accept:['review','complete'],return:['review','approved'],retry:['failed','approved']};
if(transitions[b.action]){const [from,to]=transitions[b.action];const rows=await db(q+'&status=eq.'+from,'PATCH',{status:to,updated_at:new Date().toISOString()});if(!rows.length)return res.status(409).json({error:'Task status changed'});return res.json({task:rows[0]});}
if(b.action==='recover'){
const threshold=new Date(Date.now()-240000).toISOString();
const rows=await db(q+'&status=eq.running&updated_at=lt.'+encodeURIComponent(threshold),'PATCH',{status:'failed',result:{error:'No execution completion received after 4 minutes; retry to start a fresh run.'},updated_at:new Date().toISOString()});
if(!rows.length)return res.status(409).json({error:'Run is not stalled or status changed'});
return res.json({task:rows[0]});
}
const runFrom={run:'approved','approve-run':'pending','retry-run':'failed'}[b.action];
if(!runFrom)return res.status(400).json({error:'Unknown action'});
const startedAt=new Date().toISOString();
const rows=await db(q+'&status=eq.'+runFrom,'PATCH',{status:'running',updated_at:startedAt});
if(!rows.length)return res.status(409).json({error:'Task status changed; refresh before running'});
const t=rows[0];
try{
let status=200,result;await reason({method:'POST',headers:req.headers,body:{text:t.body,scope:t.scope,role:t.agent,manualOverride:true,mode:'execute'}},{setHeader(){},status(n){status=n;return this},json(x){result=x;return this}});
if(status!==200||!result?.report)throw Error(result?.error||'Execution failed');
const saved=await db(q+'&status=eq.running&updated_at=eq.'+encodeURIComponent(t.updated_at),'PATCH',{status:'review',result,updated_at:new Date().toISOString()});if(!saved.length)return res.status(409).json({error:'Task changed before the result could be saved; refresh'});return res.json({task:saved[0]});
}catch(err){const message=String(err.message||'Execution failed').slice(0,250);await db(q+'&status=eq.running&updated_at=eq.'+encodeURIComponent(t.updated_at),'PATCH',{status:'failed',result:{error:message},updated_at:new Date().toISOString()});return res.status(502).json({error:'Task execution failed: '+message});}
}catch(err){return res.status(502).json({error:String(err.message).startsWith('Cloud tasks HTTP')?err.message:'Cloud task request failed'});}
};