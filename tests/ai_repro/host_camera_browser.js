// Real browser layout and DOM identity; VDO DNS blocked, no physical capture.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { io } = require('socket.io-client');
const { startServer, REPO_ROOT } = require('./lib/server');
const { startEdge } = require('./lib/edge');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function main() {
  const server = await startServer({HOST_KEY:'host-camera-browser',VDO_NINJA_ENABLED:'true',PLAYER_OBS_ENABLED:'true'});
  const sockets = [], pages = []; let browser;
  const connect = async () => {
    const s = io(server.url,{transports:['websocket'],reconnection:false}); sockets.push(s);
    await new Promise((resolve,reject) => {s.once('connect',resolve);s.once('connect_error',reject);}); return s;
  };
  const ok = async (s,event,p) => {const r = await s.timeout(5000).emitWithAck(event,p);assert.equal(r.ok,true,event);return r;};
  const wait = async (page,expr) => {const end=Date.now()+10000;while(!await page.evaluate(expr)){assert.ok(Date.now()<end,expr);await sleep(40);}};
  const settle = page => page.evaluate('new Promise(resolve=>setTimeout(()=>resolve(true),160))');
  const output = path.join(REPO_ROOT,'output/host-camera'); fs.mkdirSync(output,{recursive:true});
  try {
    const host = await connect(), created = await ok(host,'createRoom',{hostKey:'host-camera-browser',hostToken:'host-camera-browser-private',gameId:'general-knowledge'}), code=created.code;
    const people=[];
    for(let i=0;i<4;i++) {
      const s=await connect(),joined=await ok(s,'joinPlayer',{code,name:'Player '+(i+1)});
      await ok(s,'cameraSubscribe',{code,role:'player'});
      const invite=await ok(s,'cameraPrepare',{code}),ticket=new URLSearchParams(invite.invitePath.split('#')[1]).get('ticket');
      await ok(await connect(),'cameraPublisherConnect',{code,ticket});
      people.push({...joined,socket:s,config:await ok(s,'playerObsStreaming',{code,streaming:true})});
    }
    const cameras=await ok(host,'cameraSubscribe',{code,role:'host'});
    browser=await startEdge({muteAudio:true,hostResolverRules:'MAP vdo.ninja ~NOTFOUND'});
    const screens=[];
    for(const [url,width,height] of [[cameras.obsPath,1920,1080],...people.map(p=>[p.config.path,1920,1080]),[cameras.obsPath,1280,720]]) {
      const page=await browser.page(server.url+url,width,height,{ready:'document.querySelectorAll(".vdoCameraFrame").length===4'});pages.push(page);screens.push(page);
      await settle(page);
      await page.evaluate(`window.originalPlayerFrames=[...document.querySelectorAll('.vdoCameraFrame')];window.originalParents=originalPlayerFrames.map(f=>f.parentElement);window.beforeHost={app:document.querySelector('.wrap').getBoundingClientRect().toJSON(),players:originalPlayerFrames.map(f=>f.getBoundingClientRect().toJSON())};true`);
    }
    const hostPage=await browser.page(server.url+'/host',1280,900,{session:{sgHostKey:'host-camera-browser',sgHostToken:'host-camera-browser-private',sgRoomCode:code},ready:'!!document.querySelector(".cameraHostOwn") && !!data'});pages.push(hostPage);
    await hostPage.evaluate('document.querySelector(".cameraHostOwn button").click();true',{userGesture:true});
    await wait(hostPage,'!!document.querySelector(".cameraCaptureFrame")?.contentDocument?.getElementById("startCamera")?.onclick');
    assert.equal(await hostPage.evaluate('document.querySelector(".cameraCaptureFrame").contentDocument.querySelector("#publisher iframe")===null'),true,'no capture without explicit Start');
    await hostPage.evaluate('document.querySelector(".cameraCaptureFrame").contentDocument.getElementById("startCamera").click();true',{userGesture:true});
    const layouts=[];
    for(const screen of screens) {
      await wait(screen,'!!document.querySelector("#obsHostCamera .vdoCameraFrame")');await settle(screen);
      const geometry=await screen.evaluate(`(()=>{const h=document.querySelector('#obsHostCamera'),w=h.querySelector('.camera-window').getBoundingClientRect(),p=originalPlayerFrames[0].parentElement.getBoundingClientRect(),s=document.getElementById('playerObsStatus');return {width:innerWidth,hostWidth:h.getBoundingClientRect().width,playerWidth:originalPlayerFrames[0].closest('article').getBoundingClientRect().width,hostVideoHeight:w.height,playerVideoHeight:p.height,sidebarWidth:document.querySelector('.cameraSafe').getBoundingClientRect().width,statusClear:!s||s.getBoundingClientRect().top>=h.getBoundingClientRect().bottom};})()`);
      assert.ok(Math.abs(geometry.hostVideoHeight-geometry.playerVideoHeight)<1,JSON.stringify(geometry));
      assert.ok(Math.abs(geometry.hostWidth-geometry.sidebarWidth)<1,JSON.stringify(geometry));assert.ok(geometry.statusClear);
      assert.equal(await screen.evaluate('JSON.stringify(beforeHost)===JSON.stringify({app:document.querySelector(".wrap").getBoundingClientRect().toJSON(),players:originalPlayerFrames.map(f=>f.getBoundingClientRect().toJSON())})'),true,'host camera does not shift game/player layout');
      await screen.evaluate(`window.savedHost=document.querySelector('#obsHostCamera .vdoCameraFrame');window.savedHostParent=savedHost.parentElement;window.sameCameraNodes=()=>savedHost.isConnected&&savedHost.parentElement===savedHostParent&&originalPlayerFrames.every((f,i)=>f.isConnected&&f.parentElement===originalParents[i]);for(const f of [...originalPlayerFrames,savedHost])dispatchEvent(new MessageEvent('message',{origin:'https://vdo.ninja',source:f.contentWindow,data:{action:'view-connection',value:true}}));true`);
      layouts.push(geometry);
    }
    for(const phase of ['first_turn_quiz','board','question','buzz','answering','paused','numeric_question','triplet_question','duel_question','audience_question','final_bets','final_question','final_result']) {
      for(const screen of screens) {
        await screen.evaluate(`state.phase=${JSON.stringify(phase)};QuizTheme.renderOBS(state,document.getElementById('app'));true`);
        assert.equal(await screen.evaluate('sameCameraNodes()'),true,phase);
      }
    }
    await ok(host,'setUiTheme',{code,uiTheme:'halloween'});
    for(const screen of screens) {
      await wait(screen,'!!document.getElementById("halloweenBroadcast")');await settle(screen);
      assert.equal(await screen.evaluate('sameCameraNodes()'),true,'theme transition retains all five camera iframe parents');
      assert.ok(await screen.evaluate(`(()=>{const h=document.querySelector('#obsHostCamera'),p=originalPlayerFrames[0].parentElement,a=h.querySelector('.camera-window').getBoundingClientRect(),b=p.getBoundingClientRect();return Math.abs(a.height-b.height)<1&&Math.abs(h.getBoundingClientRect().width-parseFloat(getComputedStyle(document.getElementById('halloweenBroadcast')).width))<1;})()`),'Halloween host video matches player height and sidebar width');
    }
    await screens[0].screenshot(path.join(output,'host-camera-halloween-1920.png'));
    await ok(host,'setUiTheme',{code,uiTheme:null});
    for(const screen of screens){await wait(screen,'!!document.getElementById("obsPlayerCameras")');assert.equal(await screen.evaluate('sameCameraNodes()'),true);}
    await screens[0].evaluate('socket.disconnect();true');
    assert.equal(await screens[0].evaluate('sameCameraNodes()'),true,'quiz disconnect preserves all camera frames');
    await screens[0].evaluate('socket.connect();true');await wait(screens[0],'socket.connected');await settle(screens[0]);
    assert.equal(await screens[0].evaluate('sameCameraNodes()'),true,'quiz reconnect preserves all camera frames');
    await screens[0].screenshot(path.join(output,'host-camera-standard-1920.png'));
    await screens[1].screenshot(path.join(output,'host-camera-personal-1920.png'));
    await screens[5].screenshot(path.join(output,'host-camera-standard-1280.png'));
    await ok(people[0].socket,'playerObsSettings',{code,settings:{showCameras:false}});
    await wait(screens[1],'!document.getElementById("obsHostCamera") && document.querySelectorAll(".vdoCameraFrame").length===0');
    for(const screen of [screens[0],...screens.slice(2)])assert.equal(await screen.evaluate('sameCameraNodes()'),true,'one viewer preference does not affect other OBS');
    await ok(people[0].socket,'playerObsSettings',{code,settings:{showCameras:true}});
    await wait(screens[1],'document.querySelectorAll(".vdoCameraFrame").length===5');
    await hostPage.evaluate('document.querySelectorAll(".cameraHostOwn button")[2].click();true',{userGesture:true});
    for(const screen of screens){await wait(screen,'!document.querySelector("#obsHostCamera .vdoCameraFrame")');assert.equal(await screen.evaluate('document.querySelectorAll(".vdoCameraFrame").length'),4);}
    for(const screen of [screens[0],...screens.slice(2)])assert.equal(await screen.evaluate('originalPlayerFrames.every((f,i)=>f.isConnected&&f.parentElement===originalParents[i])'),true,'host Stop preserves player frames');
    await hostPage.evaluate('window.confirm=()=>true;document.querySelectorAll(".cameraHostOwn button")[5].click();true',{userGesture:true});
    for(const screen of screens)await wait(screen,'!document.getElementById("obsHostCamera") && document.querySelectorAll(".vdoCameraFrame").length===4');
    await ok(host,'closeRoom',{code});
    for(const screen of screens){await wait(screen,'!document.getElementById("obsHostCamera") && !document.body.classList.contains("hasVdoHostCamera")');assert.deepEqual(screen.errors,[]);}
    assert.deepEqual(hostPage.errors,[]);
    fs.writeFileSync(path.join(output,'layout.json'),JSON.stringify({result:'PASS',layouts,personalObservers:4,syntheticStreams:5,realWebRTC:false},null,2)+'\n');
    console.log('PASS HOST-CAM browser: embedded HOST capture, five streams in HOST + four personal OBS, 1920/1280 dimensions, no game layout shifts, status separation, stable iframe parents through 13 phases/themes, per-viewer preference, Stop and close cleanup, zero JS errors.');
  } finally {for(const page of pages)try{await page.close();}catch{}for(const s of sockets)s.disconnect();browser?.stop();server.stop();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
