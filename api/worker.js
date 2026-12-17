const auth=require('../lib/auth');
const {configuration,cronAuthorized,database,tick}=require('../lib/task-execution');
module.exports=async(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='GET')return res.status(405).json({error:'GET required'});
 if(req.query?.action==='status'&&auth.authorized(req))return res.json(configuration());
 if(!cronAuthorized(req))return res.status(401).json({error:'Unauthorized'});
 if(!configuration().configured)return res.status(503).json({error:'Background worker not configured'});
 try{return res.json(await tick(database()))}catch(err){return res.status(502).json({error:String(err.message).startsWith('Cloud tasks HTTP')?err.message:'Worker storage or execution request failed'});}
};