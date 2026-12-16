// Isolated HOST/personal OBS geometry and synthetic voiceSpeaking events.
// Muted headless Edge; no Discord, physical camera, WebRTC or OBS Studio.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {io}=require('socket.io-client');
const {startFixture}=require('./lib/player-obs-fixture');
const {startEdge}=require('./lib/edge');
const sandman=require('../../games/sami_naprosylysia.json').rounds[1].categories[2].questions[4];
async function main(){
  const server=await startFixture(),sockets=[],pages=[];
  const out=path.resolve('output/obs-presentation');fs.mkdirSync(out,{recursive:true});
  let browser,checks=0;
  const connect=async()=>{const s=io(server.url,{transports:['websocket'],reconnection:false});sockets.push(s);await new Promise((r,j)=>{s.once('connect',r);s.once('connect_error',j)});return s;};
  const ok=async(s,event,p)=>{const r=await s.timeout(5000).emitWithAck(event,p);assert.equal(r.ok,true,event);return r;};
  const settle=page=>page.evaluate('(async()=>{await document.fonts.ready;await Promise.allSettled([...document.images].map(i=>i.decode()));await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));return true})()');
  try{
    const host=await connect(),{code}=await ok(host,'createRoom',{hostKey:'player-obs-test-host',hostToken:'presentation-host',gameId:'general-knowledge'});
    const player=await connect(),joined=await ok(player,'joinPlayer',{code,name:'Мовець'});
    const personal=await ok(player,'playerObsStreaming',{code,streaming:true});
    const hostConfig=await ok(host,'cameraSubscribe',{code,role:'host'});
    browser=await startEdge({muteAudio:true,hostResolverRules:'MAP vdo.ninja ~NOTFOUND'});
    const base={type:'normal',ci:0,qi:0,value:300,q:'Щоб переконати грабіжників, що вдома відбувається вечірка, Кевін використав манекени, іграшковий потяг та картонну фігуру всесвітньо відомого спортсмена. Хто став несподіваним гостем цієї вечірки?',a:'Майкл Джордан',questionType:'text'};
    for(const [width,height]of[[1374,749],[945,933],[1920,1080],[1073,600]]){
      for(const [role,route]of[['host',hostConfig.obsPath],['personal',personal.path]]){
        const page=await browser.page(server.url+route,width,height,{ready:'!!document.querySelector("#obsPlayerCameras [data-player-id]")'});pages.push(page);
        await page.evaluate('window.fixedCameras=[...document.querySelectorAll("#obsPlayerCameras [data-player-id] .camera-window")];true');
        const baseline=await page.evaluate('fixedCameras.map(e=>e.getBoundingClientRect().toJSON())');
        for(const [label,current,phase,reveal]of[
          ['text',base,'question',false],
          ['audio',{...base,q:'У якому фільмі ця композиція супроводжує фінальне розкриття задуму організатора смертельної гри?',questionType:'audio',media:'/media/simpsons-doh.mp3'},'answering',false],
          ['photo',{...base,value:100,q:'Який фільм об’єднує ці три зображення?',questionType:'imageReveal',image:'/media/sami_r1_c5_100_snatch.jpg',revealValues:[100],revealStage:0},'question',false],
          ['video',{...base,...sandman,type:'normal',questionType:'video',pauseAt:sandman.stopAt},'question',false],
          ['triplet',{...base,type:'triplet',q:'Скільки золотих квитків Віллі Вонка заховав у шоколадках?',a:'5',triplet:{answererId:joined.playerId,total:3,index:0,steps:[300,400,500],results:[{correct:true,value:300}]}},'triplet_result',true]
        ]){
          await page.evaluate(`state.phase=${JSON.stringify(phase)};state.current=${JSON.stringify(current)};state.revealAnswer=${reveal};state.buzzer=${JSON.stringify(joined.playerId)};render();true`);await settle(page);
          if(label==='video'){
            await page.evaluate(`(async()=>{const v=document.querySelector('video.quizVideo');await Promise.race([new Promise(r=>{if(v.readyState>=1)r();else v.addEventListener('loadedmetadata',r,{once:true});}),new Promise((_,reject)=>setTimeout(()=>reject(new Error('video metadata timeout')),8000))]);v.currentTime=5;await new Promise(r=>setTimeout(r,150));return true;})()`);await settle(page);
            await page.evaluate('window.fittedVideo=document.querySelector("video.quizVideo");window.fittedVideoTime=fittedVideo.currentTime;true');
            const checkVideo=async label=>{
              const video=await page.evaluate(`(()=>{const v=document.querySelector('video.quizVideo'),box=v.closest('.obsSegmentMedia').getBoundingClientRect(),r=v.getBoundingClientRect();return {box:box.toJSON(),video:r.toJSON(),ratio:v.videoWidth/v.videoHeight,same:v===fittedVideo,time:v.currentTime};})()`);
              assert.ok(video.video.left>=video.box.left-1&&video.video.right<=video.box.right+1&&video.video.top>=video.box.top-1&&video.video.bottom<=video.box.bottom+1,`${width}/${role}/${label}: FULL video stays inside media row: ${JSON.stringify(video)}`);
              assert.ok(Math.abs(video.video.width/video.video.height-video.ratio)<.02,`${width}/${role}/${label}: video aspect ratio retained`);
              assert.ok(video.same,`${width}/${role}/${label}: fitting keeps native video attached`);
              assert.ok(Math.abs(video.time-await page.evaluate('fittedVideoTime'))<.05,`${width}/${role}/${label}: fitting does not seek`);
            };
            await checkVideo('loaded');
            for(const next of ['buzz','answering','paused','result','video_result','question']){
              await page.evaluate(`state.phase=${JSON.stringify(next)};state.revealAnswer=${['result','video_result'].includes(next)};render();true`);await settle(page);await checkVideo(next);
            }
            await page.evaluate('document.body.style.setProperty("--obs-media-max-height","14vh");true');await settle(page);await checkVideo('small-media-budget');
            await page.evaluate('document.body.style.removeProperty("--obs-media-max-height");true');await settle(page);await checkVideo('restored-budget');
            await page.screenshot(path.join(out,`${role}-video-${width}.png`));
          }
          const m=await page.evaluate(`(()=>{const group=app.querySelector('.obsQuestionContent'),q=group.querySelector('.obsSegmentQuestion').getBoundingClientRect(),media=group.querySelector('.obsSegmentMedia').getBoundingClientRect(),g=group.getBoundingClientRect(),font=parseFloat(getComputedStyle(group.querySelector('.question')).fontSize);return {center:(q.top+media.bottom)/2,expected:(g.top+g.bottom)/2,font,q:q.toJSON(),media:media.toJSON(),main:document.querySelector('.wrap').getBoundingClientRect().toJSON(),cameras:fixedCameras.map(e=>e.getBoundingClientRect().toJSON()),scroll:document.documentElement.scrollWidth>innerWidth+1||document.documentElement.scrollHeight>innerHeight+1};})()`);
          const tag=`${width}/${role}/${label}`;
          assert.ok(Math.abs(m.center-m.expected)<2,tag+': content centered above answer/cameras');
          if(!['photo','video'].includes(label))assert.ok(m.q.top>m.main.top+5,tag+': compact content is not pinned to top');
          assert.ok(m.media.bottom<=m.main.bottom+1&&!m.scroll,tag+': no overflow');
          assert.deepEqual(m.cameras,baseline,tag+': camera geometry unchanged');
          if(label==='text')assert.ok(m.font>=Math.min(64,width*.032),tag+': text-only font is larger');
          await page.evaluate('window.savedQuestion=app.querySelector(".question");window.savedMedia=app.querySelector("img,audio,video");true');
          for(const speaking of [true,false]){
            await page.evaluate(`socket.listeners('voiceSpeaking')[0]({code,playerIds:${speaking?'[state.players[0].id]':'[]'}});true`);await settle(page);
            const voice=await page.evaluate(`(()=>{const c=document.querySelector('[data-player-id="${joined.playerId}"]'),style=getComputedStyle(c);return {visible:style.boxShadow.includes('50, 205, 106'),shadow:style.boxShadow,inner:getComputedStyle(c.querySelector('.camera-window'),'::after').content,answering:c.classList.contains('is-answering'),border:style.borderTopColor,label:c.querySelector('.camera-status').textContent,noBadge:!c.querySelector('.cameraVoiceIndicator')&&!c.textContent.includes('ГОВОРИТЬ'),same:savedQuestion===app.querySelector('.question')&&savedMedia===app.querySelector('img,audio,video')&&fixedCameras.every(e=>e.isConnected)};})()`);
            assert.equal(voice.visible,speaking,tag+': voice ring follows start/stop');
            assert.ok(voice.noBadge,tag+': no extra voice label');
            assert.equal(voice.inner,'none',tag+': no frame inside camera');
            if(speaking)assert.ok(voice.shadow.includes('0px 0px 0px 3px'),tag+': voice frame outside card');
            if(phase==='answering'){assert.ok(voice.answering,tag+': answering frame retained');assert.equal(voice.label,'ВІДПОВІДАЄ');assert.equal(voice.border,'rgb(228, 189, 89)',tag+': gold border retained');}
            assert.ok(voice.same,tag+': voice event retains question/media/cameras');
          }
          if(width===945){
            await page.evaluate("socket.listeners('voiceSpeaking')[0]({code,playerIds:[state.players[0].id]});true");await settle(page);
            await page.screenshot(path.join(out,`${role}-${label}.png`));
          }
          checks++;
        }
        // Same live voice handler in Halloween, including answerer + speaker.
        await page.evaluate(`state.uiTheme='halloween';state.phase='answering';state.current=${JSON.stringify(base)};render();socket.listeners('voiceSpeaking')[0]({code,playerIds:[state.players[0].id]});true`);await settle(page);
        assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".halloween-camera.is-answering.is-speaking")).boxShadow.includes("89, 255, 155")'),true);
        await page.evaluate("socket.listeners('voiceSpeaking')[0]({code,playerIds:[]});true");
        assert.equal(await page.evaluate('document.querySelectorAll(".halloween-camera.is-speaking").length'),0);
        assert.deepEqual(page.errors,[]);await page.close();pages.pop();
      }
    }
    // Legacy scene without camera subscriptions uses the same voice indicator.
    const fallback=await browser.page(server.url+'/screen?preview=halloween&theme=standard&view=text',945,933,{ready:'!!document.querySelector("#obsPlayerCameras [data-player-id]")'});pages.push(fallback);
    await fallback.evaluate('window.previewPlayers=state.players;true');
    for(const theme of [null,'halloween']){
      await fallback.evaluate(`state.players=window.previewPlayers;state.uiTheme=${JSON.stringify(theme)};state.phase='answering';state.buzzer=state.players[0].id;state.voice={speakingPlayerIds:[state.players[0].id]};render();true`);
      assert.equal(await fallback.evaluate(`getComputedStyle(document.querySelector('.is-answering.is-speaking')).boxShadow.includes(${JSON.stringify(theme?'89, 255, 155':'50, 205, 106')})`),true);
      await fallback.evaluate('state.players=[];render();true');
      assert.equal(await fallback.evaluate('document.querySelectorAll(".is-speaking").length'),0,'empty slots do not retain voice state');
    }
    console.log(`PASS: ${checks} centered text/audio/photo/video/triplet scenes in HOST + personal OBS at 4 sizes; full Sandman video with original aspect ratio, larger text-only type, fixed cameras, voice start/stop while answering, both themes, stable media. Muted, no live Discord/WebRTC/OBS.`);
  }finally{for(const p of pages)await p.close().catch(()=>{});browser?.stop();sockets.forEach(s=>s.disconnect());server.stop();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
