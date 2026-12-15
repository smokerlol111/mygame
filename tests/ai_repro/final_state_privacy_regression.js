const assert=require('node:assert/strict');
const {io}=require('socket.io-client');
const {startFixture}=require('./lib/player-obs-fixture');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function main(){
 const server=await startFixture(),sockets=[];
 const connect=async()=>{const s=io(server.url,{transports:['websocket'],reconnection:false});sockets.push(s);s.on('state',v=>s.state=v);await new Promise((r,j)=>{s.once('connect',r);s.once('connect_error',j);});return s;};
 const ok=async(s,event,p)=>{const r=await s.timeout(5000).emitWithAck(event,p);assert.equal(r.ok,true,event+': '+r.error);return r;};
 const wait=async(fn)=>{const end=Date.now()+5000;while(!fn()){assert.ok(Date.now()<end,'state delivery');await sleep(10);}};
 try{
  let host=await connect();const hostToken='privacy-host';
  const {code}=await ok(host,'createRoom',{hostKey:'player-obs-test-host',hostToken,gameId:'general-knowledge'}),players=[],observers=[];
  for(let i=0;i<4;i++){const socket=await connect(),joined=await ok(socket,'joinPlayer',{code,name:'Privacy '+i});const config=await ok(socket,'playerObsStreaming',{code,streaming:true});players.push({...joined,socket,config});}
  const screen=await connect();await ok(screen,'joinScreen',{code});observers.push(screen);
  for(const p of players){const s=await connect(),token=new URLSearchParams(p.config.path.split('#')[1]).get('playerObs');await ok(s,'joinScreen',{code,mode:'player',token});observers.push(s);}
  const spectator=await connect();await ok(spectator,'getAudienceState',{code});observers.push(spectator);
  const scores=[3889,2778,1667,556];
  await server.ask({action:'fixture',code,fields:{phase:'final_review',current:{type:'final',q:'Final',a:'Answer'}},players:players.map((p,i)=>({id:p.playerId,fields:{score:[4000,3000,2000,1000][i],bet:[111,222,333,444][i],finalAnswer:'private-answer-'+i}}))});
  await wait(()=>screen.state?.phase==='final_review');assert.ok(screen.state.players.every(p=>p.finalAnswer===''),'other answers cannot be collected during review for use after calculation');assert.ok(host.state.players.every(p=>p.finalAnswer.startsWith('private-answer-')));
  await ok(host,'scoreFinal',{code,results:[]});await wait(()=>screen.state?.phase==='final_result');
  function inspect(state,count){
   assert.equal(state.finalResults.length,4);
   for(let i=0;i<4;i++){
    const announced=i>=4-count;
    assert.deepEqual(announced?state.finalResults[i].score:state.finalResults[i],announced?scores[i]:{});
    const p=state.players.find(p=>p.id===players[i].playerId);
    assert.equal(p.score,announced?scores[i]:null);
    if(!announced){assert.equal(p.finalAnswer,'');assert.ok(!JSON.stringify(state).includes('private-answer-'+i));assert.ok(!JSON.stringify(state).includes(String(scores[i])));}
   }
  }
  for(let n=0;n<=4;n++){
   if(n)await ok(host,'revealNextFinalResult',{code});
   await wait(()=>observers.every(s=>s.state?.finalRevealCount===n));
   for(const s of [...players.map(p=>p.socket),...observers])inspect(s.state,n);
   assert.deepEqual(host.state.finalResults.map(p=>p.score),scores,'HOST retains all scores');
   assert.ok(host.state.finalResults.every(p=>p.finalAnswer.startsWith('private-answer-')));
   if(n===0){
    const latePlayer=await connect(),ack=await ok(latePlayer,'joinPlayer',{code,playerId:players[0].playerId,playerKey:players[0].playerKey});inspect(ack.state,0);players[0].socket=latePlayer;
    const lateScreen=await connect();await ok(lateScreen,'joinScreen',{code});await wait(()=>!!lateScreen.state);inspect(lateScreen.state,0);observers.push(lateScreen);
    await ok(lateScreen,'joinScreen',{code,mode:'host',forHost:true});await sleep(10);inspect(lateScreen.state,0);
    const latePersonal=await connect();await ok(latePersonal,'joinScreen',{code,mode:'player',token:new URLSearchParams(players[1].config.path.split('#')[1]).get('playerObs')});await wait(()=>!!latePersonal.state);inspect(latePersonal.state,0);observers.push(latePersonal);
    const rehost=await connect(),rejoined=await ok(rehost,'rejoinHost',{code,hostToken});assert.deepEqual(rejoined.state.finalResults.map(p=>p.score),scores);host=rehost;
    await server.ask({action:'fixture',code,fields:{paused:true,pausedPhase:'final_result',phase:'paused'}});await wait(()=>screen.state.phase==='paused');inspect(screen.state,0);
    await server.ask({action:'fixture',code,fields:{paused:false,pausedPhase:null,phase:'final_result'}});
    const season=await ok(host,'createSeason',{code,name:'Privacy season'});
    await ok(host,'saveSeasonResult',{code,seasonId:season.id,isGrandFinal:true});await wait(()=>!!screen.state.seasonFinal);
    assert.ok(screen.state.seasonFinal.leaderboard.every(row=>Object.keys(row).length===0),'unstarted seasonal order is absent');
    const pub=await fetch(server.url+'/api/seasons').then(r=>r.json());assert.equal(pub.seasons[0].games.length,0);assert.ok(!JSON.stringify(pub).includes('3889'));
    const forged=await fetch(server.url+'/api/seasons?forHost=true',{headers:{'X-Quiz-Room':code,'X-Quiz-Host-Token':'wrong'}}).then(r=>r.json());assert.equal(forged.seasons[0].games.length,0);
    const admin=await fetch(server.url+'/api/seasons',{headers:{'X-Quiz-Room':code,'X-Quiz-Host-Token':hostToken}}).then(r=>r.json());assert.equal(admin.seasons[0].games.length,1);assert.ok(JSON.stringify(admin).includes('3889'));
   }
  }
  await ok(host,'startSeasonCeremony',{code});await wait(()=>screen.state.seasonCeremonyActive);
  for(let n=0;n<=4;n++){
   if(n)await ok(host,'revealNextSeasonResult',{code});await wait(()=>screen.state.seasonRevealCount===n);
   assert.ok(screen.state.seasonFinal.leaderboard.slice(0,4-n).every(row=>Object.keys(row).length===0));
   assert.equal(screen.state.seasonFinal.leaderboard.slice(4-n).filter(row=>typeof row.score==='number').length,n);
   const pub=await fetch(server.url+'/api/seasons').then(r=>r.json());assert.equal(pub.seasons[0].games.length,n===4?1:0,'public history waits until announcements finish');
  }
  await server.ask({action:'fixture',code,fields:{savingSeasonResult:true,savedSeasonGameId:null}});
  assert.equal((await fetch(server.url+'/api/seasons').then(r=>r.json())).seasons[0].games.length,0,'room code protects publication while save is in flight and ID is not assigned');
  await server.ask({action:'fixture',code,fields:{savingSeasonResult:false}});
  await ok(host,'restartSameGame',{code});await wait(()=>screen.state.phase==='lobby');assert.equal(screen.state.finalResults,null);assert.ok(screen.state.players.every(p=>p.score===0));
  console.log('PASS: unannounced score/rank/answers absent from PLAYER, OBS and audience payloads, late joins/reconnect/paused state; full HOST state; season placeholders and private/public history; restart and in-flight save protection.');
 }finally{sockets.forEach(s=>s.disconnect());server.stop();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
