const crypto = require('node:crypto');
const VIEWERS = 'player-obs-viewers';
const defaults = () => ({ showCameras:true, shareDraft:false, shareBets:false, shareTyping:true, highlightSelf:true, shareSubmitted:false });
const soundDefaults=()=>({music:1,media:1,gong:1,buzz:1,effects:1,awards:1,muted:false});
const random = () => crypto.randomBytes(32).toString('hex');
const has = (object, key) => Object.prototype.hasOwnProperty.call(object || {}, key);
function matches(a,b) {
  if(typeof a!=='string'||typeof b!=='string')return false;
  const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&crypto.timingSafeEqual(x,y);
}
function contextType(room) {
  const phase=room.paused?room.pausedPhase:room.phase;
  if(phase==='first_turn_quiz')return 'firstTurn';
  if(['numeric_ready','numeric_question'].includes(phase))return 'numeric';
  if(phase==='final_bets')return 'finalBet';
  if(['final_ready','final_question'].includes(phase))return 'finalAnswer';
  if(phase==='va_bank_bet')return 'vaBankBet';
  return null;
}
function projectState(input) {
  // The legacy room state exposes complete result arrays before the reveal counter.
  // PLAYER OBS receives only officially revealed rows, never another private answer.
  const state=JSON.parse(JSON.stringify(input));
  for(const p of state.players||[])p.finalAnswer='';
  for(const [container,count,fields]of[
    [state.finalResults,state.finalRevealCount,['bet','finalAnswer']],
    [state.numericChallenge?.results,state.numericChallenge?.revealCount,['answer','diff']],
    [state.firstTurnQuiz?.results,state.firstTurnQuiz?.revealCount,['answer','diff','delta']],
  ])if(Array.isArray(container))container.forEach((row,index)=>{
    if(index<container.length-Number(count||0))for(const field of fields)delete row[field];
  });
  return state;
}
function createPlayerObsService({io,getRoom,publicState,enabled=false,onViewerRevoked=()=>{}}) {
  const sessions=new Map(),subscribers=new Map();
  const playerFor=(socket,room)=>room?.players.find(p=>p.id===socket.data.playerId&&p.socketId===socket.id);
  function session(room) {
    let s=sessions.get(room.code);
    if(!s){s={room,entries:new Map(),context:null,reference:null,firstAnswers:null,questionInstanceId:random(),type:null,round:null};sessions.set(room.code,s);}
    const type=contextType(room),reference=type==='firstTurn'?room.firstTurnQuiz:room.current;
    if(type!==s.type||reference!==s.reference||s.round!==room.round||(type==='firstTurn'&&s.firstAnswers!==room.firstTurnAnswers)) {
      s.type=type;s.reference=reference;s.round=room.round;s.firstAnswers=room.firstTurnAnswers;s.questionInstanceId=random();
      for(const e of s.entries.values()){e.draft=null;e.clientRevision=-1;e.lastDraftAt=0;}
    }
    return s;
  }
  function entry(s,p) {
    if(!s.entries.has(p.id))s.entries.set(p.id,{streaming:null,token:null,settings:defaults(),sound:soundDefaults(),draft:null,clientRevision:-1,lastDraftAt:0,revision:0,lastConfig:''});
    return s.entries.get(p.id);
  }
  const pathFor=(room,e)=>`/screen/${encodeURIComponent(room.code)}?mode=player#playerObs=${e.token}`;
  function config(s,p,e) {return {ok:true,code:s.room.code,playerId:p.id,streaming:e.streaming,path:e.streaming?pathFor(s.room,e):null,settings:e.settings,sound:e.sound,nextRevision:e.clientRevision+1,questionInstanceId:e.streaming?s.questionInstanceId:null,draftType:e.streaming?s.type:null};}
  function emitConfig(s,p,e,force=false) {
    const value=config(s,p,e),signature=JSON.stringify({...value,nextRevision:0});
    if(p.socketId&&(force||e.configSocket!==p.socketId||e.lastConfig!==signature)){e.lastConfig=signature;e.configSocket=p.socketId;io.to(p.socketId).emit('playerObsConfig',value);}
  }
  function accepted(room,p) {
    const phase=room.paused?room.pausedPhase:room.phase;
    if(phase.startsWith('first_turn'))return {type:'firstTurn',submitted:has(room.firstTurnAnswers,p.id),value:room.firstTurnAnswers?.[p.id]};
    if(phase.startsWith('numeric'))return {type:'numeric',submitted:has(room.numericAnswers,p.id),value:room.numericAnswers?.[p.id]};
    if(phase.startsWith('final_')) {
      if(phase==='final_bets')return {type:'finalBet',submitted:p.bet!==null,value:p.bet};
      return {type:'finalAnswer',submitted:!!p.finalAnswer,value:p.finalAnswer};
    }
    if(room.current?.type==='va_bank'&&room.vaBankPlayer===p.id)return {type:'vaBankBet',submitted:room.vaBankBet!==null,value:room.vaBankBet};
    return {type:null,submitted:false};
  }
  function status(room,p) {
    if(room.paused||room.phase==='paused')return 'Гру призупинено';
    if(Number(p.falseStartUntil)>Date.now())return 'Фальстарт — зачекай';
    if(room.answeringLocked?.has(p.id))return 'Ти відповів неправильно';
    if(room.phase==='board'&&room.turnPlayerId===p.id)return 'Твій хід';
    if(room.phase==='answering'&&room.buzzer===p.id)return 'Ти натиснув першим. Ти відповідаєш';
    if(['result','video_result'].includes(room.phase)&&room.revealAnswer&&(room.buzzer===p.id||room.catReceiver===p.id||room.vaBankPlayer===p.id))return 'Ти відповів правильно';
    if(room.phase==='cat_question'&&room.catReceiver===p.id)return 'Тобі передали питання. Ти відповідаєш';
    if(room.current?.triplet?.answererId===p.id){const t=room.current.triplet;return `Твій триплет: ${Number(t.index)+1}/${t.total}; ${(t.results||[]).filter(r=>r.correct).length} правильних`;}
    if(room.duelPlayers?.includes(p.id)){const opponent=room.players.find(x=>room.duelPlayers.includes(x.id)&&x.id!==p.id);return `Твій суперник: ${opponent?.name||'очікуємо вибір'}`;}
    if(room.phase==='final_result') {
      const ranking=room.seasonCeremonyActive?room.seasonFinal?.leaderboard:room.finalResults;
      const count=room.seasonCeremonyActive?room.seasonRevealCount:room.finalRevealCount;
      let index=ranking?.findIndex(x=>x.id===p.id)??-1;
      if(index<0)index=ranking?.findIndex(x=>String(x.name||'').trim().toLocaleLowerCase('uk')===String(p.name||'').trim().toLocaleLowerCase('uk'))??-1;
      if(index>=0&&index>=ranking.length-Number(count||0))return `Твоє підсумкове місце: ${index+1}`;
    }
    return 'Ти в грі';
  }
  function snapshot(s,p,e) {
    const room=s.room,a=accepted(room,p),betType=['finalBet','vaBankBet'].includes(s.type);
    const showDraft=betType?e.settings.shareBets:e.settings.shareDraft;
    const draft=e.draft&&showDraft&&!a.submitted?e.draft.value:null;
    let value=null;
    if(a.submitted&&(a.type.endsWith('Bet')?e.settings.shareBets:e.settings.shareSubmitted))value=a.value;
    const ownBet=room.phase.startsWith('final_')&&p.bet!==null?p.bet:room.current?.type==='va_bank'&&room.vaBankPlayer===p.id?room.vaBankBet:null;
    return {code:room.code,playerId:p.id,phase:room.phase,questionInstanceId:s.questionInstanceId,draftType:s.type,
      settings:e.settings,sound:e.sound,draftValue:draft,typing:e.settings.shareTyping&&!!e.draft?.typing&&!a.submitted,
      submitted:a.submitted,acceptedType:a.type,acceptedValue:value,bet:e.settings.shareBets?ownBet:null,
      status:status(room,p),falseStartUntil:Number(p.falseStartUntil||0),falseStartRemainingMs:Math.max(0,Number(p.falseStartUntil||0)-Date.now()),revision:++e.revision,updatedAt:Date.now()};
  }
  function revoke(s,id,reason='Посилання відкликано') {
    for(const [socketId,sub]of subscribers)if(sub.code===s.room.code&&sub.playerId===id){
      subscribers.delete(socketId);const socket=io.sockets.sockets.get(socketId);
      if(socket)onViewerRevoked(socket);
      socket?.emit('playerObsRevoked',{code:sub.code,reason});socket?.leave(sub.code);socket?.leave(VIEWERS);
    }
  }
  function changed(room,state) {
    if(!enabled||!sessions.has(room.code))return;
    const s=session(room);
    for(const id of s.entries.keys())if(!room.players.some(p=>p.id===id)){revoke(s,id,'Гравця видалено');s.entries.delete(id);}
    for(const p of room.players){const e=s.entries.get(p.id);if(e)emitConfig(s,p,e);}
    let projected;
    for(const [id,sub]of subscribers)if(sub.code===room.code){
      const p=room.players.find(x=>x.id===sub.playerId),e=s.entries.get(sub.playerId),socket=io.sockets.sockets.get(id);
      if(!p||!e?.streaming||!socket||!matches(sub.token,e.token))continue;
      if(!e.settings.showCameras)onViewerRevoked(socket);
      if(state){projected??=projectState(state);socket.emit('state',projected);}
      const value=snapshot(s,p,e),signature=JSON.stringify({...value,revision:0,updatedAt:0});
      if(sub.signature!==signature){sub.signature=signature;socket.emit('playerObsSnapshot',value);}
    }
  }
  function close(room) {
    const s=sessions.get(room.code);if(!s)return;
    for(const id of s.entries.keys())revoke(s,id,'Кімнату завершено');sessions.delete(room.code);
  }
  function joinScreen(socket,p,cb) {
    if(!enabled)return cb({ok:false,error:'Персональний OBS вимкнено.'});
    const room=typeof p.code==='string'?getRoom(p.code):null,s=room&&sessions.get(room.code);
    if(!s||socket.data.playerId||socket.data.hostToken||socket.data.audienceId||socket.data.cameraPublisher)return cb({ok:false,error:'Немає доступу до персонального OBS.'});
    const item=[...s.entries].find(([,e])=>e.streaming&&matches(p.token,e.token));
    if(!item||!room.players.some(x=>x.id===item[0]))return cb({ok:false,error:'Недійсне OBS-посилання.'});
    const previous=subscribers.get(socket.id);if(previous){onViewerRevoked(socket);socket.leave(previous.code);}
    socket.data.playerObsReadOnly=true;socket.data.roomCode=room.code;
    socket.join(room.code);socket.join(VIEWERS);
    subscribers.set(socket.id,{code:room.code,playerId:item[0],token:item[1].token});
    cb({ok:true,code:room.code,playerId:item[0]});
    socket.emit('state',projectState(publicState(room)));changed(room);
  }
  function register(socket) {
    const on=(event,handler)=>socket.on(event,(payload,callback)=>handler(payload&&typeof payload==='object'&&!Array.isArray(payload)?payload:{},typeof callback==='function'?callback:()=>{}));
    // An authenticated OBS token never upgrades into a PLAYER/HOST/camera role.
    socket.use(([event,...args],next)=>{
      if(!socket.data.playerObsReadOnly||['joinScreen','playerObsUnsubscribe','cameraCapabilities','cameraSubscribe','cameraReceiverStatus','cameraUnsubscribe'].includes(event))return next();
      const cb=args.at(-1);if(typeof cb==='function')cb({ok:false,error:'OBS доступний лише для перегляду.'});
    });
    let commands=0,windowAt=Date.now();
    function own(p,cb) {
      const room=typeof p?.code==='string'?getRoom(p.code):null,player=playerFor(socket,room);
      if(!enabled||!room||room.gameType==='classic'||!player){cb({ok:false,error:'Немає доступу.'});return null;}
      if(Date.now()-windowAt>10000){windowAt=Date.now();commands=0;}
      if(++commands>100){cb({ok:false,error:'Забагато запитів.'});return null;}
      const s=session(room);return {room,player,s,e:entry(s,player)};
    }
    on('playerObsConfigure',(p,cb)=>{const m=own(p,cb);if(m)cb(config(m.s,m.player,m.e));});
    on('playerObsStreaming',(p,cb)=>{
      const m=own(p,cb);if(!m)return;
      if(typeof p.streaming!=='boolean')return cb({ok:false,error:'Оберіть Так або Ні.'});
      if(m.e.streaming!==p.streaming){
        revoke(m.s,m.player.id);m.e.streaming=p.streaming;m.e.token=p.streaming?random():null;
        m.e.draft=null;m.e.clientRevision=-1;m.e.lastDraftAt=0;
      }
      cb(config(m.s,m.player,m.e));changed(m.room);
    });
    on('playerObsSettings',(p,cb)=>{
      const m=own(p,cb);if(!m)return;
      if(!m.e.streaming)return cb({ok:false,error:'Спочатку увімкніть стрім.'});
      for(const key of Object.keys(defaults()))if(typeof p.settings?.[key]==='boolean')m.e.settings[key]=p.settings[key];
      for(const key of Object.keys(soundDefaults()))if(key==='muted'?typeof p.sound?.[key]==='boolean':Number.isFinite(p.sound?.[key])&&p.sound[key]>=0&&p.sound[key]<=1)m.e.sound[key]=p.sound[key];
      const share=m.s.type?.endsWith('Bet')?m.e.settings.shareBets:m.e.settings.shareDraft;
      if(m.e.draft&&!share)m.e.draft.value=null;
      cb(config(m.s,m.player,m.e));changed(m.room);
    });
    on('playerObsRotate',(p,cb)=>{
      const m=own(p,cb);if(!m)return;if(!m.e.streaming)return cb({ok:false,error:'Спочатку увімкніть стрім.'});revoke(m.s,m.player.id);m.e.token=random();m.e.draft=null;
      cb(config(m.s,m.player,m.e));emitConfig(m.s,m.player,m.e,true);
    });
    on('playerObsDraft',(p,cb)=>{
      const m=own(p,cb);if(!m)return;const {s,e,room,player}=m;
      if(!e.streaming)return cb({ok:false,error:'Стрім вимкнено.'});
      if(!s.type||p.questionInstanceId!==s.questionInstanceId||p.draftType!==s.type||!Number.isSafeInteger(p.revision)||p.revision<=e.clientRevision||accepted(room,player).submitted)return cb({ok:false,error:'Застаріла чернетка.'});
      if(s.type==='vaBankBet'&&room.vaBankPlayer!==player.id)return cb({ok:false,error:'Не твоя ставка.'});
      if(Date.now()-e.lastDraftAt<240)return cb({ok:false,error:'rate-limited'});
      const allowed=s.type.endsWith('Bet')?e.settings.shareBets:e.settings.shareDraft;
      if(allowed&&typeof p.draftValue!=='string')return cb({ok:false,error:'Некоректна чернетка.'});
      e.lastDraftAt=Date.now();e.clientRevision=p.revision;
      e.draft={value:allowed?p.draftValue.slice(0,s.type==='finalAnswer'?240:32):null,typing:!!p.typing};
      cb({ok:true});changed(room);
    });
    on('playerObsUnsubscribe',(_,cb)=>{const sub=subscribers.get(socket.id);subscribers.delete(socket.id);onViewerRevoked(socket);if(sub)socket.leave(sub.code);socket.leave(VIEWERS);cb({ok:true});});
    socket.on('disconnect',()=>subscribers.delete(socket.id));
  }
  function cameraAccess(socket,room,token){const sub=subscribers.get(socket.id),e=sessions.get(room?.code)?.entries.get(sub?.playerId);return !!(enabled&&socket.data.playerObsReadOnly&&sub?.code===room?.code&&e?.streaming&&e.settings.showCameras&&matches(token,e.token)&&matches(sub.token,e.token));}
  return {register,joinScreen,changed,close,cameraAccess,presence(room,p){for(const [id,sub]of subscribers)if(sub.code===room.code)io.to(id).emit('playerPresence',{code:room.code,playerId:p.id,connected:!!p.connected});changed(room);}};
}
module.exports={createPlayerObsService,projectState,VIEWERS};
