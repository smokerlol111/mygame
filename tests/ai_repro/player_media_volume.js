// Personal gain controls in actual silent Edge, isolated server and saved browser session.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {io}=require('socket.io-client');
const {startServer,REPO_ROOT}=require('./lib/server');
const {startEdge}=require('./lib/edge');
const ready='document.readyState==="complete" && typeof state!=="undefined" && state?.phase==="lobby" && !document.getElementById("leaveRoom").hidden';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function main() {
  const server=await startServer(),sockets=[],pages=[];let browser;
  const connect=async()=>{const socket=io(server.url,{transports:['websocket'],reconnection:false});sockets.push(socket);await new Promise((r,j)=>{socket.once('connect',r);socket.once('connect_error',j)});return socket};
  try {
    const host=await connect(),room=await host.timeout(5000).emitWithAck('createRoom',{hostToken:'volume-test',gameId:'general-knowledge'});
    assert.equal(room.ok,true);
    const joining=await connect(),player=await joining.timeout(5000).emitWithAck('joinPlayer',{code:room.code,name:'Volume player'});
    assert.equal(player.ok,true);joining.disconnect();
    const session={sgCode:room.code,sgPlayerId:player.playerId,sgPlayerKey:player.playerKey,sgPlayerName:'Volume player'};
    browser=await startEdge({muteAudio:true});
    const page=await browser.page(server.url+'/play?room='+room.code,1280,900,{ready,session});pages.push(page);
    assert.deepEqual(await page.evaluate('({audio:playerAudio.volume,video:playerVideo.volume,a:document.getElementById("mediaVolume_audio").value,v:document.getElementById("mediaVolume_video").value})'),{audio:1,video:1,a:'100',v:'100'},'default personal gain is 100%, not an absent-storage zero');
    await page.evaluate('socket.disconnect();window.volumeBase=JSON.parse(JSON.stringify(state));window.cueLevels=[cueAudio.question.volume,cueAudio.buzz_open.volume];true');
    const set=async(kind,value)=>{
      const result=await page.evaluate(`(() => {
        const nodes=[playerAudio,playerVideo],methods=nodes.map(el=>({play:el.play,pause:el.pause,load:el.load})),emit=socket.emit;
        const calls={play:0,pause:0,load:0,events:[]};
        try {
          for(const el of nodes){el.play=()=>{calls.play++;return Promise.resolve()};el.pause=()=>{calls.pause++};el.load=()=>{calls.load++};}
          socket.emit=(event,...args)=>{calls.events.push(event);return emit.call(socket,event,...args)};
          const slider=document.getElementById(${JSON.stringify('mediaVolume_'+kind)});
          slider.closest('label').click();slider.value=${JSON.stringify(String(value))};slider.dispatchEvent(new Event('input',{bubbles:true}));slider.dispatchEvent(new Event('touchend',{bubbles:true}));
          return {calls,audio:playerAudio.volume,video:playerVideo.volume,label:document.getElementById(${JSON.stringify('mediaVolumeValue_'+kind)}).textContent,
            stored:localStorage.getItem(${JSON.stringify('sgPlayerMediaVolume_'+kind)}),cues:[cueAudio.question.volume,cueAudio.buzz_open.volume]};
        } finally {nodes.forEach((el,i)=>Object.assign(el,methods[i]));socket.emit=emit;}
      })()`);
      assert.deepEqual(result.calls,{play:0,pause:0,load:0,events:[]},`${kind}: volume changes neither playback nor transport`);
      assert.deepEqual(result.cues,await page.evaluate('window.cueLevels'),`${kind}: cue gains unchanged`);
      assert.equal(result.label,`${value}%`);assert.equal(result.stored,String(value/100));return result;
    };
    let result=await set('audio',37);assert.equal(result.audio,.37);assert.equal(result.video,1);
    result=await set('video',42);assert.equal(result.audio,.37);assert.equal(result.video,.42);
    const render=async(kind,media)=>page.evaluate(`state={...window.volumeBase,phase:'question',current:{type:'normal',questionType:${JSON.stringify(kind)},q:'Перевірка гучності',value:300,media:${JSON.stringify(media)},audioPlaying:false,pauseAt:0}};render();true`);
    await render('audio','/media/simpsons-doh.mp3');assert.equal(await page.evaluate('playerAudio.volume'),.37,'normal audio uses personal gain');
    await render('audio','/media/halloween_r1_c3_100_thriller_excerpt.mp3');assert.equal(await page.evaluate('playerAudio.volume'),.185,'audio 50% preset is retained');
    result=await set('audio',80);assert.equal(result.audio,.4,'live change applies to the current audio preset');
    await render('audio','/media/simpsons-doh.mp3');assert.equal(await page.evaluate('playerAudio.volume'),.8,'new audio retains personal preference');
    await render('video','/media/memes_nostalgia_800_stop11.mp4');assert.equal(await page.evaluate('playerVideo.volume'),.252,'video 60% preset is retained');
    result=await set('video',55);assert.equal(result.video,.33);assert.equal(result.audio,.8);
    await render('video','/media/SMOKERLOL_GrandFinal_Ratatouille_500_STOP.mp4');assert.equal(await page.evaluate('playerVideo.volume'),.55,'new video retains personal preference');
    const deadline=Date.now()+8000;while(!await page.evaluate('playerVideo.readyState>=2')){assert.ok(Date.now()<deadline,'video metadata');await sleep(25)}
    await page.evaluate('playerVideo.play().then(()=>true)',{userGesture:true});
    await page.evaluate('new Promise(r=>setTimeout(()=>r(true),120))');
    const before=await page.evaluate('playerVideo.currentTime');
    await set('video',25);
    assert.ok(await page.evaluate(`!playerVideo.paused && playerVideo.currentTime>=${before}`),'changing gain preserves native playing video and position');
    await page.evaluate('playerVideo.pause();true');
    await set('audio',0);await set('video',0);
    await render('audio','/media/halloween_r1_c3_100_thriller_excerpt.mp3');assert.equal(await page.evaluate('playerAudio.volume'),0,'zero is retained across clips');
    await set('audio',80);
    await page.evaluate('for(let i=0;i<50;i++)render();true');
    assert.equal(await page.evaluate('playerAudio.volume'),.4,'routine state renders preserve gain');
    const restored=await browser.page(server.url+'/play?room='+room.code,1280,900,{ready,session});pages.push(restored);
    assert.deepEqual(await restored.evaluate('({a:document.getElementById("mediaVolume_audio").value,v:document.getElementById("mediaVolume_video").value,audio:playerAudio.volume,video:playerVideo.volume})'),{a:'80',v:'0',audio:.8,video:0},'reload restores independent gains including zero');
    const invalid=await browser.page(server.url+'/play?room='+room.code,1280,900,{ready,session:{...session,sgPlayerMediaVolume_audio:'NaN',sgPlayerMediaVolume_video:'2'}});pages.push(invalid);
    assert.deepEqual(await invalid.evaluate('[playerAudio.volume,playerVideo.volume]'),[1,1],'invalid saved preferences fall back to 100%');
    for(const [width,height] of [[1920,1080],[2560,1080],[3440,1440],[1280,720],[390,844],[360,640],[844,390]]) {
      const preview=await browser.page(server.url+'/play?preview=halloween&theme=standard&view=photo',width,height,{ready:'document.readyState==="complete" && !!document.querySelector("#app #buzz")'});pages.push(preview);
      const trigger=await preview.evaluate('document.querySelector("#playerCueMixer > summary").getBoundingClientRect().toJSON()');
      await preview.evaluate('document.getElementById("playerCueMixer").open=true;true');
      const layout=await preview.evaluate(`(() => {const panel=document.querySelector('.playerVolumePanel').getBoundingClientRect();return {panel:panel.toJSON(),trigger:document.querySelector('#playerCueMixer > summary').getBoundingClientRect().toJSON(),sliders:[...document.querySelectorAll('#playerCueMixer input')].map(el=>el.getBoundingClientRect().toJSON()),scroll:[document.documentElement.scrollWidth,document.documentElement.scrollHeight]}})()`);
      assert.deepEqual(layout.trigger,trigger,`${width}: opening cannot move the volume trigger`);
      if(width>600) {
        assert.ok(Math.abs(layout.panel.left-layout.trigger.left)<1,`${width}: dropdown anchored under volume label`);
        assert.ok(Math.abs(layout.panel.top-layout.trigger.bottom-6)<1,`${width}: dropdown starts below label`);
      }
      assert.ok(layout.panel.left>=0&&layout.panel.right<=width+1&&layout.panel.top>=0&&layout.panel.bottom<=height+1,`${width}: open mixer fits viewport`);
      assert.equal(layout.sliders.length,4);
      for(const slider of layout.sliders)assert.ok(slider.width>0&&slider.left>=layout.panel.left&&slider.right<=layout.panel.right,`${width}: slider accessible`);
      assert.ok(layout.scroll[0]<=width+1&&layout.scroll[1]<=height+1,`${width}: no scrolling`);
      if(process.argv.includes('--screenshots')&&[1920,3440,390].includes(width)) {
        const dir=path.join(REPO_ROOT,'output/player-volume');fs.mkdirSync(dir,{recursive:true});await preview.screenshot(path.join(dir,`mixer-${width}.png`));
      }
      await preview.close();
    }
    for(const tab of pages)assert.deepEqual(tab.errors,[],'no browser exceptions');
    console.log('PASS: independent audio/video gains, default/zero/persistence/invalid storage, existing clip presets, no playback/seek/transport/cue changes, native playing video preserved, reload and open mixer on 7 sizes; dropdown anchored below volume label, including ultrawide. Audio muted.');
  } finally {for(const page of pages)await page.close().catch(()=>{});if(browser)await browser.stop();sockets.forEach(s=>s.disconnect());server.stop();}
}
main().catch(error=>{console.error(error);process.exitCode=1});
