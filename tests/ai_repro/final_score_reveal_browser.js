// Actual HOST score/reveal buttons, real PLAYER + legacy HOST OBS + four personal
// OBS. Isolated data, silent Edge, no devices or real OBS Studio.
const assert=require('node:assert/strict');
const {io}=require('socket.io-client');
const {startFixture}=require('./lib/player-obs-fixture');
const {startEdge}=require('./lib/edge');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function main(){
  const server=await startFixture(),sockets=[],pages=[];let browser;
  const connect=async()=>{const s=io(server.url,{transports:['websocket'],reconnection:false});sockets.push(s);await new Promise((r,j)=>{s.once('connect',r);s.once('connect_error',j);});return s;};
  const ok=async(s,event,p)=>{const r=await s.timeout(5000).emitWithAck(event,p);assert.equal(r.ok,true,event+': '+r.error);return r;};
  const wait=async(page,expr)=>{const end=Date.now()+10000;while(!await page.evaluate(expr)){assert.ok(Date.now()<end,expr);await sleep(25);}};
  try{
    const host=await connect(),hostToken='score-reveal-host';
    const {code}=await ok(host,'createRoom',{hostKey:'player-obs-test-host',hostToken,gameId:'general-knowledge'});
    const people=[];
    for(let i=0;i<4;i++){const socket=await connect(),p=await ok(socket,'joinPlayer',{code,name:'Final '+i});people.push({...p,socket,config:await ok(socket,'playerObsStreaming',{code,streaming:true})});}
    browser=await startEdge({muteAudio:true,hostResolverRules:'MAP vdo.ninja ~NOTFOUND'});
    const hostPage=await browser.page(server.url+'/host',1280,900,{session:{sgHostKey:'player-obs-test-host',sgHostToken:hostToken,sgRoomCode:code},ready:'typeof state!=="undefined" && state?.players?.length===4'});pages.push(hostPage);
    const player=await browser.page(server.url+'/play?room='+code,390,844,{session:{sgCode:code,sgPlayerId:people[0].playerId,sgPlayerKey:people[0].playerKey,sgPlayerName:'Final 0'},ready:'typeof state!=="undefined" && state?.players?.length===4'});pages.push(player);
    const views=[];
    views.push(await browser.page(server.url+'/screen/'+code,1920,1080,{ready:'!!document.querySelector("#obsPlayerCameras [data-player-id]")'}));
    for(const p of people)views.push(await browser.page(server.url+p.config.path,1920,1080,{ready:'!!document.getElementById("playerObsStatus") && !!document.querySelector("[data-vdo-stable]")'}));
    pages.push(...views);
    const before=[7331,6442,5553,4664],scores=[7230,6240,5250,4260];
    await server.ask({action:'fixture',code,fields:{phase:'final_review',current:{type:'final',q:'Final fixture',a:'Expected'},finalResults:null,finalRevealCount:0,seasonCeremonyActive:false},players:people.map((p,i)=>({id:p.playerId,fields:{score:before[i],bet:(i+1)*101,finalAnswer:'Fixture response'}}))});
    await wait(hostPage,'!!document.getElementById("scoreFinal")');
    assert.deepEqual(await player.evaluate('[...document.querySelectorAll(".playerCameraScore")].map(e=>e.textContent)'),before.map(String),'scores visible before calculating');
    await hostPage.evaluate('document.getElementById("scoreFinal").click();true',{userGesture:true});
    await wait(hostPage,'state.phase==="final_result" && !!document.getElementById("revealNextFinal")');
    assert.deepEqual(await hostPage.evaluate('state.finalResults.map(p=>p.score)'),scores,'normal final calculation is preserved');
    const ranking=people.map((p,i)=>({id:p.playerId,name:'Final '+i,score:scores[i],beforeScore:before[i],bet:(i+1)*101,correct:false,finalAnswer:'Fixture response'}));
    async function inspect(count,order=ranking){
      const revealed=new Set(order.slice(order.length-count).map(p=>p.name.toLocaleLowerCase('uk')));
      const expected=people.map((p,i)=>revealed.has('final '+i)?String(scores[i]):'');
      const expr=`JSON.stringify([...document.querySelectorAll('.playerCameraScore')].map(e=>e.textContent))===${JSON.stringify(JSON.stringify(expected))}`;
      await wait(player,expr);
      for(const view of views){
        await wait(view,`JSON.stringify([...document.querySelectorAll('[data-player-id] .camera-caption > span')].map(e=>e.textContent))===${JSON.stringify(JSON.stringify(expected))}`);
        assert.equal(await view.evaluate('document.querySelectorAll("[data-player-id]").length'),4);
      }
      const ownRevealed=revealed.has('final 0');
      assert.equal(await player.evaluate('!!document.querySelector("#app .huge")'),ownRevealed,'own final score stays hidden until own place is announced');
      if(ownRevealed)assert.equal(await player.evaluate('document.querySelector("#app .huge").textContent'),String(scores[0]));
      for(let i=0;i<scores.length;i++)if(!revealed.has('final '+i))for(const page of [player,...views])assert.equal(await page.evaluate(`document.getElementById('app').textContent.includes(${JSON.stringify(String(scores[i]))})`),false,'unannounced score is absent from the visible result');
      // HOST still sees the complete ranking for conducting the ceremony.
      assert.equal(await hostPage.evaluate(`document.getElementById('app').textContent.includes('${scores[0]}')`),true);
    }
    for(let count=0;count<=4;count++){
      if(count){await hostPage.evaluate('document.getElementById("revealNextFinal").click();true',{userGesture:true});await wait(hostPage,'state.finalRevealCount==='+count);}
      for(const theme of ['halloween',null]){
        await hostPage.evaluate(`socket.timeout(5000).emitWithAck('setUiTheme',{code:state.code,uiTheme:${JSON.stringify(theme)}})`);
        for(const page of [player,...views])await wait(page,`(state.uiTheme||null)===${JSON.stringify(theme)}`);
        await inspect(count);
      }
    }
    // Seasonal ranking may contain names only and differ from this game's order.
    const season=[ranking[1],ranking[2],ranking[3],ranking[0]].map(p=>({name:p.name.toLocaleUpperCase('uk'),seasonPoints:100,wins:1,podiums:1}));
    for(let count=0;count<=4;count++){
      await server.ask({action:'fixture',code,fields:{seasonCeremonyActive:true,seasonRevealCount:count,seasonFinal:{name:'Season fixture',championshipRule:'season_points',leaderboard:season}}});
      await inspect(count,season);
    }
    await server.ask({action:'fixture',code,fields:{phase:'board',current:null,seasonCeremonyActive:false}});
    await wait(player,`JSON.stringify([...document.querySelectorAll('.playerCameraScore')].map(e=>e.textContent))===${JSON.stringify(JSON.stringify(scores.map(String)))}`);
    await server.ask({action:'fixture',code,fields:{phase:'final_result',finalResults:ranking,finalRevealCount:0,seasonCeremonyActive:false,seasonFinal:null}});
    await wait(player,'[...document.querySelectorAll(".playerCameraScore")].every(e=>e.textContent==="")');
    await hostPage.evaluate('socket.timeout(5000).emitWithAck("closeRoom",{code:state.code})');
    await wait(views[0],'document.getElementById("app").textContent.includes("ГРУ ЗАВЕРШЕНО")');
    const closed=await views[0].evaluate('({winner:!!document.querySelector("#app .winner"),app:document.getElementById("app").textContent,body:document.body.innerText})');
    assert.equal(closed.winner || /undefined|null/.test(closed.body),false,'closing before announcements never exposes unknown winners or null placeholders: '+JSON.stringify(closed));
    for(const page of pages)assert.deepEqual(page.errors,[]);
    console.log('PASS: actual Calculate result hides scores immediately; 0..4 official place reveals restore only announced scores in PLAYER, legacy HOST OBS and all four personal OBS, both themes; season name-only ranking resets visibility; HOST and scoring unchanged.');
  }finally{for(const page of pages)await page.close();browser?.stop();sockets.forEach(s=>s.disconnect());server.stop();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
