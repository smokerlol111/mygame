// Browser/DOM tests with VDO.Ninja DNS blocked and synthetic documented API events.
// Never requests webcam/microphone, never uses live VDO.Ninja/WebRTC or real OBS.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {io}=require('socket.io-client');
const {startServer,REPO_ROOT}=require('./lib/server');
const {startEdge}=require('./lib/edge');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function main(){
  const server=await startServer({HOST_KEY:'camera-browser',VDO_NINJA_ENABLED:'true',PLAYER_OBS_ENABLED:'true'}),sockets=[],pages=[];
  let browser;
  const connect=async()=>{const s=io(server.url,{transports:['websocket'],reconnection:false});sockets.push(s);await new Promise((r,j)=>{s.once('connect',r);s.once('connect_error',j)});return s;};
  const ok=async(s,event,p)=>{const r=await s.timeout(5000).emitWithAck(event,p);assert.equal(r.ok,true,event);return r;};
  const wait=async(page,expr)=>{const end=Date.now()+8000;while(!await page.evaluate(expr)){assert.ok(Date.now()<end,expr);await sleep(25);}};
  const settle='new Promise(r=>setTimeout(()=>r(true),150))';
  try{
    const host=await connect(),{code}=await ok(host,'createRoom',{hostKey:'camera-browser',hostToken:'camera-browser-host',gameId:'general-knowledge'});
    const people=[];
    for(let i=0;i<4;i++){
      const s=await connect(),p=await ok(s,'joinPlayer',{code,name:'Browser '+(i+1)});people.push({...p,socket:s});
      await ok(s,'cameraSubscribe',{code,role:'player'});
      const invite=await ok(s,'cameraPrepare',{code}),ticket=new URLSearchParams(invite.invitePath.split('#')[1]).get('ticket');
      await ok(await connect(),'cameraPublisherConnect',{code,ticket});
    }
    await ok(people[1].socket,'playerObsStreaming',{code,streaming:true});
    const configuration=await ok(host,'cameraSubscribe',{code,role:'host'});
    browser=await startEdge({muteAudio:true,hostResolverRules:'MAP vdo.ninja ~NOTFOUND'});
    const obs=await browser.page(server.url+configuration.obsPath,1920,1080,{ready:'document.readyState==="complete" && document.querySelectorAll(".vdoCameraFrame").length===4'});pages.push(obs);
    await obs.evaluate(`window.savedFrames=[...document.querySelectorAll('.vdoCameraFrame')];window.savedParents=savedFrames.map(f=>f.parentElement);for(const f of savedFrames)dispatchEvent(new MessageEvent('message',{origin:'https://vdo.ninja',source:f.contentWindow,data:{action:'view-connection',value:true}}));true`);
    const identity=()=>obs.evaluate('savedFrames.every((f,i)=>f.isConnected&&f.parentElement===savedParents[i]&&document.querySelectorAll(".vdoCameraFrame").length===4)');
    await obs.evaluate(settle);assert.equal(await identity(),true);
    const before=await obs.evaluate('savedFrames.map(f=>f.getBoundingClientRect().toJSON())');
    for(const phase of ['first_turn_quiz','first_turn_result','board','question','buzz','answering','paused','result','numeric_question','triplet_question','duel_question','cat_question','va_bank_question','audience_lobby','audience_question','audience_podium','final_bets','final_question','final_result']){
      await obs.evaluate(`state.phase=${JSON.stringify(phase)};state.voice={speakingPlayerIds:[state.players[0].id]};QuizTheme.renderOBS(state,document.getElementById('app'));true`);
      assert.equal(await identity(),true,phase+': iframe identity');
    }
    await obs.evaluate(settle);
    assert.deepEqual(await obs.evaluate('savedFrames.map(f=>f.getBoundingClientRect().toJSON())'),before,'fixed coordinates across game states');
    for(const questionType of ['text','emoji','imageReveal','audio','audioReveal','video']){
      const current={type:'normal',questionType,ci:0,qi:0,value:100,q:'Camera/media fixture',a:'Fixture',emoji:'🎬',image:'/media/surprise_tibetan_fox.jpg',media:questionType==='video'?'/media/lol_r2_c3_800_kt_ig_base_race.mp4':'/media/simpsons-doh.mp3',revealValues:[100],revealSeconds:['full'],revealStage:0};
      await obs.evaluate(`state.phase='question';state.current=${JSON.stringify(current)};render();true`);
      assert.equal(await identity(),true,questionType+': actual full OBS render retains camera frames');
    }
    await ok(host,'setUiTheme',{code,uiTheme:'halloween'});await wait(obs,'!!document.getElementById("halloweenCameras")');assert.equal(await identity(),true,'theme identity');
    await ok(host,'setUiTheme',{code,uiTheme:null});await wait(obs,'!!document.getElementById("obsPlayerCameras")');assert.equal(await identity(),true);
    await ok(host,'cameraControl',{code,action:'slot',playerId:people[0].playerId,slot:3});
    await wait(obs,`document.querySelector('[data-player-id="${people[0].playerId}"]').dataset.cameraSlot==='3'`);assert.equal(await identity(),true,'slot identity');
    const after=await obs.evaluate('savedFrames.map(f=>f.getBoundingClientRect().toJSON())');assert.ok(after[0].left>after[3].left,'CSS placement swaps without reparent');
    await ok(host,'setUiTheme',{code,uiTheme:'halloween'});await wait(obs,'!!document.getElementById("halloweenCameras")');
    assert.equal(await identity(),true,'Halloween retains swapped iframe identities');
    assert.equal(await obs.evaluate(`(()=>{const cards=[...document.querySelectorAll('[data-vdo-stable] .halloween-camera[data-camera-slot]')];return cards.length===4&&cards.every(c=>{const s=c.dataset.cameraSlot,p=getComputedStyle(c,'::after'),caption=getComputedStyle(c.querySelector('.camera-caption'));return s==='0'?p.content!=='none'&&p.left==='-34px'&&caption.paddingLeft==='60px':s==='3'?p.content!=='none'&&p.right==='-34px'&&caption.paddingRight==='60px':p.content==='none';});})()`),true,'Halloween decorations follow visual slots after swap');
    await ok(host,'setUiTheme',{code,uiTheme:null});await wait(obs,'!!document.getElementById("obsPlayerCameras")');
    await obs.evaluate('socket.disconnect();true');assert.equal(await identity(),true,'quiz disconnect does not restart camera iframe');
    await obs.evaluate('socket.connect();true');await wait(obs,'socket.connected');await obs.evaluate(settle);assert.equal(await identity(),true,'quiz reconnect retains iframe');
    const dir=path.join(REPO_ROOT,'output/vdo-ninja');fs.mkdirSync(dir,{recursive:true});await obs.screenshot(path.join(dir,'obs-stub-1920.png'));
    for(const [width,height]of[[1920,1080],[945,933],[390,844],[844,390]]){
      const p=people[1],page=await browser.page(server.url+'/play?room='+code,width,height,{session:{sgCode:code,sgPlayerId:p.playerId,sgPlayerKey:p.playerKey,sgPlayerName:p.name},ready:'document.readyState==="complete" && !!document.getElementById("quizCameraControls")'});pages.push(page);
      // Hit-test the same screen point twice: the second click must close the
      // disclosure, never reach Leave (including in the lobby without a prompt).
      await page.evaluate(`window.leaveAttempts=0;window.leavePrompts=0;const emit=socket.emit;socket.emit=function(event,...args){if(event==='leavePlayer'){leaveAttempts++;return this;}return emit.call(this,event,...args);};window.confirm=()=>{leavePrompts++;return false;};true`);
      for(const theme of [null,'halloween']){
        await ok(host,'setUiTheme',{code,uiTheme:theme});
        await wait(page,`state.uiTheme===${JSON.stringify(theme)}`);
        const toolbar=()=>page.evaluate(`(()=>{const c=document.querySelector('#quizCameraControls summary'),s=document.querySelector('#playerObsControls summary'),l=document.getElementById('leaveRoom'),a=c.getBoundingClientRect(),b=s.getBoundingClientRect(),d=l.getBoundingClientRect();return {order:a.right<=b.left&&b.right<=d.left,gaps:[b.left-a.right,d.left-b.right],dom:!!(c.compareDocumentPosition(s)&Node.DOCUMENT_POSITION_FOLLOWING)&&!!(s.compareDocumentPosition(l)&Node.DOCUMENT_POSITION_FOLLOWING),inside:d.right<=innerWidth};})()`);
        for(const streaming of [false,true]){
        assert.equal(await page.evaluate(`new Promise(resolve=>socket.emit('playerObsStreaming',{code,streaming:${streaming}},result=>resolve(result.ok)))`),true);
        for(const id of ['quizCameraControls','playerObsControls']){
          await wait(page,`!!document.getElementById('${id}')`);
          await page.evaluate(`document.getElementById('${id}').open=false;true`);await page.evaluate(settle);
          const before=await page.evaluate(`(()=>{const r=document.querySelector('#${id} summary').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,leave:document.getElementById('leaveRoom').getBoundingClientRect().toJSON(),summary:r.toJSON()};})()`);
          const closedToolbar=await toolbar();
          assert.ok(closedToolbar.order&&closedToolbar.dom&&closedToolbar.inside&&closedToolbar.gaps[0]>=3&&Math.abs(closedToolbar.gaps[0]-closedToolbar.gaps[1])<1,`${width}/${theme}/${streaming}: Camera, Stream, Leave with equal gaps: ${JSON.stringify(closedToolbar)}`);
          const click=()=>page.evaluate(`document.elementFromPoint(${before.x},${before.y}).click();true`,{userGesture:true});
          await click();await page.evaluate(settle);
          const opened=await page.evaluate(`(()=>{const p=document.getElementById('${id}'),r=p.querySelector('summary').getBoundingClientRect(),body=p.querySelector('div').getBoundingClientRect(),header=document.querySelector('.playerPageHeader').getBoundingClientRect();return {open:p.open,leave:document.getElementById('leaveRoom').getBoundingClientRect().toJSON(),summary:r.toJSON(),target:document.elementFromPoint(${before.x},${before.y}).closest('summary')===p.querySelector('summary'),fullWidth:Math.abs(body.left-header.left)<1&&Math.abs(body.width-header.width)<1,below:body.top>=r.bottom};})()`);
          assert.ok(opened.open&&opened.target,`${width}/${theme}/${id}: original click point stays on summary`);
          assert.ok(opened.fullWidth&&opened.below,`${width}/${theme}/${id}: panel body uses full header width below toolbar`);
          assert.deepEqual(opened.leave,before.leave,`${width}/${theme}/${id}: Leave must stay in place`);
          assert.deepEqual(opened.summary,before.summary,`${width}/${theme}/${id}: summary must stay in place`);
          assert.deepEqual(await toolbar(),closedToolbar,`${width}/${theme}/${streaming}/${id}: opening panel keeps toolbar order and equal gaps`);
          if(!theme&&!streaming&&[1920,390].includes(width))await page.screenshot(path.join(dir,`toolbar-${id==='quizCameraControls'?'camera':'stream'}-open-${width}.png`));
          await click();await page.evaluate(settle);
          assert.equal(await page.evaluate(`!document.getElementById('${id}').open && joined && socket.connected && leaveAttempts===0 && leavePrompts===0`),true,`${width}/${theme}/${id}: repeated click closes panel and keeps player joined`);
        }
        }
      }
      await ok(host,'setUiTheme',{code,uiTheme:null});
      for(const phase of ['question','first_turn_quiz','numeric_question']){
        await page.evaluate(`state.phase=${JSON.stringify(phase)};state.current={type:'normal',questionType:'text',q:'Тестове питання'};state.firstTurnQuiz={question:'Скільки?',timerStatus:'running',remainingMs:30000,submittedPlayerIds:[]};state.numericChallenge={question:'Назвіть число',value:1000,remainingMs:30000,submittedPlayerIds:[]};render();document.getElementById('quizCameraControls').open=true;true`);
        await page.evaluate(settle);
        const metrics=await page.evaluate(`(()=>{const panel=document.getElementById('quizCameraControls').getBoundingClientRect(),el=document.querySelector('#buzz,#firstTurnAnswer,#numericAnswer'),r=el.getBoundingClientRect();return {noOverlap:panel.bottom<=r.top+1,visible:r.width>0&&r.height>0&&r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight,scroll:document.documentElement.scrollWidth<=innerWidth+1}})()`);
        assert.ok(metrics.noOverlap&&metrics.visible&&metrics.scroll,`${width}/${phase}: camera menu must not cover game input ${JSON.stringify(metrics)}`);
      }
      await page.screenshot(path.join(dir,`player-controls-${width}.png`));assert.deepEqual(page.errors,[]);await page.close();pages.pop();
    }
    await ok(people[0].socket,'cameraStop',{code});
    const invite=await ok(people[0].socket,'cameraPrepare',{code});
    const publisher=await browser.page(server.url+invite.invitePath,1280,720,{ready:'document.readyState==="complete" && typeof document.getElementById("startCamera")?.onclick==="function"'});pages.push(publisher);
    assert.equal(await publisher.evaluate('document.querySelectorAll("iframe").length'),0,'publisher needs a gesture');
    await publisher.evaluate('document.getElementById("startCamera").click();true',{userGesture:true});await wait(publisher,'!!document.querySelector("iframe")');
    assert.equal(await publisher.evaluate('document.querySelector("iframe").allow.includes("camera") && !document.querySelector("iframe").allow.includes("microphone")'),true,'capture permission is camera-only');
    await publisher.evaluate('document.getElementById("stopCamera").click();true',{userGesture:true});assert.equal(await publisher.evaluate('document.querySelectorAll("iframe").length'),0,'stop destroys capture frame');
    await publisher.close();pages.pop();
    assert.deepEqual(obs.errors,[]);
    await ok(host,'closeRoom',{code});await wait(obs,'document.querySelectorAll(".vdoCameraFrame").length===0');
    console.log('PASS: silent Edge stub receivers: 4 persistent iframe/parent identities through 19 phases, themes, CSS slot swap and quiz reconnect; stable Camera/Stream toggles and Leave across repeated same-point clicks at 4 sizes in both themes; 12 open-menu cases keep BUZZ/number inputs visible; closed-room cleanup');
  }finally{for(const page of pages)await page.close();browser?.stop();sockets.forEach(s=>s.disconnect());server.stop();}
}
main().catch(e=>{console.error(e);process.exitCode=1});
