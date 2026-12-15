// Metadata/socket stress, not WebRTC encoding, physical OBS, GPU or Render egress.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {performance}=require('node:perf_hooks');
const {io}=require('socket.io-client');
const {startFixture}=require('./lib/player-obs-fixture');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const roundsMs=Number(process.env.QUIZ_AUDIT_STRESS_MS||30000);
const quantile=(v,q)=>[...v].sort((a,b)=>a-b)[Math.min(v.length-1,Math.floor(v.length*q))];
async function scenario(roomCount,audiencePerRoom){
 const server=await startFixture(),sockets=[],rooms=[],pendingTasks=[];let trafficTimer;
 const connect=async()=>{const s=io(server.url,{transports:['websocket'],reconnection:false});sockets.push(s);await new Promise((r,j)=>{s.once('connect',r);s.once('connect_error',j);});return s;};
 const ok=async(s,event,p)=>{const r=await s.timeout(7000).emitWithAck(event,p);assert.equal(r.ok,true,event+': '+r.error);return r;};
 const fixture=(code,fields,players=[])=>server.ask({action:'fixture',code,fields,players});
 let privateMessages=0,publicMessages=0,privacyLeaks=0,commandCount=0,rateRejections=0;
 try{
  for(let ri=0;ri<roomCount;ri++){
   const host=await connect(),{code}=await ok(host,'createRoom',{hostKey:'player-obs-test-host',hostToken:'audit-host-'+ri,gameId:'general-knowledge'}),players=[],observers=[],audience=[];
   host.on('state',s=>{publicMessages++;if(JSON.stringify(s).includes('audit-draft-private-'))privacyLeaks++;});
   for(let i=0;i<4;i++){const socket=await connect(),p=await ok(socket,'joinPlayer',{code,name:'Stress '+ri+' '+i}),cfg=await ok(socket,'playerObsStreaming',{code,streaming:true});await ok(socket,'playerObsSettings',{code,settings:{shareDraft:true}});players.push({...p,socket,cfg,draftPrefix:'audit-draft-private-'+ri+'-'+i+'-'});}
   const camera=await ok(host,'cameraSubscribe',{code,role:'host'}),hostObs=await connect();await ok(hostObs,'joinScreen',{code});await ok(hostObs,'cameraSubscribe',{code,role:'obs',token:new URLSearchParams(camera.obsPath.split('#')[1]).get('camera')});observers.push(hostObs);
   for(const p of players){const obs=await connect(),token=new URLSearchParams(p.cfg.path.split('#')[1]).get('playerObs');obs.on('playerObsSnapshot',v=>{privateMessages++;if(v.code!==code||v.playerId!==p.playerId||v.draftValue&& !v.draftValue.startsWith(p.draftPrefix))privacyLeaks++;});await ok(obs,'joinScreen',{code,mode:'player',token});await ok(obs,'cameraSubscribe',{code,role:'playerObs',token});observers.push(obs);}
   for(const p of players){await ok(p.socket,'cameraSubscribe',{code,role:'player'});const invite=await ok(p.socket,'cameraPrepare',{code});await ok(await connect(),'cameraPublisherConnect',{code,ticket:new URLSearchParams(invite.invitePath.split('#')[1]).get('ticket')});}
   await ok(host,'openAudienceRound',{code,roundIndex:0});
   for(let start=0;start<audiencePerRoom;start+=25)await Promise.all(Array.from({length:Math.min(25,audiencePerRoom-start)},async(_,i)=>{const socket=await connect();await ok(socket,'joinAudience',{code,name:'Viewer '+(start+i)});audience.push(socket);}));
   await fixture(code,{phase:'numeric_question',current:{type:'normal',ci:0,qi:0,q:'Audit numeric',a:'7',questionType:'numericClosest',value:100},numericChallenge:{question:'Audit numeric',answer:7,value:100},numericAnswers:{},numericEndsAt:Date.now()+roundsMs+10000});
   for(const p of players)p.cfg=await ok(p.socket,'playerObsConfigure',{code});
   rooms.push({code,host,players,observers,audience,revision:0});
  }
  const before=await server.ask({action:'metrics'}),start=performance.now(),latencies=[];
  for(let tick=0;performance.now()-start<roundsMs;tick++){
   const frameStart=performance.now();
   await Promise.all(rooms.flatMap(room=>room.players.map(async p=>{const at=performance.now();const r=await p.socket.timeout(7000).emitWithAck('playerObsDraft',{code:room.code,questionInstanceId:p.cfg.questionInstanceId,draftType:'numeric',draftValue:p.draftPrefix+tick,typing:true,revision:tick+1});commandCount++;if(!r.ok){assert.equal(r.error,'rate-limited');rateRejections++;}latencies.push(performance.now()-at);} )));
   if(tick%4===0)await Promise.all(rooms.flatMap(room=>room.observers.flatMap(obs=>room.players.map(p=>ok(obs,'cameraReceiverStatus',{code:room.code,playerId:p.playerId,revision:0,status:tick%8?'lost':'active'})))));
   await sleep(Math.max(0,260-(performance.now()-frameStart)));
  }
  const after=await server.ask({action:'metrics'});
  const buzzLatency=[];
  trafficTimer=setInterval(()=>{const tasks=rooms.flatMap(room=>room.observers.map(obs=>obs.timeout(2000).emitWithAck('cameraReceiverStatus',{code:room.code,playerId:room.players[0].playerId,revision:0,status:Date.now()%2?'lost':'active'}).catch(()=>null)));pendingTasks.push(...tasks);},300);
  for(let n=0;n<20;n++)for(const room of rooms){
   await fixture(room.code,{phase:'buzz',current:{type:'normal',ci:0,qi:0,q:'Audit BUZZ',a:'7',value:100},numericChallenge:null,buzzer:null,buzzCandidates:[],buzzReactions:{},buzzOpensAt:Date.now()-100});
   const at=performance.now(),received=new Promise((resolve,reject)=>{const timeout=setTimeout(()=>{room.players[0].socket.off('state',handler);reject(Error('BUZZ state timeout'));},3000);const handler=s=>{if(s.phase==='answering'){clearTimeout(timeout);room.players[0].socket.off('state',handler);resolve(performance.now()-at);}};room.players[0].socket.on('state',handler);});
   await ok(room.players[0].socket,'buzz',{code:room.code,pressedAtServerTime:Date.now()});buzzLatency.push(await received);
  }
  clearInterval(trafficTimer);await Promise.all(pendingTasks);
  let audienceAnswers=0;
  for(const room of rooms){
   if(room.audience.length){await ok(room.host,'openAudienceRound',{code:room.code,roundIndex:0});await ok(room.host,'startAudienceQuestion',{code:room.code});await Promise.all(room.audience.map(socket=>ok(socket,'submitAudienceAnswer',{code:room.code,option:0}).then(()=>audienceAnswers++)));await ok(room.host,'finishAudienceQuestion',{code:room.code});}
   await fixture(room.code,{phase:'final_review',current:{type:'final',q:'Audit final',a:'7'},numericChallenge:null},room.players.map((p,i)=>({id:p.playerId,fields:{score:2000+i*100,bet:100,finalAnswer:'audit final'}})));
   await ok(room.host,'scoreFinal',{code:room.code,results:room.players.map(p=>({playerId:p.playerId,correct:true}))});for(let n=0;n<4;n++)await ok(room.host,'revealNextFinalResult',{code:room.code});
  }
  // Repeated OBS subscribe/disconnect must not take over PLAYER identities.
  const records=await Promise.all(rooms.map(room=>server.ask({action:'records',code:room.code})));
  for(let n=0;n<30;n++)for(const room of rooms){const obs=await connect();const p=room.players[n%4],token=new URLSearchParams(p.cfg.path.split('#')[1]).get('playerObs');await ok(obs,'joinScreen',{code:room.code,mode:'player',token});await ok(obs,'cameraSubscribe',{code:room.code,role:'playerObs',token});obs.disconnect();}
  for(let i=0;i<rooms.length;i++){const now=await server.ask({action:'records',code:rooms[i].code});assert.deepEqual(now.players.map(({rtt,jitter,samples,...p})=>p),records[i].players.map(({rtt,jitter,samples,...p})=>p));await ok(rooms[i].host,'closeRoom',{code:rooms[i].code});}
  assert.equal(privacyLeaks,0);sockets.forEach(s=>s.disconnect());await sleep(300);
  const final=await server.ask({action:'metrics'});assert.equal(final.rooms,0);assert.equal(final.sockets,0,'no orphan socket connections after cleanup');
  return {rooms:roomCount,audiencePerRoom,totalSocketsAtLoad:before.sockets,elapsedMs:Math.round(after?performance.now()-start:0),steadyMs:Math.round(roundsMs),draftCommands:commandCount,rateRejections,privateMessages,publicMessages,privacyLeaks,audienceAnswers,draftAckMs:{median:quantile(latencies,.5),p95:quantile(latencies,.95),max:Math.max(...latencies)},buzzMs:{samples:buzzLatency.length,median:quantile(buzzLatency,.5),p95:quantile(buzzLatency,.95),max:Math.max(...buzzLatency)},steadyServer:{cpuMs:(after.cpu.user-before.cpu.user+after.cpu.system-before.cpu.system)/1000,rssBytes:after.rss,heapBytes:after.heap,eventLoop:after.eventLoop,websocketPayloadBytes:after.websocketBytes-before.websocketBytes},cleanup:{rooms:final.rooms,sockets:final.sockets,rssBytes:final.rss,heapBytes:final.heap}};
 }finally{clearInterval(trafficTimer);sockets.forEach(s=>s.disconnect());server.stop();}
}
(async()=>{const report={date:'2026-12-14',scope:'Isolated localhost sockets. 4 draft senders, 5 OBS metadata receivers and 4 stub publishers per room. No browser rendering/WebRTC/GPU/Render billing in this test.',rows:[]};for(const [rooms,audience]of [[1,0],[1,100],[1,300],[2,150]]){const row=await scenario(rooms,audience);report.rows.push(row);console.log('PASS stress',JSON.stringify(row));const dir=path.resolve('output/change-audit');fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'stress-report.json'),JSON.stringify(report,null,2)+'\n');}})().catch(e=>{console.error(e);process.exitCode=1;});
