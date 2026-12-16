const assert=require('node:assert/strict');
const {io}=require('socket.io-client');
const {startFixture}=require('./lib/player-obs-fixture');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function main(){
  const server=await startFixture(),sockets=[];
  const connect=async()=>{const s=io(server.url,{transports:['websocket'],reconnection:false});sockets.push(s);await new Promise((r,j)=>{s.once('connect',r);s.once('connect_error',j);});return s;};
  const emit=(s,event,p={})=>s.timeout(3000).emitWithAck(event,p);
  const ok=async(s,event,p)=>{const r=await emit(s,event,p);assert.equal(r.ok,true,event+': '+r.error);return r;};
  try{
    const host=await connect(),created=await ok(host,'createRoom',{hostKey:'player-obs-test-host',hostToken:'fixture-host-token',gameId:'general-knowledge'}),code=created.code;
    const people=[],configs=[],observers=[],snapshots=[],states=[];
    for(let i=0;i<4;i++){const s=await connect(),joined=await ok(s,'joinPlayer',{code,name:'Personal '+i});people.push({...joined,socket:s});const initial=await ok(s,'playerObsConfigure',{code});assert.equal(initial.path,null);assert.equal(initial.streaming,null);configs.push(await ok(s,'playerObsStreaming',{code,streaming:true}));}
    const before=await server.ask({action:'records',code});
    const noStream=await ok(people[0].socket,'playerObsStreaming',{code,streaming:false});assert.equal(noStream.path,null);assert.equal(noStream.draftType,null);
    assert.equal((await emit(people[0].socket,'playerObsSettings',{code,settings:{shareDraft:true}})).ok,false);
    assert.equal((await emit(people[0].socket,'playerObsRotate',{code})).ok,false);
    assert.equal((await emit(people[0].socket,'playerObsDraft',{code,revision:1})).ok,false);
    const previousPath=configs[0].path;
    assert.equal((await emit(await connect(),'joinScreen',{code,mode:'player',token:new URLSearchParams(previousPath.split('#')[1]).get('playerObs')})).ok,false);
    configs[0]=await ok(people[0].socket,'playerObsStreaming',{code,streaming:true});assert.notEqual(configs[0].path,previousPath);
    let publicStates=0;host.on('state',()=>publicStates++);
    for(let i=0;i<4;i++){
      const obs=await connect();observers.push(obs);obs.on('playerObsSnapshot',v=>snapshots[i]=v);obs.on('state',v=>states[i]=v);
      const token=new URLSearchParams(configs[i].path.split('#')[1]).get('playerObs');
      const joined=await ok(obs,'joinScreen',{code,mode:'player',token});assert.equal(joined.playerId,people[i].playerId);
      const cameras=await ok(obs,'cameraSubscribe',{code,role:'playerObs',token});assert.equal(cameras.role,'playerObs');assert.equal(cameras.obsPath,undefined);assert.ok(cameras.cameras.every(c=>!c.pushURL));
      for(const role of ['host','player','obs'])assert.equal((await emit(obs,'cameraSubscribe',{code,role,token})).ok,false);
      for(const event of ['cameraPrepare','cameraPublisherConnect','cameraStop','cameraControl'])assert.equal((await emit(obs,event,{code})).ok,false);
      assert.equal((await emit(obs,'joinPlayer',{code,name:'Must not join'})).ok,false);
      for(const event of ['buzz','submitBet','submitFinalAnswer','adjustScore','reportNetworkStats','cameraSubscribe','playerObsSettings'])assert.equal((await emit(obs,event,{code,bet:999,answer:'forged',amount:100,role:'host'})).ok,false,event+' denied to OBS');
    }
    await sleep(30);assert.deepEqual(await server.ask({action:'records',code}),before,'OBS does not alter player sockets/keys/network/slots/audience');assert.equal(publicStates,0,'joining OBS never rebroadcasts room state');
    const stranger=await connect();assert.equal((await emit(stranger,'joinScreen',{code,mode:'player',token:'bad'})).ok,false);
    await server.ask({action:'fixture',code,fields:{phase:'first_turn_quiz',firstTurnQuiz:{question:'Fixture number?',answer:50},firstTurnAnswers:{},firstTurnTimerStatus:'running',firstTurnEndsAt:Date.now()+30000}});await sleep(30);
    for(let i=0;i<4;i++)configs[i]=await ok(people[i].socket,'playerObsConfigure',{code});
    const draft=(i,value,revision=1)=>({code,playerId:people[(i+1)%4].playerId,questionInstanceId:configs[i].questionInstanceId,draftType:'firstTurn',draftValue:value,typing:!!value,revision});
    const countBefore=publicStates;await ok(people[0].socket,'playerObsDraft',draft(0,'secret-hidden'));await sleep(20);
    assert.equal(snapshots[0].draftValue,null);assert.equal(snapshots[0].typing,true);
    for(let i=0;i<4;i++)await ok(people[i].socket,'playerObsSettings',{code,settings:{shareDraft:true,shareSubmitted:true,shareBets:true}});
    assert.equal((await emit(people[1].socket,'playerObsDraft',draft(1,{toString:null},1))).ok,false,'malformed draft object is rejected safely');
    assert.equal((await emit(observers[1],'joinScreen',{code:{toString:null},mode:'player',token:'bad'})).ok,false,'malformed code is rejected safely');
    await sleep(250);
    for(let i=0;i<4;i++)await ok(people[i].socket,'playerObsDraft',draft(i,'draft-private-'+i,2));
    await sleep(25);assert.equal(publicStates,countBefore,'drafts/settings never publish game state');
    for(let i=0;i<4;i++){assert.equal(snapshots[i].draftValue,'draft-private-'+i);assert.ok(!JSON.stringify(snapshots[i]).includes('draft-private-'+((i+1)%4)));}
    const restoredObs=await connect();let restoredSnapshot;restoredObs.on('playerObsSnapshot',v=>restoredSnapshot=v);await ok(restoredObs,'joinScreen',{code,mode:'player',token:new URLSearchParams(configs[1].path.split('#')[1]).get('playerObs')});await sleep(20);assert.equal(restoredSnapshot.draftValue,'draft-private-1','OBS reload restores the current permitted draft');restoredObs.disconnect();
    assert.equal((await emit(people[0].socket,'playerObsDraft',draft(0,'rate',3))).ok,false);
    await ok(people[0].socket,'playerObsSettings',{code,settings:{shareDraft:false}});await sleep(20);assert.equal(snapshots[0].draftValue,null,'hiding removes value at the server');
    await ok(people[0].socket,'submitFirstTurnAnswer',{code,answer:'1450'});await sleep(25);assert.equal(snapshots[0].submitted,true);assert.equal(snapshots[0].acceptedValue,1450,'accepted server answer replaces the draft immediately');
    const oldContext=configs[1].questionInstanceId;
    await server.ask({action:'fixture',code,fields:{phase:'numeric_question',current:{type:'normal',questionType:'numericClosest',ci:0,qi:0,q:'Fixture numeric',a:'42'},numericChallenge:{question:'Fixture numeric',answer:42,value:1000},numericAnswers:{},numericEndsAt:Date.now()+30000}});await sleep(20);
    assert.equal(snapshots[1].draftValue,null);assert.notEqual(snapshots[1].questionInstanceId,oldContext);
    assert.equal((await emit(people[1].socket,'playerObsDraft',draft(1,'stale',99))).ok,false);
    await ok(people[1].socket,'submitNumericAnswer',{code,answer:'0'});await sleep(25);assert.equal(snapshots[1].acceptedValue,0);
    await server.ask({action:'fixture',code,fields:{phase:'final_bets'},players:people.map(p=>({id:p.playerId,fields:{score:2000,bet:null,finalAnswer:''}}))});
    await ok(people[0].socket,'submitBet',{code,bet:5000});await sleep(20);assert.equal(snapshots[0].acceptedValue,2000,'OBS shows the clamped server stake');assert.equal(snapshots[1].bet,null);
    await server.ask({action:'fixture',code,fields:{phase:'final_question',current:{type:'final',q:'Fixture final',a:'secret-correct-answer'}},players:people.map(p=>({id:p.playerId,fields:{finalAnswer:''}}))});
    await ok(people[0].socket,'submitFinalAnswer',{code,answer:'  accepted own final  '});await sleep(20);assert.equal(snapshots[0].acceptedValue,'accepted own final');
    assert.ok(!JSON.stringify(states[1]).includes('accepted own final'));assert.ok(!JSON.stringify(states[1]).includes('secret-correct-answer'));
    await server.ask({action:'fixture',code,fields:{phase:'final_review'}});await sleep(20);assert.ok(!JSON.stringify(states[1]).includes('accepted own final'),'other final answers stay out of private OBS during judging');
    async function stage(fields,players=[],locked=[]){await server.ask({action:'fixture',code,fields:{paused:false,revealAnswer:false,...fields},players,locked});await sleep(20);}
    await stage({phase:'board',current:null,turnPlayerId:people[0].playerId});assert.equal(snapshots[0].status,'Твій хід');
    await stage({phase:'answering',current:{type:'normal',q:'Fixture',a:'hidden',ci:0,qi:0},buzzer:people[0].playerId});assert.ok(snapshots[0].status.includes('першим'));
    await stage({},[{id:people[0].playerId,fields:{falseStartUntil:Date.now()+1500}}]);assert.ok(snapshots[0].falseStartRemainingMs>1000);
    await stage({},[{id:people[0].playerId,fields:{falseStartUntil:0}}],[people[0].playerId]);assert.equal(snapshots[0].status,'Ти відповів неправильно');
    await stage({phase:'result',revealAnswer:true});assert.equal(snapshots[0].status,'Ти відповів правильно');
    await stage({phase:'va_bank_bet',current:{type:'va_bank',q:'Stake fixture',a:'hidden',ci:0,qi:0},vaBankPlayer:people[0].playerId,vaBankBet:null});
    const stakeConfig=await ok(people[0].socket,'playerObsConfigure',{code});await ok(people[0].socket,'playerObsDraft',{code,questionInstanceId:stakeConfig.questionInstanceId,draftType:'vaBankBet',draftValue:'750',typing:true,revision:1});await sleep(20);assert.equal(snapshots[0].draftValue,'750');
    await ok(people[0].socket,'submitVaBankBet',{code,bet:750});await sleep(20);assert.equal(snapshots[0].bet,750);assert.equal(snapshots[1].bet,null);
    await stage({phase:'duel_question',current:{type:'duel',q:'Fixture',a:'hidden',ci:0,qi:0},duelPlayers:[people[0].playerId,people[1].playerId]});assert.ok(snapshots[0].status.includes(people[1].name));
    await stage({phase:'cat_question',current:{type:'cat',q:'Fixture',a:'hidden',ci:0,qi:0},duelPlayers:[],catReceiver:people[0].playerId});assert.ok(snapshots[0].status.includes('передали'));
    await stage({phase:'triplet_result',current:{type:'normal',questionType:'triplet',q:'Fixture',a:'hidden',ci:0,qi:0,triplet:{answererId:people[0].playerId,index:1,total:3,items:[{value:100},{value:100},{value:100}],results:[{correct:true,value:100}]}}});assert.ok(snapshots[0].status.includes('2/3'));
    await stage({phase:'final_result',current:null,finalResults:[...people].reverse().map(p=>({id:p.playerId,name:p.name,score:1000,bet:900,finalAnswer:'result-private-'+p.playerId})),finalRevealCount:1});assert.equal(snapshots[0].status,'Твоє підсумкове місце: 4');assert.ok(!JSON.stringify(states[0]).includes('result-private-'+people[3].playerId),'unrevealed final row is filtered');
    await stage({seasonCeremonyActive:true,seasonRevealCount:1,seasonFinal:{leaderboard:[...people].reverse().map(p=>({name:p.name.toLocaleUpperCase('uk'),seasonPoints:10}))}});assert.equal(snapshots[0].status,'Твоє підсумкове місце: 4','season rows without IDs and with changed name case still announce own place');
    await stage({seasonCeremonyActive:false,seasonFinal:null});
    const otherHost=await connect(),other=await ok(otherHost,'createRoom',{hostKey:'player-obs-test-host',hostToken:'other-host',gameId:'general-knowledge'});assert.equal((await emit(await connect(),'joinScreen',{code:other.code,mode:'player',token:new URLSearchParams(configs[1].path.split('#')[1]).get('playerObs')})).ok,false,'token is room scoped');await ok(otherHost,'closeRoom',{code:other.code});
    const updated=await ok(people[0].socket,'playerObsRotate',{code});
    const oldToken=new URLSearchParams(configs[0].path.split('#')[1]).get('playerObs');
    assert.equal((await emit(await connect(),'joinScreen',{code,mode:'player',token:oldToken})).ok,false);
    assert.notEqual(updated.path,configs[0].path);
    const metadata=await fetch(server.url+'/games/general-knowledge.json').then(r=>r.json());assert.ok(!JSON.stringify(metadata).includes('answer'));assert.ok(metadata.rounds[0].categories[0].questions.every(q=>Object.keys(q).every(k=>k==='value')));
    const media=await fetch(server.url+'/media/surprise_tibetan_fox.jpg');assert.equal(media.status,200);const tag=media.headers.get('etag');assert.ok(tag);await media.arrayBuffer();assert.equal((await fetch(server.url+'/media/surprise_tibetan_fox.jpg',{headers:{'if-none-match':tag,'cache-control':'max-age=0'}})).status,304);
    const rec=await server.ask({action:'records',code});observers[2].disconnect();await sleep(25);assert.deepEqual(await server.ask({action:'records',code}),rec,'closing OBS leaves PLAYER connected');
    await ok(people[3].socket,'leavePlayer',{code});assert.equal((await emit(await connect(),'joinScreen',{code,mode:'player',token:new URLSearchParams(configs[3].path.split('#')[1]).get('playerObs')})).ok,false,'removed player token is revoked');
    await ok(host,'closeRoom',{code});assert.equal((await emit(await connect(),'joinScreen',{code,mode:'player',token:new URLSearchParams(updated.path.split('#')[1]).get('playerObs')})).ok,false);
    console.log('PASS POBS: four isolated read-only identities, no player/socket/BUZZ effects, private drafts <=4/s, privacy clearing, stale context rejection, accepted first/numeric/final/stakes, token revocation, game metadata secrecy, media 304, cleanup.');
  }finally{sockets.forEach(s=>s.disconnect());server.stop();}
  const off=await startFixture({PLAYER_OBS_ENABLED:'false',HOST_KEY:''});
  try{const html=await fetch(off.url+'/play').then(r=>r.text());assert.ok(!html.includes('src="/player-obs.js"'));assert.ok(!html.includes('href="/player-obs.css"'));const metadata=await fetch(off.url+'/games/general-knowledge.json?key=arbitrary').then(r=>r.json());assert.ok(metadata.rounds[0].categories[0].questions.every(q=>Object.keys(q).every(k=>k==='value')),'a keyless server never gives full game JSON to an OBS');console.log('PASS POBS-01: flag off injects no assets or personal subscriptions; keyless game endpoint remains safe.');}finally{off.stop();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
