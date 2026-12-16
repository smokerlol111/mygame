// Integrated PLAYER capture, permissions, Wake Lock races and layout. No devices/VDO traffic.
const assert=require('node:assert/strict');
const path=require('node:path');
const {io}=require('socket.io-client');
const {startServer,REPO_ROOT}=require('./lib/server');
const {startEdge}=require('./lib/edge');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function main(){
  const server=await startServer({HOST_KEY:'inline-camera',VDO_NINJA_ENABLED:'true'}),sockets=[];
  let browser,page;
  const connect=async()=>{const s=io(server.url,{transports:['websocket'],reconnection:false});sockets.push(s);await new Promise((r,j)=>{s.once('connect',r);s.once('connect_error',j);});return s;};
  const ok=async(s,event,p)=>{const v=await s.timeout(5000).emitWithAck(event,p);assert.equal(v.ok,true,event);return v;};
  const wait=async(expr)=>{const end=Date.now()+7000;while(!await page.evaluate(expr)){assert.ok(Date.now()<end,expr);await sleep(25);}};
  try{
    const host=await connect(),{code}=await ok(host,'createRoom',{hostKey:'inline-camera',hostToken:'inline-host',gameId:'general-knowledge'});
    await ok(host,'cameraSubscribe',{code,role:'host'});
    browser=await startEdge({muteAudio:true,hostResolverRules:'MAP vdo.ninja ~NOTFOUND'});
    for(const [width,height]of[[390,844],[844,390],[1920,1080],[1872,855]]){
      const joined=await ok(await connect(),'joinPlayer',{code,name:'Inline '+width});
      page=await browser.page(server.url+'/play?room='+code,width,height,{session:{sgCode:code,sgPlayerId:joined.playerId,sgPlayerKey:joined.playerKey,sgPlayerName:joined.name},ready:'document.readyState==="complete" && !!document.getElementById("quizCameraControls")'});
      await page.evaluate(`window.wakeCalls=0;window.wakeReleases=0;window.wakeLocks=[];window.testVisibility='visible';window.gameMediaCalls=0;
        Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>testVisibility});
        window.makeLock=()=>{const lock=new EventTarget();lock.release=async()=>{wakeReleases++;lock.dispatchEvent(new Event('release'));};wakeLocks.push(lock);return lock;};
        Object.defineProperty(navigator,'wakeLock',{configurable:true,value:{request:async()=>{wakeCalls++;if(window.deferWake)return new Promise(r=>window.resolveWake=r);return makeLock();}}});
        const v=document.getElementById('playerVideo');v.play=()=>{gameMediaCalls++;return Promise.resolve();};v.pause=()=>{gameMediaCalls++;};true`);
      assert.equal(await page.evaluate('document.querySelectorAll("#quizCameraCapture").length'),0);
      await page.evaluate('document.querySelector("#quizCameraControls button").click();true',{userGesture:true});
      await wait('!!document.querySelector(".cameraCaptureFrame")?.contentDocument?.getElementById("startCamera")?.onclick');
      await page.evaluate('window.savedCapture=document.querySelector(".cameraCaptureFrame");window.savedCaptureParent=savedCapture.parentElement;true');
      assert.equal(await page.evaluate('savedCapture.src.startsWith(location.origin+"/camera?embedded=1#") && savedCapture.allow.includes("camera") && !savedCapture.allow.includes("microphone")'),true);
      assert.equal(await page.evaluate('savedCapture.contentDocument.featurePolicy.allowsFeature("camera") && savedCapture.contentDocument.featurePolicy.allowsFeature("camera","https://vdo.ninja") && !savedCapture.contentDocument.featurePolicy.allowsFeature("microphone")'),true,'effective nested camera-only permission policy');
      assert.equal(await page.evaluate('savedCapture.contentDocument.querySelectorAll("iframe").length'),0,'capture still needs explicit gesture');
      await page.evaluate(`dispatchEvent(new MessageEvent('message',{origin:location.origin,source:window,data:{type:'quiz-camera-publisher',code:${JSON.stringify(code)},active:true,phase:'connected'}}));true`);
      assert.equal(await page.evaluate('wakeCalls'),0,'wrong-source publisher messages cannot request Wake Lock');
      await page.evaluate('savedCapture.contentDocument.getElementById("startCamera").click();true',{userGesture:true});
      await wait('!!savedCapture.contentDocument.querySelector("iframe") && wakeCalls===1');
      assert.equal(await page.evaluate('savedCapture.contentDocument.querySelector("iframe").allow.includes("camera") && !savedCapture.contentDocument.querySelector("iframe").allow.includes("microphone")'),true);
      await page.evaluate(`const child=savedCapture.contentWindow;child.dispatchEvent(new child.MessageEvent('message',{origin:'https://vdo.ninja',source:child.document.querySelector('iframe').contentWindow,data:{action:'push-connection',value:true}}));true`);
      await wait('!savedCapture.parentElement.classList.contains("is-expanded") && savedCapture.contentDocument.body.classList.contains("cameraPublisherCompact")');
      assert.equal(await page.evaluate('gameMediaCalls'),0,'camera controls do not unlock/play quiz media');
      for(const theme of ['halloween',null]){
        await ok(host,'setUiTheme',{code,uiTheme:theme});
        await wait(theme?`document.body.dataset.uiTheme===${JSON.stringify(theme)}`:'!document.body.dataset.uiTheme');
        assert.equal(await page.evaluate('savedCapture.isConnected && savedCapture.parentElement===savedCaptureParent'),true,'theme preserves PLAYER capture');
      }
      const fixtures=[...['text','video','imageReveal','emoji','audio','audioReveal'].map(type=>({phase:'question',type})),{phase:'first_turn_quiz',type:'text'},{phase:'numeric_question',type:'text'}];
      for(const {phase,type}of fixtures){
        const current={type:'normal',questionType:type,q:'Camera fixture',emoji:'🎬',image:'/media/surprise_tibetan_fox.jpg',media:type==='video'?'/media/lol_r2_c3_800_kt_ig_base_race.mp4':'/media/simpsons-doh.mp3',revealValues:[100],revealSeconds:['full'],revealStage:0};
        await page.evaluate(`state.phase=${JSON.stringify(phase)};state.current=${JSON.stringify(current)};state.firstTurnQuiz={question:'Number?',timerStatus:'running',remainingMs:30000,submittedPlayerIds:[]};state.numericChallenge={question:'Number?',value:1000,remainingMs:30000,submittedPlayerIds:[]};render();document.getElementById('quizCameraControls').open=false;true`);
        await page.evaluate('new Promise(r=>setTimeout(()=>r(true),120))');
        const metrics=await page.evaluate(`(()=>{const dock=document.getElementById('quizCameraCapture').getBoundingClientRect(),el=document.querySelector('#buzz,#firstTurnAnswer,#numericAnswer'),input=el.getBoundingClientRect(),range=document.createRange();range.selectNodeContents(el);return {same:savedCapture.isConnected&&savedCapture.parentElement===savedCaptureParent,count:document.querySelectorAll('.cameraCaptureFrame').length,noOverlap:dock.bottom<=input.top+1,visible:input.height>0&&input.width>0&&input.bottom<=innerHeight&&input.left>=0&&input.right<=innerWidth,readable:el.id!=='buzz'||range.getBoundingClientRect().height>=10,scroll:document.documentElement.scrollWidth<=innerWidth+1};})()`);
        assert.ok(metrics.same&&metrics.count===1&&metrics.noOverlap&&metrics.visible&&metrics.readable&&metrics.scroll,`${width}/${phase}/${type}: ${JSON.stringify(metrics)}`);
      }
      for(const mine of [true,false]) {
        await page.evaluate(`state.phase='answering';state.current={type:'normal',questionType:'text',q:'Питання зі скриншота. '.repeat(8)};state.buzzer=${mine?'playerId':JSON.stringify('other-answerer')};if(!${mine})state.players=[...state.players.filter(p=>p.id!=='other-answerer'),{id:'other-answerer',name:'Інший гравець',connected:true,score:0,cameraSlot:3}];render();document.getElementById('quizCameraControls').open=true;true`);
        await page.evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
        const status=await page.evaluate(`(()=>{const el=document.querySelector('.playerAnswerStatus'),caption=el.querySelector('span'),r=el.getBoundingClientRect(),c=caption.getBoundingClientRect();return {same:savedCapture.isConnected&&savedCapture.parentElement===savedCaptureParent,visible:r.top>=0&&r.bottom<=innerHeight,captionInside:c.top>=r.top&&c.bottom<=r.bottom,clipped:caption.scrollHeight>caption.clientHeight+1,selection:getComputedStyle(el).userSelect};})()`);
        assert.ok(status.same&&status.visible&&status.captionInside&&!status.clipped,`${width}/camera-panel-open/${mine?'self':'other'}: ${JSON.stringify(status)}`);
        assert.equal(status.selection,'none','status text is not selectable');
        if(width===1872&&mine)await page.screenshot(path.join(REPO_ROOT,'output/vdo-ninja/player-status-camera-open-1872.png'));
      }
      await page.evaluate("document.getElementById('quizCameraControls').open=false;state.phase='final_question';render();true");
      assert.equal(await page.evaluate("getComputedStyle(document.getElementById('finalAnswer')).userSelect"),'text','real input remains selectable');
      await page.evaluate('document.querySelector("#quizCameraCapture button").click();document.querySelector("#quizCameraCapture button").click();true',{userGesture:true});
      assert.equal(await page.evaluate('savedCapture.isConnected && savedCapture.parentElement===savedCaptureParent'),true,'expand/collapse preserves wrapper and capture');
      await page.evaluate(`testVisibility='hidden';document.dispatchEvent(new Event('visibilitychange'));true`);await wait('wakeReleases===1');
      await page.evaluate(`testVisibility='visible';document.dispatchEvent(new Event('visibilitychange'));true`);await wait('wakeCalls===2');
      await page.evaluate(`wakeLocks.at(-1).dispatchEvent(new Event('release'));true`);
      assert.equal(await page.evaluate('wakeCalls'),2,'OS release must not start a request loop');
      await page.evaluate(`const check=document.querySelector('#quizCameraCapture input');check.checked=false;check.dispatchEvent(new Event('change'));check.checked=true;check.dispatchEvent(new Event('change'));true`);await wait('wakeCalls===3');
      await page.screenshot(path.join(REPO_ROOT,`output/vdo-ninja/player-inline-${width}.png`));
      // A late browser permission response after stop must release the new lock too.
      await page.evaluate(`const lateCheck=document.querySelector('#quizCameraCapture input');lateCheck.checked=false;lateCheck.dispatchEvent(new Event('change'));deferWake=true;lateCheck.checked=true;lateCheck.dispatchEvent(new Event('change'));true`);await wait('wakeCalls===4');
      await page.evaluate('document.querySelectorAll("#quizCameraCapture button")[1].click();window.releasesBeforeLate=wakeReleases;resolveWake(makeLock());true',{userGesture:true});await wait('wakeReleases===releasesBeforeLate+1');
      assert.equal(await page.evaluate('document.querySelectorAll(".cameraCaptureFrame").length'),0,'stop destroys capture immediately');
      assert.equal(await page.evaluate('joined && socket.connected'),true,'camera stop leaves PLAYER in game');
      if(width!==390){
        await page.evaluate(`deferWake=false;Object.defineProperty(navigator,'wakeLock',{configurable:true,value:${width===844?"{request:async()=>{throw new Error('not allowed');}}":"undefined"}});document.querySelector('#quizCameraControls button').click();true`,{userGesture:true});
        await wait('!!document.querySelector(".cameraCaptureFrame")?.contentDocument?.getElementById("startCamera")?.onclick');
        await page.evaluate('document.querySelector(".cameraCaptureFrame").contentDocument.getElementById("startCamera").click();true',{userGesture:true});
        await wait('!!document.querySelector(".cameraCaptureFrame").contentDocument.querySelector("iframe") && !!document.querySelector(".cameraWakeStatus").textContent');
        assert.equal(await page.evaluate('joined && socket.connected'),true,'Wake Lock refusal/unsupported API does not block the game');
        await ok(host,'cameraControl',{code,action:'reset',playerId:joined.playerId});await wait('!document.querySelector(".cameraCaptureFrame")');
      }
      assert.deepEqual(page.errors,[]);await page.close();page=null;
    }
    await ok(host,'closeRoom',{code});
    console.log('PASS: inline PLAYER at 390x844 / 844x390 / 1920x1080 / 1872x855: gesture, camera-only permissions, stable capture, open camera panel with unclipped self/other status, input selection, Wake Lock cleanup; no devices or live VDO.');
  }finally{await page?.close();browser?.stop();sockets.forEach(s=>s.disconnect());server.stop();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
