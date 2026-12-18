/* Authenticated, bounded audio transcription. Recordings are not stored by this
 * application; the uploaded file is forwarded to OpenAI's transcription API. */
const auth=require('../lib/auth');
const MAX_BYTES=2621440;
const formats={'audio/webm':'webm','video/webm':'webm','audio/mp4':'mp4','video/mp4':'mp4','audio/m4a':'m4a','audio/x-m4a':'m4a','audio/ogg':'ogg','application/ogg':'ogg','audio/wav':'wav','audio/wave':'wav','audio/x-wav':'wav','audio/mpeg':'mp3','audio/mp3':'mp3','audio/flac':'flac'};
module.exports=async(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='POST')return res.status(405).json({error:'POST required'});
 if(!auth.authorized(req))return res.status(401).json({error:'Unauthorized'});
 const key=process.env.OPENAI_API_KEY;
 if(!key)return res.status(503).json({error:'Voice transcription requires the existing OpenAI API key.'});
 let body=req.body;
 if(typeof body==='string'){try{body=JSON.parse(body)}catch{return res.status(400).json({error:'Invalid audio request.'})}}
 const mime=typeof body?.mime==='string'?body.mime.toLowerCase().split(';')[0].trim():'';
 const ext=Object.hasOwn(formats,mime)?formats[mime]:null,audio=body?.audio;
 if(!ext||typeof audio!=='string'||audio.length>Math.ceil(MAX_BYTES/3)*4||audio.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(audio))return res.status(400).json({error:'Unsupported or oversized microphone recording.'});
 const file=Buffer.from(audio,'base64');
 if(file.length<100||file.length>MAX_BYTES)return res.status(400).json({error:'No usable audio or recording is larger than 2.5 MB.'});
 const type=mime.startsWith('video/')?'audio/'+ext:mime;
 async function transcribe(model){
  const form=new FormData();
  form.append('model',model);form.append('file',new Blob([file],{type}),'command.'+ext);
  const response=await fetch('https://api.openai.com/v1/audio/transcriptions',{method:'POST',headers:{Authorization:'Bearer '+key},body:form,signal:AbortSignal.timeout(45000)});
  const data=await response.json().catch(()=>({}));
  return {response,data};
 }
 try{
  const configured=process.env.OPENAI_TRANSCRIPTION_MODEL;
  let {response,data}=await transcribe(configured||'gpt-transcribe');
  // Older projects may not yet have access to the latest transcription model.
  const deniedModel=['model_not_found','model_not_available','unsupported_model'].includes(data?.error?.code);
  if(!configured&&!response.ok&&(response.status===404||((response.status===403||response.status===400)&&deniedModel))){
   ({response,data}=await transcribe('gpt-4o-mini-transcribe'));
  }
  if(!response.ok){
   const status=response.status;
   return res.status(status===429?429:502).json({error:status===429?'Voice transcription is rate-limited or out of API credits. Try again shortly.':status===401||status===403?'OpenAI transcription is not authorized for this API project. Check the API key and model access.':status===400?'The microphone recording could not be decoded. Try a new recording.':'Voice transcription service returned HTTP '+status+'. Try again.'});
  }
  const text=typeof data.text==='string'?data.text.trim():'';
  if(!text)return res.status(422).json({error:'No speech was recognized. Hold until Listening appears, then speak clearly.'});
  if(text.length>8000)return res.status(422).json({error:'The spoken instruction is too long. Try a shorter command.'});
  return res.json({text});
 }catch(err){return res.status(502).json({error:err?.name==='TimeoutError'?'Voice transcription timed out. Try a shorter recording.':'Voice transcription service could not be reached. Try again.'})}
};
