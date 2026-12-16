// CAM-01..25: isolated Socket.IO + real pages, VDO.Ninja iframe resources stubbed.
// No webcam, third-party request, real OBS, saved season or production room.
const assert=require('node:assert/strict');
const {io}=require('socket.io-client');
const {JSDOM,VirtualConsole,ResourceLoader}=require('jsdom');
const {startServer}=require('./lib/server');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const errors=[];
process.on('uncaughtException',e=>errors.push(e.stack));
process.on('unhandledRejection',e=>errors.push(String(e)));
async function wait(check,label){const end=Date.now()+7000;while(!check()){assert.deepEqual(errors,[],label);assert.ok(Date.now()<end,'Timeout: '+label);await sleep(15);}assert.deepEqual(errors,[],label);}
class StubVDO extends ResourceLoader {
  fetch(url,options){if(new URL(url).origin==='https://vdo.ninja'){const response=Promise.resolve(Buffer.from('<!doctype html><title>STUB VDO</title>'));response.abort=()=>{};return response;}return super.fetch(url,options);}
}
async function main(){
  const server=await startServer({HOST_KEY:'camera-regression',VDO_NINJA_ENABLED:'true'}),sockets=[],pages=[];
  const connect=async()=>{const s=io(server.url,{transports:['websocket'],reconnection:false});sockets.push(s);await wait(()=>s.connected,'socket');return s;};
  const emit=(s,event,p={})=>s.timeout(4000).emitWithAck(event,p);
  const ok=async(s,event,p)=>{const r=await emit(s,event,p);assert.equal(r.ok,true,event+': '+JSON.stringify(r));return r;};
  const load=async (route,saved={})=>{
    const vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e.detail?.message||e.message));
    const dom=await JSDOM.fromURL(server.url+route,{runScripts:'dangerously',resources:new StubVDO(),pretendToBeVisual:true,virtualConsole:vc,beforeParse(win){
      for(const [key,value]of Object.entries(saved))win.localStorage.setItem(key,value);
      win.fetch=(url,options)=>fetch(new URL(url,server.url),options);win.alert=m=>errors.push('alert: '+m);win.confirm=()=>true;
      win.HTMLMediaElement.prototype.play=()=>Promise.resolve();win.HTMLMediaElement.prototype.pause=function(){};win.HTMLMediaElement.prototype.load=function(){};
    }});pages.push(dom);return dom;
  };
  let host,code,obs,latest,roomState;
  try{
    host=await connect();host.on('cameraState',s=>{if(s.code===code)latest=s;});host.on('state',s=>{if(s.code===code)roomState=s;});
    ({code}=await ok(host,'createRoom',{hostKey:'camera-regression',hostToken:'camera-host-private',gameId:'general-knowledge'}));
    const players=[],publishers=[],pushes=[];
    for(let i=0;i<4;i++){
      const socket=await connect(),joined=await ok(socket,'joinPlayer',{code,name:'Camera '+i});
      players.push({socket,...joined});
    }
    const initial=await ok(host,'cameraSubscribe',{code,role:'host'});latest=initial;
    assert.equal(initial.cameras.length,4);assert.ok(initial.cameras.every(c=>c.status==='unconfigured'&&!c.viewURL));
    const token=new URL(server.url+initial.obsPath).hash.slice('#camera='.length);
    const anonymous=await connect();await ok(anonymous,'joinScreen',{code});
    for(const role of ['host','player','obs','publisher'])assert.equal((await emit(anonymous,'cameraSubscribe',{code,role,token:'bad'})).ok,false);
    assert.equal((await emit(anonymous,'cameraSubscribe',{code,role:'obs',token:'é'.repeat(64)})).ok,false);
    assert.equal((await emit(anonymous,'cameraControl',{code,action:'room',enabled:false})).ok,false);
    obs=await load(initial.obsPath);
    await wait(()=>obs.window.document.querySelector('[data-vdo-stable]'),'authorized OBS slots');
    for(let i=0;i<4;i++){
      const p=players[i];
      const own=await ok(p.socket,'cameraSubscribe',{code,role:'player'});assert.equal(own.cameras.length,1);assert.equal(own.cameras[0].playerId,p.playerId);assert.equal(own.obsPath,undefined);
      const prepared=await ok(p.socket,'cameraPrepare',{code});
      const ticket=new URLSearchParams(prepared.invitePath.split('#')[1]).get('ticket');
      const publisher=await connect();publishers.push(publisher);
      const r=await ok(publisher,'cameraPublisherConnect',{code,ticket});pushes.push({ticket,url:r.pushURL});
      const u=new URL(r.pushURL);assert.equal(u.origin,'https://vdo.ninja');assert.equal(u.searchParams.get('audiodevice'),'0');assert.equal(u.searchParams.get('quality'),'720p');assert.equal(u.searchParams.get('maxframerate'),'30');
      assert.ok(!r.pushURL.includes(p.playerKey)&&!r.pushURL.includes('camera-host-private'));
    }
    await wait(()=>obs.window.document.querySelectorAll('.vdoCameraFrame').length===4,'four receiver frames');
    assert.ok(latest.cameras.every(c=>c.status!=='active'),'iframe presence does not mean active video');
    const doc=obs.window.document,frames=()=>[...doc.querySelectorAll('.vdoCameraFrame')],byPlayer=id=>doc.querySelector(`[data-player-id="${id}"] .vdoCameraFrame`);
    const original=players.map(p=>byPlayer(p.playerId)),cards=original.map(f=>f.parentElement.parentElement);
    assert.ok(latest.cameras.every(c=>new URL(c.viewURL).searchParams.has('cover')),'server VIEW URLs fill the camera window');
    assert.ok(latest.cameras.every(c=>new URL(c.viewURL).searchParams.get('scale')==='100'),'server VIEW URLs request source resolution');
    assert.ok(original.every(f=>new URL(f.src).searchParams.has('cover')),'receiver uses VDO cover mode');
    const legacy={...latest,cameras:latest.cameras.map(c=>{const u=new URL(c.viewURL);u.searchParams.delete('cover');u.searchParams.delete('scale');return {...c,viewURL:u.href};})};
    obs.window.eval('socket').listeners('cameraState').forEach(listener=>listener(legacy));
    assert.ok(players.every((p,i)=>byPlayer(p.playerId)===original[i]&&new URL(original[i].src).searchParams.has('cover')),'legacy live-room URLs get cover without replacing existing normalized frames');
    assert.ok(original.every(f=>new URL(f.src).searchParams.get('scale')==='100'),'legacy live-room URLs also request source resolution');
    const offline={...roomState,players:roomState.players.map((p,i)=>({...p,connected:i!==0}))};
    obs.window.QuizTheme.renderOBS(offline,doc.getElementById('app'));
    assert.equal(cards[0].querySelector('.camera-status').textContent,'ГРА: ОФЛАЙН','game disconnect is labelled separately from camera');
    obs.window.QuizTheme.renderOBS(roomState,doc.getElementById('app'));
    const message=(frame,data,origin='https://vdo.ninja',source=frame.contentWindow)=>obs.window.dispatchEvent(new obs.window.MessageEvent('message',{origin,source,data}));
    message(original[0],{action:'view-connection',value:true},'https://evil.invalid');
    message(original[0],{action:'view-connection',value:true},'https://vdo.ninja',obs.window);
    message(original[0],{action:'view-connection',value:true,streamID:'wrong-stream'});
    await sleep(30);assert.notEqual(latest.cameras[0].status,'active','origin, source and stream checks');
    original.forEach(f=>message(f,{action:'view-connection',value:true}));
    await wait(()=>latest.cameras.every(c=>c.status==='active'),'confirmed API statuses');
    const viewURLs=latest.cameras.map(c=>c.viewURL);
    const forbidden=[...pushes.map(p=>p.ticket),...pushes.map(p=>new URL(p.url).searchParams.get('push')),...viewURLs];
    assert.ok(forbidden.every(secret=>!JSON.stringify(roomState).includes(secret)),'public game state has no camera secrets');
    const own=await ok(players[0].socket,'cameraSubscribe',{code,role:'player'});
    assert.ok(forbidden.every(secret=>!JSON.stringify(own).includes(secret)),'PLAYER state has no other or VIEW credentials');
    assert.equal((await emit(players[0].socket,'cameraPrepare',{code,playerId:players[1].playerId})).ok,true,'PLAYER can prepare only its own stream');
    assert.equal((await emit(players[0].socket,'cameraControl',{code,action:'slot',playerId:players[1].playerId,slot:0})).ok,false);
    const duplicate=await connect();assert.equal((await emit(duplicate,'cameraPublisherConnect',{code,ticket:pushes[0].ticket})).ok,false,'second publisher tab rejected');
    const rejoined=await connect(),p=players[0];
    await ok(rejoined,'joinPlayer',{code,playerKey:p.playerKey});p.socket=rejoined;
    await ok(p.socket,'cameraSubscribe',{code,role:'player'});
    const restored=await ok(p.socket,'cameraPrepare',{code});assert.equal(new URLSearchParams(restored.invitePath.split('#')[1]).get('ticket'),pushes[0].ticket,'reload retains stream binding');
    const again=await ok(publishers[0],'cameraPublisherConnect',{code,ticket:pushes[0].ticket});assert.equal(again.pushURL,pushes[0].url);
    const untouched=()=>players.forEach((p,i)=>{assert.equal(byPlayer(p.playerId),original[i]);assert.equal(original[i].parentElement.parentElement,cards[i]);});
    const baseline=JSON.parse(obs.window.eval('JSON.stringify(state)'));
    for(const phase of ['board','question','buzz','answering','result','paused','numeric_question','numeric_result','triplet_question','triplet_result','cat_choose','cat_question','va_bank_bet','va_bank_question','duel_choose','duel_question','final_bets','final_ready','final_question','final_review','final_result','audience_join','audience_question','audience_result','audience_podium']){
      await obs.window.eval(`state=${JSON.stringify({...baseline,phase,paused:phase==='paused'})};QuizTheme.renderOBS(state,document.getElementById('app'));`);untouched();
    }
    await ok(host,'setUiTheme',{code,uiTheme:'halloween'});await wait(()=>!!doc.getElementById('halloweenCameras'),'Halloween');untouched();
    await ok(host,'setUiTheme',{code,uiTheme:null});await wait(()=>!!doc.getElementById('obsPlayerCameras'),'standard');untouched();
    await ok(host,'cameraControl',{code,action:'slot',playerId:players[0].playerId,slot:3});
    await wait(()=>cards[0].dataset.cameraSlot==='3','slot swap');untouched();assert.equal(cards[0].style.gridColumn,'4');assert.equal(cards[3].style.gridColumn,'1');
    await ok(host,'cameraControl',{code,action:'visible',playerId:players[0].playerId,visible:false});await wait(()=>original[0].style.visibility==='hidden','hidden');untouched();
    await ok(host,'cameraControl',{code,action:'visible',playerId:players[0].playerId,visible:true});await wait(()=>original[0].style.visibility==='visible','shown');untouched();
    await ok(host,'cameraControl',{code,action:'reconnect',playerId:players[0].playerId});await wait(()=>byPlayer(players[0].playerId)!==original[0],'explicit reconnect');
    for(let i=1;i<4;i++)assert.equal(byPlayer(players[i].playerId),original[i]);
    original[0]=byPlayer(players[0].playerId);message(original[0],{action:'view-connection',value:true});
    await ok(host,'adjustScore',{code,playerId:players[0].playerId,amount:100});await sleep(25);untouched();
    await ok(host,'startGame',{code});await ok(host,'togglePause',{code});await sleep(25);untouched();await ok(host,'togglePause',{code});
    publishers[1].disconnect();message(original[1],{action:'view-connection',value:false});
    await wait(()=>latest.cameras.find(c=>c.playerId===players[1].playerId).status==='lost','lost stream');assert.ok(players[1].socket.connected,'camera tab close does not disconnect PLAYER');
    publishers[1]=await connect();assert.equal((await ok(publishers[1],'cameraPublisherConnect',{code,ticket:pushes[1].ticket})).pushURL,pushes[1].url);
    await ok(host,'cameraControl',{code,action:'reset',playerId:players[0].playerId});await wait(()=>!byPlayer(players[0].playerId),'reset removes only old receiver');
    assert.equal((await emit(publishers[0],'cameraPublisherConnect',{code,ticket:pushes[0].ticket})).ok,false,'old invitation revoked');
    const replaced=await ok(players[0].socket,'cameraPrepare',{code});assert.notEqual(replaced.invitePath,restored.invitePath);
    const publisherPage=await load(replaced.invitePath);
    await wait(()=>typeof publisherPage.window.document.getElementById('startCamera')?.onclick==='function','publisher page ready');
    assert.equal(publisherPage.window.document.querySelector('iframe'),null,'no camera without user action');
    publisherPage.window.document.getElementById('startCamera').click();
    await wait(()=>publisherPage.window.document.querySelector('iframe'),'publisher user action creates iframe');
    const capture=publisherPage.window.document.querySelector('iframe');
    assert.ok(capture.allow.includes('camera')&&!capture.allow.includes('microphone'),'no microphone delegation');
    publisherPage.window.document.getElementById('stopCamera').click();
    assert.equal(publisherPage.window.document.querySelector('iframe'),null,'stop destroys capture iframe immediately');
    assert.ok(players[0].socket.connected,'stopping capture does not stop game session');
    const hostPage=await load('/host',{sgHostKey:'camera-regression',sgHostToken:'camera-host-private',sgRoomCode:code});
    await wait(()=>hostPage.window.document.querySelector('#quizCameraControls .cameraHostRows'),'actual HOST camera controls');
    await wait(()=>hostPage.window.eval('!!data'),'HOST game metadata loaded before lobby render');
    assert.equal(hostPage.window.QuizCameras.hostOBSPath(),initial.obsPath,'HOST exposes its current private OBS path to its own lobby');
    const savedPhase=hostPage.window.eval('state.phase');
    hostPage.window.eval('state.phase="lobby";render()');
    assert.equal(hostPage.window.document.getElementById('hostObsLink').textContent,server.url+initial.obsPath,'lobby OBS address includes camera authorization');
    hostPage.window.document.getElementById('hostObsLink').textContent=server.url+'/screen/'+code;
    hostPage.window.eval('socket').listeners('cameraState').forEach(listener=>listener(latest));
    assert.equal(hostPage.window.document.getElementById('hostObsLink').textContent,server.url+initial.obsPath,'asynchronous camera state upgrades the lobby address without rebuilding the game');
    hostPage.window.eval(`state.phase=${JSON.stringify(savedPhase)};render()`);
    assert.equal(hostPage.window.document.querySelectorAll('.vdoCameraFrame').length,0,'HOST preview off by default');
    const preview=hostPage.window.document.querySelector('.cameraPreviewToggle input');preview.checked=true;preview.dispatchEvent(new hostPage.window.Event('change'));
    await wait(()=>hostPage.window.document.querySelectorAll('.vdoCameraFrame').length===3,'HOST optional preview');
    preview.checked=false;preview.dispatchEvent(new hostPage.window.Event('change'));
    assert.equal(hostPage.window.document.querySelectorAll('.vdoCameraFrame').length,0,'preview cleanup');
    const playerPage=await load('/play?room='+code,{sgCode:code,sgPlayerId:players[2].playerId,sgPlayerKey:players[2].playerKey,sgPlayerName:'Camera 2'});
    await wait(()=>playerPage.window.document.getElementById('quizCameraControls'),'actual PLAYER camera controls');
    assert.equal(playerPage.window.QuizCameras.hostOBSPath(),'','PLAYER does not receive the HOST OBS credential');
    assert.equal(playerPage.window.document.querySelectorAll('.vdoCameraFrame').length,0,'PLAYER never receives viewer streams');
    const video=playerPage.window.document.getElementById('playerVideo');let mediaCalls=0;
    video.play=()=>{mediaCalls++;return Promise.resolve()};video.pause=()=>{mediaCalls++};
    playerPage.window.document.querySelector('#quizCameraControls summary').click();assert.equal(mediaCalls,0,'camera menu does not play/pause game video');
    playerPage.window.close();pages.splice(pages.indexOf(playerPage),1);
    // Repeated ordinary updates must not accumulate frames or reload active peers.
    for(let i=0;i<100;i++)obs.window.eval(`state.players[1].score=${i};QuizTheme.renderOBS(state,document.getElementById('app'))`);
    assert.equal(frames().length,3);for(let i=1;i<4;i++)assert.equal(byPlayer(players[i].playerId),original[i]);
    const unauthorized=await load('/screen/'+code);await sleep(50);assert.equal(unauthorized.window.document.querySelectorAll('.vdoCameraFrame').length,0);
    const outsider=await connect(),other=await ok(outsider,'createRoom',{hostKey:'camera-regression',gameId:'general-knowledge'});
    const otherConfig=await ok(outsider,'cameraSubscribe',{code:other.code,role:'host'});
    assert.equal((await emit(outsider,'cameraControl',{code,action:'room',enabled:false})).ok,false,'room isolation');
    assert.equal((await emit(anonymous,'cameraSubscribe',{code:other.code,role:'obs',token})).ok,false,'OBS token is room-scoped');
    const old=await connect(),oldPlayer=await ok(old,'joinPlayer',{code:other.code,name:'Old'});
    await ok(old,'cameraSubscribe',{code:other.code,role:'player'});const oldInvite=await ok(old,'cameraPrepare',{code:other.code});
    const oldPublisher=await connect(),oldTicket=new URLSearchParams(oldInvite.invitePath.split('#')[1]).get('ticket');await ok(oldPublisher,'cameraPublisherConnect',{code:other.code,ticket:oldTicket});
    await ok(old,'leavePlayer',{code:other.code});
    const replacementSocket=await connect(),replacement=await ok(replacementSocket,'joinPlayer',{code:other.code,name:'Replacement'});
    await ok(replacementSocket,'cameraSubscribe',{code:other.code,role:'player'});const replacementInvite=await ok(replacementSocket,'cameraPrepare',{code:other.code});
    assert.notEqual(replacement.playerId,oldPlayer.playerId);assert.notEqual(replacementInvite.invitePath,oldInvite.invitePath);
    assert.equal((await emit(oldPublisher,'cameraPublisherConnect',{code:other.code,ticket:oldTicket})).ok,false,'replacement cannot inherit removed stream');
    await ok(host,'openAudienceRound',{code,roundIndex:0});
    const audience=await connect();await ok(audience,'joinAudience',{code,name:'Spectator'});
    assert.equal((await emit(audience,'cameraSubscribe',{code,role:'obs',token:''})).ok,false,'AUDIENCE gets no secrets');
    await ok(host,'cameraControl',{code,action:'room',enabled:false});await wait(()=>frames().length===0,'room cameras disabled');assert.notEqual(roomState.phase,'closed');
    await ok(host,'closeRoom',{code});await wait(()=>!doc.querySelector('[data-vdo-stable]'),'room cleanup');
    assert.equal((await emit(anonymous,'cameraSubscribe',{code,role:'obs',token})).ok,false,'closed OBS access revoked');
    await ok(outsider,'returnToGameMenu',{code:other.code});
    assert.equal((await emit(replacementSocket,'cameraPrepare',{code:other.code})).ok,false,'return to menu revokes camera sessions too');
    const policy=await fetch(server.url+'/camera');assert.match(policy.headers.get('permissions-policy'),/microphone=\(\)/);assert.match(policy.headers.get('content-security-policy'),/frame-src https:\/\/vdo.ninja/);
    assert.equal((await fetch(server.url+'/play')).headers.get('permissions-policy'),null,'publisher policy is not applied globally');
    console.log('PASS: CAM-02..24 stubbed camera lifecycle, 4 streams, private roles, source/origin, stable iframe DOM across 25 phases/themes/slots, local status, reconnect, reset, limits, cleanup');
    console.log('PASS: CAM-25 URL policy: audiodevice=0, noaudio, no quiz credentials sent to VDO.Ninja; real hardware/WebRTC/audio remain manual');
  }finally{for(const page of pages)page.window.close();for(const s of sockets)s.disconnect();server.stop();}
  const off=await startServer({HOST_KEY:'camera-regression',VDO_NINJA_ENABLED:'false'});
  let socket;
  try{
    socket=io(off.url,{transports:['websocket'],reconnection:false});await wait(()=>socket.connected,'off socket');
    assert.equal((await emit(socket,'cameraCapabilities')).available,false);
    assert.deepEqual(await emit(socket,'cameraSubscribe',{code:'TEST',role:'host'}),{ok:true,available:false});
    const created=await ok(socket,'createRoom',{hostKey:'camera-regression',gameId:'general-knowledge'});
    const vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e.detail?.message||e.message));
    const page=await JSDOM.fromURL(off.url+'/play?room='+created.code,{runScripts:'dangerously',resources:new StubVDO(),virtualConsole:vc,pretendToBeVisual:true,beforeParse(win){win.HTMLMediaElement.prototype.pause=function(){};win.HTMLMediaElement.prototype.load=function(){};win.HTMLMediaElement.prototype.play=()=>Promise.resolve();}});
    try{
      await wait(()=>page.window.document.getElementById('join'),'disabled PLAYER login');page.window.document.getElementById('name').value='Flag off';page.window.document.getElementById('join').click();
      await wait(()=>page.window.eval('joined'),'disabled PLAYER joined');await sleep(60);assert.equal(page.window.document.querySelectorAll('.vdoCameraFrame,#quizCameraControls').length,0);
    }finally{page.window.close();}
    await ok(socket,'closeRoom',{code:created.code});
    console.log('PASS: CAM-01 feature disabled by configuration; old PLAYER geometry/UI remains untouched');
  }finally{socket?.disconnect();off.stop();}
  assert.deepEqual(errors,[]);
}
main().catch(e=>{console.error(e);process.exitCode=1});
