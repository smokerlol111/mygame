const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {io}=require('socket.io-client');
const {startFixture}=require('./lib/player-obs-fixture');
const {startEdge}=require('./lib/edge');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function main(){
  const server=await startFixture(),sockets=[],pages=[];let browser;
  const connect=async()=>{const s=io(server.url,{transports:['websocket'],reconnection:false});sockets.push(s);await new Promise((r,j)=>{s.once('connect',r);s.once('connect_error',j);});return s;};
  const ok=async(s,event,p)=>{const v=await s.timeout(5000).emitWithAck(event,p);assert.equal(v.ok,true,event);return v;};
  const wait=async(page,expr)=>{const end=Date.now()+9000;while(!await page.evaluate(expr)){assert.ok(Date.now()<end,expr);await sleep(25);}};
  try{
    const host=await connect(),{code}=await ok(host,'createRoom',{hostKey:'player-obs-test-host',hostToken:'personal-browser-host',gameId:'general-knowledge'}),people=[];
    for(let i=0;i<4;i++){const socket=await connect(),p=await ok(socket,'joinPlayer',{code,name:'Personal '+i});people.push({...p,socket,config:await ok(socket,i?'playerObsStreaming':'playerObsConfigure',{code,streaming:true})});}
    browser=await startEdge({muteAudio:true,hostResolverRules:'MAP vdo.ninja ~NOTFOUND'});
    const player=await browser.page(server.url+'/play?room='+code,390,844,{session:{sgCode:code,sgPlayerId:people[0].playerId,sgPlayerKey:people[0].playerKey,sgPlayerName:'Personal 0'},ready:'!!document.getElementById("playerObsControls")'});pages.push(player);
    assert.equal(await player.evaluate('document.getElementById("playerObsControls").open && document.querySelector(".playerObsSettings").hidden && !document.querySelector(".playerObsLink").value'),true,'initial question offers a choice without creating an OBS URL');
    await player.evaluate('document.querySelector("[data-streaming=false]").click();true',{userGesture:true});
    await wait(player,'!document.getElementById("playerObsControls").open');
    await player.evaluate('document.getElementById("playerObsControls").open=true;document.querySelector("[data-streaming=true]").click();true',{userGesture:true});
    await wait(player,'!!document.querySelector(".playerObsLink").value');
    people[0].config=await player.evaluate('new Promise(resolve=>socket.emit("playerObsConfigure",{code},resolve))');
    await player.evaluate('document.getElementById("playerObsControls").open=false;true');
    assert.equal(await player.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),true,'collapsed PLAYER controls fit the phone');
    const record=await server.ask({action:'records',code});
    const hostCamera=await ok(host,'cameraSubscribe',{code,role:'host'});
    const hostOBS=await browser.page(server.url+hostCamera.obsPath,1920,1080,{ready:'!!document.getElementById("obsPlayerCameras")'});pages.push(hostOBS);
    const observers=[];
    for(const p of people){const page=await browser.page(server.url+p.config.path,1920,1080,{ready:'!!document.getElementById("playerObsStatus") && !!document.querySelector(".playerObsSelf")'});observers.push(page);pages.push(page);assert.equal(await page.evaluate('document.querySelectorAll("iframe").length'),0,'no receivers before any player publishes a camera');assert.equal(await page.evaluate('document.querySelectorAll(".playerObsYou").length'),1);}
    assert.equal(await observers[0].evaluate(`(()=>{const card=document.querySelector('.obs-player-camera.playerObsSelf');return getComputedStyle(card).position==='relative';})()`),true,'own outline is anchored to one card, not the entire row');
    const identityOnly=value=>({audience:value.audience,players:value.players.map(({rtt,jitter,samples,...p})=>p)});
    assert.deepEqual(identityOnly(await server.ask({action:'records',code})),identityOnly(record),'five OBS preserve real PLAYER connection; clock samples may naturally progress');
    await ok(host,'openAudienceRound',{code,roundIndex:0});
    await wait(player,'!!document.getElementById("copyAudienceInvite")');
    const invitation=await player.evaluate('document.getElementById("audienceInviteLink").value');
    assert.equal(invitation,server.url+'/audience/'+code);
    assert.equal(await player.evaluate('!!document.querySelector("img.audQr,img[src*=audience-qr]")'),false,'PLAYER has only a copyable link');
    for(const page of [hostOBS,...observers]){
      await wait(page,'document.querySelector(".audQr")?.complete && document.querySelector(".audQr")?.naturalWidth>0 && !!document.querySelector(".audJoinLink")');
      assert.equal(await page.evaluate('document.querySelector(".audJoinLink").href'),invitation,'all OBS share the public audience URL');
      assert.equal(await page.evaluate('document.querySelector(".audQr").complete && document.querySelector(".audQr").naturalWidth>0'),true,'local QR renders');
      assert.equal(await page.evaluate('document.querySelector(".audJoinLink").href.includes("playerObs=")'),false,'invitation never contains personal OBS credentials');
    }
    await player.evaluate(`window.copiedInvite='';Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{copiedInvite=value;}}});window.inviteMediaCalls=0;window.invitePlay=playerVideo.play;window.invitePause=playerVideo.pause;playerVideo.play=()=>{inviteMediaCalls++;return Promise.resolve();};playerVideo.pause=()=>{inviteMediaCalls++;};document.getElementById('copyAudienceInvite').click();true`,{userGesture:true});
    await wait(player,'document.getElementById("audienceCopyStatus").textContent.includes("Скопійовано")');
    assert.equal(await player.evaluate('copiedInvite'),invitation);assert.equal(await player.evaluate('inviteMediaCalls'),0,'copying never plays or pauses quiz media');
    await player.evaluate(`navigator.clipboard.writeText=async()=>{throw Error('denied');};window.inviteExec=document.execCommand;document.execCommand=()=>false;document.getElementById('copyAudienceInvite').click();true`,{userGesture:true});
    await wait(player,'document.getElementById("audienceCopyStatus").textContent.includes("вручну")');
    assert.equal(await player.evaluate('document.getElementById("audienceInviteLink").selectionEnd-document.getElementById("audienceInviteLink").selectionStart'),invitation.length,'clipboard denial leaves the entire public link selected');
    await player.evaluate('document.execCommand=inviteExec;playerVideo.play=invitePlay;playerVideo.pause=invitePause;true');
    for(const theme of ['halloween',null]){
      await ok(host,'setUiTheme',{code,uiTheme:theme});
      for(const page of [player,hostOBS,...observers])await wait(page,`(state.uiTheme||null)===${JSON.stringify(theme)}`);
      assert.equal(await player.evaluate('!!document.getElementById("copyAudienceInvite") && !document.querySelector(".audQr")'),true);
      assert.equal(await player.evaluate(`(()=>{const b=document.getElementById('copyAudienceInvite').getBoundingClientRect(),a=document.getElementById('app').getBoundingClientRect();return b.width>0&&b.height>=20&&b.top>=a.top&&b.bottom<=a.bottom+1&&document.documentElement.scrollWidth<=innerWidth+1;})()`),true,'copy button fits the phone in both themes');
      for(const page of [hostOBS,...observers])assert.equal(await page.evaluate('!!document.querySelector(".audQr") && document.querySelector(".audJoinLink").href'),invitation,'both themes show the same invitation');
    }
    const viewer=await connect();await ok(viewer,'joinAudience',{code,name:'Invite viewer'});
    await ok(host,'startAudienceQuestion',{code});
    for(const page of [hostOBS,...observers])await wait(page,'state.phase==="audience_question" && !document.querySelector(".audJoinLink,.audQr")');
    await wait(player,'state.phase==="audience_question" && !document.getElementById("copyAudienceInvite")');
    const fixture=fields=>server.ask({action:'fixture',code,fields});
    await fixture({phase:'first_turn_quiz',firstTurnQuiz:{question:'Initial number?',answer:77},firstTurnAnswers:{},firstTurnTimerStatus:'running',firstTurnEndsAt:Date.now()+30000});await wait(player,'!!document.getElementById("firstTurnAnswer")');
    await player.evaluate(`document.getElementById('playerObsControls').open=true;for(const key of ['shareDraft','shareSubmitted','shareBets']){const el=document.querySelector('[data-privacy="'+key+'"]');if(!el.checked)el.click();}true`,{userGesture:true});
    await sleep(400);
    await player.evaluate(`const field=document.getElementById('firstTurnAnswer');field.value='1450';field.dispatchEvent(new Event('input',{bubbles:true}));true`);
    await wait(observers[0],'document.querySelector(".playerObsDraftValue").textContent.includes("1450")');
    for(const page of [hostOBS,...observers.slice(1)])assert.equal(await page.evaluate('document.body.textContent.includes("1450")'),false);
    await player.evaluate('document.getElementById("sendFirstTurn").click();true',{userGesture:true});await wait(observers[0],'document.querySelector(".playerObsAccepted").textContent.includes("1450")');
    await fixture({phase:'numeric_question',current:{type:'normal',questionType:'numericClosest',ci:0,qi:0,q:'Numeric fixture',a:'77'},numericChallenge:{question:'Numeric fixture',answer:77,value:1000},numericAnswers:{},numericEndsAt:Date.now()+1000});await wait(player,'!!document.getElementById("numericAnswer")');
    await player.evaluate(`const numeric=document.getElementById('numericAnswer');numeric.value='-12.5';numeric.dispatchEvent(new Event('input',{bubbles:true}));true`);
    await wait(observers[0],'document.querySelector(".playerObsAccepted").textContent.includes("-12.5")');
    // A real media node must survive score, sound and private snapshot updates.
    const current={type:'normal',questionType:'video',ci:0,qi:0,value:800,q:'Video fixture',a:'unrevealed',media:'/media/lol_r2_c3_800_kt_ig_base_race.mp4',pauseAt:11,videoTime:4,videoPlaying:false,videoUpdatedAt:Date.now()};
    await fixture({phase:'question',current,numericChallenge:null});
    for(const page of [hostOBS,...observers]){await wait(page,'!!document.querySelector("video.quizVideo")');await page.evaluate('window.savedMedia=document.querySelector("video.quizVideo");window.renderCount=0;window.originalRender=render;render=function(){renderCount++;return originalRender();};true');}
    await player.evaluate(`const slider=document.querySelector('[data-sound="media"]');slider.value='35';slider.dispatchEvent(new Event('input',{bubbles:true}));true`);await wait(observers[0],'document.querySelector("video.quizVideo").volume===0.35');
    for(let i=0;i<4;i++)await ok(host,'adjustScore',{code,playerId:people[0].playerId,amount:1});await sleep(150);
    for(const page of [hostOBS,...observers])assert.equal(await page.evaluate('document.querySelector("video.quizVideo")===savedMedia'),true,'score update retains active media element');
    assert.equal(await hostOBS.evaluate('savedMedia.volume'),1);for(const page of observers.slice(1))assert.equal(await page.evaluate('savedMedia.volume'),1);
    await player.evaluate('document.querySelector("[data-sound=muted]").click();true',{userGesture:true});await wait(observers[0],'savedMedia.volume===0');
    assert.equal(await player.evaluate('document.getElementById("playerVideo").volume'),1,'personal OBS sound never changes PLAYER gain');
    const before=await Promise.all([hostOBS,...observers].map(p=>p.evaluate('renderCount')));
    await player.evaluate('document.querySelector("[data-privacy=highlightSelf]").click();true',{userGesture:true});await wait(observers[0],'!document.querySelector(".playerObsSelf")');
    assert.deepEqual(await Promise.all([hostOBS,...observers].map(p=>p.evaluate('renderCount'))),before,'private settings never invoke full OBS rendering');
    const count=await observers[0].evaluate(`(()=>{window.latestPrivate=null;socket.on('playerObsSnapshot',s=>latestPrivate=s);return {nodes:document.querySelectorAll('*').length,listeners:socket.listeners('playerObsSnapshot').length};})()`);
    await player.evaluate('document.querySelector("[data-privacy=highlightSelf]").click();true',{userGesture:true});await wait(observers[0],'!!latestPrivate');
    const stable=await observers[0].evaluate(`(()=>{const base=latestPrivate;for(let i=1;i<=1000;i++)for(const listener of socket.listeners('playerObsSnapshot'))listener({...base,revision:base.revision+i,typing:!!(i%2)});return {nodes:document.querySelectorAll('*').length,listeners:socket.listeners('playerObsSnapshot').length,sameMedia:savedMedia===document.querySelector('video.quizVideo')};})()`);
    assert.equal(stable.nodes,count.nodes);assert.equal(stable.listeners,count.listeners);assert.equal(stable.sameMedia,true,'1000 synthetic private updates keep DOM/listeners/media stable (not a timed soak)');
    const dir=path.resolve('output/player-obs');fs.mkdirSync(dir,{recursive:true});await observers[0].screenshot(path.join(dir,'personal-standard-1920.png'));
    await ok(host,'setUiTheme',{code,uiTheme:'halloween'});await wait(observers[0],'document.body.dataset.uiTheme==="halloween"');assert.equal(await observers[0].evaluate('savedMedia===document.querySelector("video.quizVideo")'),true);
    assert.equal(await observers[0].evaluate('!!document.querySelector("#halloweenBroadcast [data-obs-slot=chat] #playerObsStatus")'),true,'personal context stays in the sidebar, away from the question');
    await observers[0].screenshot(path.join(dir,'personal-halloween-1920.png'));
    for(const page of observers)assert.equal(page.requests.filter(r=>new URL(r.url).pathname.startsWith('/games/')).length,1,'one metadata load per OBS');
    await fixture({phase:'final_question',current:{type:'final',q:'Final fixture',a:'secret final'},finalSeconds:30});await wait(player,'!!document.getElementById("finalAnswer")');
    await player.evaluate(`const final=document.getElementById('finalAnswer');final.value='own private final';final.dispatchEvent(new Event('input',{bubbles:true}));true`);await wait(observers[0],'document.querySelector(".playerObsDraftValue").textContent.includes("own private final")');
    await player.evaluate('document.querySelector("[data-privacy=shareDraft]").click();true',{userGesture:true});await wait(observers[0],'!document.querySelector(".playerObsDraftValue").textContent.includes("own private final")');
    await fixture({finalSeconds:0});await wait(observers[0],'document.querySelector(".playerObsAccepted").textContent.includes("own private final")');
    assert.equal(await observers[1].evaluate('document.body.textContent.includes("own private final")'),false);
    // Stub only the publisher handshake; real VDO network is blocked by the browser fixture.
    const publishers=[];
    for(const p of people){const invite=await ok(host,'cameraPrepare',{code,playerId:p.playerId});const ticket=new URLSearchParams(invite.invitePath.split('#')[1]).get('ticket');const pub=await connect();publishers.push(pub);await ok(pub,'cameraPublisherConnect',{code,ticket});}
    for(const page of [hostOBS,...observers]){await wait(page,'document.querySelectorAll("iframe.vdoCameraFrame").length===4');await page.evaluate('window.savedFrames=[...document.querySelectorAll("iframe.vdoCameraFrame")];true');}
    await observers[3].evaluate('socket.disconnect();socket.connect();true');
    await wait(observers[3],'PlayerOBS.authorized && document.querySelectorAll("iframe.vdoCameraFrame").length===4');
    await observers[3].evaluate('window.savedFrames=[...document.querySelectorAll("iframe.vdoCameraFrame")];true');
    await ok(host,'setUiTheme',{code,uiTheme:null});
    await fixture({phase:'board',current:null});
    await ok(host,'cameraControl',{code,action:'slot',playerId:people[0].playerId,slot:3});
    for(const page of [hostOBS,...observers])assert.equal(await page.evaluate('savedFrames.every(f=>f.isConnected && [...document.querySelectorAll("iframe.vdoCameraFrame")].includes(f))'),true,'same camera nodes survive phase/theme/slot changes');
    await player.evaluate('document.querySelector("[data-privacy=showCameras]").click();true',{userGesture:true});await wait(observers[0],'document.querySelectorAll("iframe.vdoCameraFrame").length===0');
    for(const page of [hostOBS,...observers.slice(1)])assert.equal(await page.evaluate('savedFrames.every(f=>f.isConnected)'),true,'camera opt-out affects only own OBS');
    await player.evaluate('document.querySelector("[data-privacy=showCameras]").click();true',{userGesture:true});await wait(observers[0],'document.querySelectorAll("iframe.vdoCameraFrame").length===4');
    const soakMs=Number(process.env.QUIZ_AUDIT_SOAK_MS||0);
    if(soakMs>0){
      await fixture({phase:'numeric_question',current:{type:'normal',questionType:'numericClosest',ci:0,qi:0,q:'Soak numeric',a:'77'},numericChallenge:{question:'Soak numeric',answer:77,value:100},numericAnswers:{},numericEndsAt:Date.now()+soakMs+15000});
      await wait(player,'!!document.getElementById("numericAnswer")');
      const cfgs=await Promise.all(people.slice(1).map(p=>ok(p.socket,'playerObsConfigure',{code})));
      const all=[hostOBS,...observers],samples=[],started=Date.now();
      for(const page of all)await page.evaluate('window.savedFrames=[...document.querySelectorAll("iframe.vdoCameraFrame")];true');
      const inspect=async()=>{const metrics=await Promise.all(all.map(p=>p.metrics()));const live=await Promise.all(all.map(p=>p.evaluate('({nodes:document.querySelectorAll("*").length,frames:document.querySelectorAll("iframe.vdoCameraFrame").length,same:savedFrames.every(f=>f.isConnected),listeners:socket.listeners("playerObsSnapshot").length})')));assert.ok(live.every(v=>v.frames===4&&v.same));samples.push({elapsedMs:Date.now()-started,server:await server.ask({action:'metrics'}),metrics,live});};
      await inspect();
      for(let tick=0;Date.now()-started<soakMs;tick++){
        await player.evaluate(`document.getElementById('numericAnswer').value=${JSON.stringify(String(tick))};document.getElementById('numericAnswer').dispatchEvent(new Event('input',{bubbles:true}));true`);
        await Promise.all(people.slice(1).map((p,i)=>ok(p.socket,'playerObsDraft',{code,questionInstanceId:cfgs[i].questionInstanceId,draftType:'numeric',typing:true,revision:tick+1})));
        if(tick&&tick%40===0)await inspect();await sleep(260);
      }
      await inspect();
      assert.deepEqual(samples.at(-1).live.map(v=>({nodes:v.nodes,listeners:v.listeners})),samples[0].live.map(v=>({nodes:v.nodes,listeners:v.listeners})),'live DOM/listener counts remain stable during the timed soak');
      const auditDir=path.resolve('output/change-audit');fs.mkdirSync(auditDir,{recursive:true});fs.writeFileSync(path.join(auditDir,'browser-soak.json'),JSON.stringify({durationMs:Date.now()-started,scope:'One real PLAYER and five headless OBS pages, four stub camera publishers; VDO DNS blocked, not actual WebRTC or physical OBS Studio',samples},null,2)+'\n');console.log('PASS timed browser soak: '+(Date.now()-started)+'ms, 20 persistent camera frames, stable live DOM/listeners');
    }
    const beforeNo=await server.ask({action:'records',code});
    await player.evaluate('document.querySelector("[data-streaming=false]").click();true',{userGesture:true});await wait(observers[0],'!document.getElementById("playerObsStatus") && !document.querySelector("iframe.vdoCameraFrame")');
    assert.equal(await player.evaluate('document.querySelector(".playerObsSettings").hidden && document.querySelector(".playerObsLink").value===""'),true,'No hides the URL and settings');
    assert.deepEqual(identityOnly(await server.ask({action:'records',code})),identityOnly(beforeNo),'No does not disconnect the PLAYER');
    for(const page of [hostOBS,...observers.slice(1)])assert.equal(await page.evaluate('savedFrames.every(f=>f.isConnected)'),true,'No leaves cameras and other OBS intact');
    const oldToken=new URLSearchParams(people[0].config.path.split('#')[1]).get('playerObs');
    assert.equal((await (await connect()).timeout(5000).emitWithAck('joinScreen',{code,mode:'player',token:oldToken})).ok,false);
    assert.equal(await player.evaluate('new Promise(resolve=>socket.emit("playerObsConfigure",{code},r=>resolve(r.path)))'),null);
    await player.evaluate('document.getElementById("playerObsControls").open=true;document.querySelector("[data-streaming=true]").click();true',{userGesture:true});
    await wait(player,'!!document.querySelector(".playerObsLink").value');
    assert.notEqual(await player.evaluate('new Promise(resolve=>socket.emit("playerObsConfigure",{code},r=>resolve(r.path)))'),people[0].config.path,'Yes after No creates a fresh URL');
    assert.equal(await player.evaluate('joined && socket.connected'),true);
    for(const page of pages)assert.deepEqual(page.errors,[]);
    await ok(host,'closeRoom',{code});for(const page of observers.slice(1))await wait(page,'!document.getElementById("playerObsStatus")');
    console.log('PASS POBS browser: audience lobby QR + public link in HOST/4 personal OBS, link-only PLAYER copy/fallback without media calls, both themes and real audience join/start; PLAYER draft/auto-submit/privacy, 4 stubbed cameras x 5 OBS, stable camera/media nodes, independent mixer/opt-out, revocation, one metadata request, cleanup. Real WebRTC/OBS Studio remain manual.');
  }finally{for(const page of pages)await page.close();browser?.stop();sockets.forEach(s=>s.disconnect());server.stop();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
