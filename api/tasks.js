const auth=require('../lib/auth');
const svc=require('../lib/task-execution');
const {agents,scopes,uuid,now,marker,qid,lease,configuration,database,queuedMarker,claim,execute,recover}=svc;
module.exports=async(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 if(!auth.authorized(req))return res.status(401).json({error:'Unauthorized'});
 let db;try{db=database()}catch(err){return res.status(503).json({error:err.message})}
 try{
  if(req.method==='GET'){
   const id=req.query?.id;
   if(id!==undefined){if(!uuid(id))return res.status(400).json({error:'Invalid task ID'});const rows=await db(qid(id));return res.json({tasks:rows});}
   const scope=req.query?.scope;if(scope!==undefined&&!scopes.includes(scope))return res.status(400).json({error:'Invalid workspace'});
   const scopeFilter=scope?'scope=eq.'+encodeURIComponent(scope)+'&':'';
   return res.json({tasks:await db('?'+scopeFilter+'order=created_at.desc&limit=200'),background:configuration()});
  }
  if(req.method!=='POST')return res.status(405).json({error:'POST required'});
  let b;try{b=typeof req.body==='string'?JSON.parse(req.body):req.body||{}}catch{return res.status(400).json({error:'Invalid JSON'})}
  if(b.action==='create'||b.action==='create-background'){
   if(!scopes.includes(b.scope)||!agents.includes(b.agent)||typeof b.text!=='string'||!b.text.trim()||b.text.length>8000)return res.status(400).json({error:'Invalid assignment. Use up to 8,000 characters and a supported business.'});
   const background=b.action==='create-background';
   if(background&&!configuration().configured)return res.status(503).json({error:'Background worker is not configured: '+configuration().missing.join(', ')});
   if(background&&!uuid(b.id))return res.status(400).json({error:'Invalid background request ID'});
   const body={scope:b.scope,agent:b.agent,body:b.text,priority:['low','normal','high','urgent'].includes(b.priority)?b.priority:'normal',due_at:b.due_at||null};
   if(background){Object.assign(body,{id:b.id,status:'approved',result:{background:queuedMarker(b.agent,b.autoAssign)}});const rows=await db('','POST',body,'resolution=ignore-duplicates,return=representation');if(rows.length)return res.json({task:rows[0]});
    const existing=(await db(qid(b.id)))[0];if(existing&&marker(existing)&&existing.body===b.text&&existing.scope===b.scope&&marker(existing).requestedAgent===b.agent)return res.json({task:existing});
    return res.status(409).json({error:'Background request ID already belongs to a different assignment'});
   }
   return res.json({task:(await db('','POST',body))[0]});
  }
  if(!uuid(b.id))return res.status(400).json({error:'Invalid task ID'});
  const row=(await db(qid(b.id)))[0];if(!row)return res.status(404).json({error:'Assignment not found'});
  const m=marker(row);
  if(b.action==='queue-background'){
   if(!configuration().configured)return res.status(503).json({error:'Background worker is not configured: '+configuration().missing.join(', ')});
   if(row.status==='approved'&&m?.state==='queued')return res.json({task:row});
   if(!['pending','approved','failed'].includes(row.status))return res.status(409).json({error:'Task cannot be background-queued in its current status'});
   const result={...(row.result||{}),background:queuedMarker(row.agent,m?.autoAssign||false,m)};
   const saved=(await db(lease(row),'PATCH',{status:'approved',result,updated_at:now()}))[0];
   return saved?res.json({task:saved}):res.status(409).json({error:'Task changed; refresh and try again'});
  }
  if(b.action==='cancel-background'){
   if(row.status!=='approved'||m?.state!=='queued')return res.status(409).json({error:'Only a waiting background job can be cancelled'});
   const saved=(await db(lease(row),'PATCH',{result:{...(row.result||{}),background:{...m,state:'cancelled',finishedAt:now()}},updated_at:now()}))[0];
   return saved?res.json({task:saved}):res.status(409).json({error:'Task already started or changed; refresh'});
  }
  const transitions={approve:['pending','approved'],reject:['pending','rejected'],accept:['review','complete'],return:['review','approved'],retry:['failed','approved']};
  if(transitions[b.action]){
   const [from,to]=transitions[b.action];if(row.status!==from)return res.status(409).json({error:'Task status changed'});
   const saved=(await db(lease(row),'PATCH',{status:to,updated_at:now()}))[0];return saved?res.json({task:saved}):res.status(409).json({error:'Task status changed'});
  }
  if(b.action==='recover'){
   if(row.status!=='running'||Date.now()-Date.parse(row.updated_at)<=240000)return res.status(409).json({error:'Run is not stalled or status changed'});
   const saved=await recover(db,row);return saved?res.json({task:saved}):res.status(409).json({error:'Task status changed'});
  }
  const runFrom={run:'approved','approve-run':'pending','retry-run':'failed'}[b.action];
  if(!runFrom)return res.status(400).json({error:'Unknown action'});
  if(row.status!==runFrom||m?.state==='queued')return res.status(409).json({error:'Task status changed or background-queued; refresh before running'});
  const t=await claim(db,row,false);if(!t)return res.status(409).json({error:'Task already claimed'});
  const out=await execute(db,t,{headers:req.headers});
  return out.ok?res.json({task:out.task}):res.status(out.status).json({error:out.error});
 }catch(err){return res.status(502).json({error:String(err.message).startsWith('Cloud tasks HTTP')?err.message:'Cloud task request failed; refresh before retrying'});}
};