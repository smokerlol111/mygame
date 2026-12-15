// Local controlled comparison: separate browser cache/profile for each OBS.
// Counts uncompressed HTTP bodies + outbound Engine.IO application payloads,
// not Render billing, physical OBS Studio CPU/GPU, or live WebRTC camera load.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {performance}=require('node:perf_hooks');
const {io}=require('socket.io-client');
const {startFixture}=require('./lib/player-obs-fixture');
const {startEdge}=require('./lib/edge');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function scenario(extra){
  const server=await startFixture(),sockets=[],browsers=[],pages=[];
  const connect=async()=>{const s=io(server.url,{transports:['websocket'],reconnection:false});sockets.push(s);await new Promise((r,j)=>{s.once('connect',r);s.once('connect_error',j);});return s;};
  const ok=async(s,event,p)=>{const v=await s.timeout(5000).emitWithAck(event,p);assert.equal(v.ok,true,event);return v;};
  try{
    const host=await connect(),{code}=await ok(host,'createRoom',{hostKey:'player-obs-test-host',gameId:'general-knowledge'}),people=[];
    for(let i=0;i<4;i++){const socket=await connect(),p=await ok(socket,'joinPlayer',{code,name:'Load '+i});people.push({...p,socket});await ok(socket,'playerObsStreaming',{code,streaming:true});await ok(socket,'playerObsSettings',{code,settings:{shareDraft:true}});}
    const setupBefore=await server.ask({action:'metrics'});
    for(let i=0;i<=extra;i++){
      let route='/screen/'+code;
      if(i){const cfg=await ok(people[i-1].socket,'playerObsConfigure',{code});route=cfg.path;}
      const browser=await startEdge({muteAudio:true,hostResolverRules:'MAP vdo.ninja ~NOTFOUND'});browsers.push(browser);
      const page=await browser.page(server.url+route,1920,1080,{ready:'document.readyState==="complete" && !!document.getElementById("obsPlayerCameras")'});pages.push(page);
      await page.metrics();
    }
    await sleep(200);
    const setupAfter=await server.ask({action:'metrics'});
    const fixture=fields=>server.ask({action:'fixture',code,fields});
    async function run(){
      const before=await server.ask({action:'metrics'}),browserBefore=await Promise.all(pages.map(p=>p.metrics())),started=performance.now();
      for(const [kind,file]of[['imageReveal','surprise_tibetan_fox.jpg'],['audio','simpsons-doh.mp3'],['video','memes_subscribers_1000_bart_ya_tak_umiyu.mp4']]){
        await fixture({phase:'question',current:{type:'normal',ci:0,qi:0,q:'Traffic fixture',a:'unrevealed',value:100,questionType:kind,...(kind==='imageReveal'?{image:'/media/'+file,revealStage:0,revealValues:[100]}:{media:'/media/'+file,videoPlaying:false,audioPlaying:false,videoTime:0,audioTime:0})}});
        await sleep(650);
      }
      await fixture({phase:'numeric_question',current:{type:'normal',ci:0,qi:0,q:'Numeric traffic fixture',a:'100',questionType:'numericClosest'},numericChallenge:{question:'Numeric traffic fixture',answer:100,value:100},numericAnswers:{},numericEndsAt:Date.now()+30000});
      const configs=await Promise.all(people.map(p=>ok(p.socket,'playerObsConfigure',{code})));
      for(let tick=0;tick<8;tick++){await Promise.all(people.map((p,i)=>ok(p.socket,'playerObsDraft',{code,questionInstanceId:configs[i].questionInstanceId,draftType:'numeric',draftValue:String(tick*100+i),typing:true,revision:tick+1})));await sleep(260);}
      await fixture({phase:'board',current:null,numericChallenge:null});await sleep(200);
      const elapsedMs=performance.now()-started,after=await server.ask({action:'metrics'}),browserAfter=await Promise.all(pages.map(p=>p.metrics()));
      return {elapsedMs:Math.round(elapsedMs),httpBodyBytes:after.httpBytes-before.httpBytes,websocketPayloadBytes:after.websocketBytes-before.websocketBytes,serverCpuMs:((after.cpu.user-before.cpu.user)+(after.cpu.system-before.cpu.system))/1000,serverRssBytes:after.rss,browserTaskMs:browserAfter.reduce((sum,v,i)=>sum+(v.TaskDuration-browserBefore[i].TaskDuration)*1000,0),browserJsHeapBytes:browserAfter.reduce((sum,v)=>sum+v.JSHeapUsedSize,0),domNodes:browserAfter.reduce((sum,v)=>sum+v.Nodes,0)};
    }
    const cold=await run(),warm=await run(),buzzLatency=[];
    for(let n=0;n<5;n++){
      await fixture({phase:'buzz',paused:false,current:{type:'normal',ci:0,qi:0,q:'Buzz fixture',a:'Fixture',value:100},buzzer:null,buzzCandidates:[],buzzReactions:{},buzzOpensAt:Date.now()-100});
      const started=performance.now();
      const received=new Promise(resolve=>{const handler=s=>{if(s.phase==='answering'){people[0].socket.off('state',handler);resolve(performance.now()-started);}};people[0].socket.on('state',handler);});
      await ok(people[0].socket,'buzz',{code,pressedAtServerTime:Date.now()});buzzLatency.push(await received);
    }
    buzzLatency.sort((a,b)=>a-b);
    const result={extraPlayerObs:extra,totalObs:extra+1,bootstrapHttpBodyBytes:setupAfter.httpBytes-setupBefore.httpBytes,cold,warm,buzzMs:{samples:5,min:buzzLatency[0],median:buzzLatency[2],max:buzzLatency[4]}};
    await ok(host,'closeRoom',{code});return result;
  }finally{for(const page of pages)await page.close();for(const browser of browsers)browser.stop();sockets.forEach(s=>s.disconnect());server.stop();}
}
async function main(){
  const rows=[];
  for(const count of [0,1,2,4]){const row=await scenario(count);rows.push(row);console.log('PASS load scenario '+row.totalObs+' OBS: cold '+row.cold.httpBodyBytes+' HTTP bytes; warm '+row.warm.httpBodyBytes+' HTTP bytes; BUZZ median '+row.buzzMs.median.toFixed(1)+'ms');}
  const date=process.env.QUIZ_TEST_DATE||new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Kiev',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const directory=path.resolve('output/player-obs');fs.mkdirSync(directory,{recursive:true});fs.writeFileSync(path.join(directory,'load-report.json'),JSON.stringify({date,method:'Isolated localhost, separate headless Edge profile/cache per OBS, same 3 media fixtures and 32 draft updates per pass, cold then warm, 5 actual server-confirmed BUZZ presses per scenario; fair arbitration window 90ms',limits:['Application payload/body bytes, not Render billed egress','Server RSS/CPU and browser JS/main-thread metrics, not physical OBS Studio CPU/GPU','No real WebRTC camera receivers; no multi-hour soak test','Synthetic fixtures and shortened durations; do not extrapolate to a full game or monthly quota'],rows},null,2)+'\n');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
