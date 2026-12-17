const crypto=require('node:crypto');
const reason=require('../api/reason');
const agents=['COLETO','SARAH','AVA','BOBBY','ATLAS','HUNTER','SCOUT','PENNY','MILES','NEXUS'];
const scopes=['All businesses','Omnium Productions','Wings Over Enid','Coleto Prime','Red Moon Catering','SupplyIQ'];
const uuid=id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
const now=()=>new Date().toISOString();
const filter=state=>'&'+encodeURIComponent('result->background->>state')+'=eq.'+state;
const marker=row=>row?.result?.background||null;
const qid=id=>'?id=eq.'+id;
const lease=row=>qid(row.id)+'&status=eq.'+row.status+'&updated_at=eq.'+encodeURIComponent(row.updated_at);
function configuration(){
 const missing=['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','OPENAI_API_KEY','COLETO_ACCESS_TOKEN','CRON_SECRET'].filter(k=>!process.env[k]);
 for(const k of ['COLETO_ACCESS_TOKEN','CRON_SECRET'])if(process.env[k]&&(!/^[\x21-\x7E]{32,}$/.test(process.env[k])))missing.push(k+' (at least 32 visible ASCII characters)');
 return {configured:missing.length===0,missing,intervalMinutes:2};
}
function cronAuthorized(req){const token=process.env.CRON_SECRET||'';if(token.length<32)return false;const hash=s=>crypto.createHash('sha256').update(String(s||'')).digest();return crypto.timingSafeEqual(hash(req.headers?.authorization),hash('Bearer '+token))}
function database(){const url=process.env.SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY;if(!url||!key)throw Error('Database not configured');
 const base=url.replace(/\/$/,'')+'/rest/v1/coleto_tasks';
 return async(q='',method='GET',body,prefer='return=representation')=>{const r=await fetch(base+q,{method,headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',Prefer:prefer},...(body!==undefined?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(6000)});if(!r.ok)throw Error('Cloud tasks HTTP '+r.status+'; check task database');return r.json()};
}
function queuedMarker(agent,autoAssign=false,previous=null){return {state:'queued',requestedAt:now(),requestedAgent:agent,autoAssign:!!autoAssign,attempt:Number(previous?.attempt)||0}}
async function claim(db,row,background){const m=marker(row);const update={status:'running',updated_at:now()};if(background)update.result={...(row.result||{}),background:{...m,state:'running',startedAt:now(),attempt:(Number(m?.attempt)||0)+1}};return (await db(lease(row),'PATCH',update))[0]||null}
async function execute(db,t,{background=false,headers}={}){
 const m=background?marker(t):null;
 let status=200,result;
 try{
  await reason({method:'POST',headers:headers||{authorization:'Bearer '+process.env.COLETO_ACCESS_TOKEN},body:{text:t.body,scope:t.scope,role:t.agent,manualOverride:background?!m?.autoAssign:true,mode:'execute'}},{setHeader(){},status(n){status=n;return this},json(x){result=x;return this}});
  if(status!==200||typeof result?.report!=='string'||!result.report.trim())throw Error(result?.error||'Agent returned no report');
 }catch(err){
  const message=String(err.message||'Agent execution failed').slice(0,300);
  const failed={...(background?(t.result||{}):{}),error:message,...(background?{background:{...m,state:'failed',finishedAt:now()}}:{})};
  const saved=(await db(lease(t),'PATCH',{status:'failed',result:failed,updated_at:now()}))[0];
  return {ok:false,status:saved?502:409,error:saved?'Task execution failed: '+message:'Task changed before the error could be saved; refresh',task:saved};
 }
 const report={...result,...(background?{background:{...m,state:'complete',finishedAt:now()}}:{})};
 const patch={status:'review',result:report,updated_at:now()};if(background&&agents.includes(result.agent)&&m?.autoAssign)patch.agent=result.agent;
 const saved=(await db(lease(t),'PATCH',patch))[0];
 return saved?{ok:true,status:200,task:saved}:{ok:false,status:409,error:'Task changed before its result could be saved; refresh'};
}
async function recover(db,row){const m=marker(row);const result={...(row.result||{}),error:'No completion received within 4 minutes. Retry to start a fresh run.',...(m?{background:{...m,state:'failed',finishedAt:now()}}:{})};return (await db(lease(row),'PATCH',{status:'failed',result,updated_at:now()}))[0]||null}
async function tick(db){
 // Do not continuously spend model credits. Process at most one explicitly queued job per tick.
 const running=await db('?status=eq.running'+filter('running')+'&order=updated_at.asc&limit=1');
 if(running.length){
  const row=running[0];
  if(Date.now()-Date.parse(row.updated_at)>240000){const saved=await recover(db,row);return {status:saved?'recovered stalled task':'already changed',id:row.id}}
  return {status:'busy',id:row.id};
 }
 const queued=await db('?status=eq.approved'+filter('queued')+'&order=created_at.asc&limit=100');
 if(!queued.length)return {status:'idle'};
 const rank={urgent:4,high:3,normal:2,low:1};
 queued.sort((a,b)=>(rank[b.priority]||2)-(rank[a.priority]||2)||Date.parse(a.created_at)-Date.parse(b.created_at));
 const t=await claim(db,queued[0],true);if(!t)return {status:'already claimed'};
 const out=await execute(db,t,{background:true});
 return {status:out.ok?'complete':out.status===409?'already changed':'failed',id:t.id,...(!out.ok?{error:out.error}:{})};
}
module.exports={agents,scopes,uuid,now,marker,qid,lease,configuration,cronAuthorized,database,queuedMarker,claim,execute,recover,tick};