// Native media + actual HOST commands; isolated data, no webcams or live room.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { io } = require('socket.io-client');
const { startFixture } = require('./lib/player-obs-fixture');
const { startEdge } = require('./lib/edge');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const server = await startFixture(), sockets = [], pages = [], findings = [];
  let browser;
  const out = path.resolve('output/obs-media-audit'); fs.mkdirSync(out, { recursive: true });
  const check = (label, value, details) => {
    if (!value) { findings.push({ label, details }); console.log('FINDING ' + label + ': ' + JSON.stringify(details)); }
  };
  const connect = async () => {
    const socket = io(server.url, { transports: ['websocket'], reconnection: false }); sockets.push(socket);
    await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); });
    return socket;
  };
  const ok = async (socket, event, payload) => {
    const result = await socket.timeout(5000).emitWithAck(event, payload);
    assert.equal(result.ok, true, event + ': ' + result.error); return result;
  };
  const wait = async (page, expression) => {
    const deadline = Date.now() + 7000;
    while (!await page.evaluate(expression)) {
      if(Date.now()>=deadline){const media=await page.evaluate('(()=>{const a=document.querySelector("audio.quizAudio");return a?{src:a.getAttribute("src"),ready:a.readyState,network:a.networkState,error:a.error?.message,preload:a.preload,html:a.outerHTML}:null})()');throw new Error(expression+': '+JSON.stringify(media));} await sleep(20);
    }
  };
  const settle = async page => { await page.activate(); return page.evaluate('(async()=>{await document.fonts.ready;await Promise.allSettled([...document.images].map(i=>i.decode()));await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));return true})()'); };
  try {
    const host = await connect(), { code } = await ok(host, 'createRoom', {
      hostKey: 'player-obs-test-host', hostToken: 'obs-media-test-host', gameId: 'general-knowledge',
    });
    const players = [];
    for (let i = 0; i < 4; i++) {
      const socket = await connect(), joined = await ok(socket, 'joinPlayer', { code, name: 'Media ' + i });
      const config = await ok(socket, 'playerObsStreaming', { code, streaming: true });
      players.push({ socket, ...joined, config });
    }
    const hostConfig = await ok(host, 'cameraSubscribe', { code, role: 'host' });
    browser = await startEdge({ muteAudio: true, hostResolverRules: 'MAP vdo.ninja ~NOTFOUND' });
    for (const [i, route] of [hostConfig.obsPath, ...players.map(p => p.config.path)].entries()) {
      const page = await browser.page(server.url + route, i === 1 ? 1073 : 1920, i === 1 ? 600 : 1080, {
        ready: 'document.readyState === "complete" && typeof state !== "undefined" && state?.phase === "lobby"',
      });
      pages.push(page);
      const evaluate=page.evaluate;page.evaluate=async(expression,options)=>{try{return await evaluate(expression,options);}catch(error){throw new Error('screen '+i+' '+expression.slice(0,140)+': '+error.message);}};
      console.log('READY screen '+i);
    }
    const fixture = fields => server.ask({ action: 'fixture', code, fields });
    console.log('STAGE board transitions after first-turn/numeric');
    const boardGeometry='(()=>{const grid=app.querySelector(".grid");return {grid:grid.getBoundingClientRect().toJSON(),cells:[...grid.children].map(el=>el.getBoundingClientRect().toJSON()),wrapped:!!app.querySelector(":scope > .obsFitContent"),frames:[...document.querySelectorAll(".obs-player-camera,.halloween-camera,.cameraSafe")].map(el=>el.getBoundingClientRect().toJSON())}})()';
    for(const uiTheme of [null,'halloween']) {
      await fixture({phase:'board',current:null,uiTheme,turnPlayerId:players[0].playerId,firstTurnQuiz:null,numericChallenge:null});
      const baselines=[];
      for(const page of pages) {await wait(page,'state.phase==="board" && !!app.querySelector(".grid")');await settle(page);baselines.push(await page.evaluate(boardGeometry));}
      for(const step of [
        {phase:'first_turn_quiz',firstTurnQuiz:{question:'Скільки?',timerStatus:'ready',remainingMs:30000,submittedPlayerIds:[]}},
        {phase:'first_turn_result',firstTurnQuiz:{question:'Скільки?',results:[]}},
        {phase:'numeric_question',numericChallenge:{question:'Назвіть число.',remainingMs:30000,value:300,submittedPlayerIds:[]}},
        {phase:'numeric_result',numericChallenge:{correctAnswer:10,value:300,revealCount:0,results:[]}},
      ]) {
        await fixture(step);
        for(const page of pages) {await wait(page,`state.phase===${JSON.stringify(step.phase)}`);await settle(page);}
        await fixture({phase:'board',current:null});
        for(const [i,page] of pages.entries()) {
          await wait(page,'state.phase==="board" && !!app.querySelector(".grid")');await settle(page);
          const geometry=await page.evaluate(boardGeometry);
          assert.equal(geometry.wrapped,false,`${i}/${uiTheme}/${step.phase}: board has no timer fitting wrapper`);
          assert.deepEqual(geometry,baselines[i],`${i}/${uiTheme}/${step.phase}: all board rows and camera frames keep their coordinates`);
        }
      }
    }
    await fixture({uiTheme:null});
    const base = { type: 'normal', ci: 0, qi: 0, value: 300, q: 'Назвіть фільм за підказкою.', a: 'Тестова відповідь.' };
    await fixture({ phase: 'duel_choose', turnPlayerId: players[0].playerId, duelPlayers: [players[0].playerId], current: { ...base, type: 'duel' } });
    await ok(host, 'selectDuelOpponent', { code, playerId: players[1].playerId });
    console.log('STAGE duel');
    for (const page of pages) {
      await fixture({ phase: 'duel_question', buzzer: null, revealAnswer: false });
      await wait(page, 'state.phase === "duel_question" && !!document.querySelector(".duelStage")'); await settle(page);
      for (const phase of ['duel_question', 'buzz', 'answering', 'result']) {
        await fixture({ phase, buzzer: phase === 'answering' ? players[1].playerId : null, revealAnswer: phase === 'result' });
        await wait(page, `state.phase === ${JSON.stringify(phase)}`); await settle(page);
        for (let n = 0; n < 10; n++) await page.evaluate('QuizTheme.renderOBS(state,document.getElementById("app"));true');
        const metrics = await page.evaluate('(()=>{const q=document.querySelector(".question"),r=document.createRange();r.selectNodeContents(q);return {height:r.getBoundingClientRect().height,width:r.getBoundingClientRect().width,scale:q.closest(".obsFitContent").style.transform}})()');
        check('duel text stays readable', metrics.height >= 16 && metrics.width >= 100, { phase, metrics });
        check('personal outline belongs only to camera cards',await page.evaluate('!document.querySelector(".duelFighter.playerObsSelf")'));
      }
    }

    const photo = '/media/cinema_r1_malyovani_emotsii_300_hotaru_ice.jpg';
    console.log('STAGE image');
    await fixture({ phase: 'question', current: { ...base, questionType: 'imageReveal', image: photo, revealStage: 0, revealValues: [300] }, revealAnswer: false });
    for (const page of pages) {
      await wait(page, '!!document.querySelector(".imageRevealImg")'); await settle(page);
      await page.evaluate('window.auditImage=document.querySelector(".imageRevealImg");window.auditQuestion=document.querySelector(".question");true');
      page.auditRequestStart = page.requests.length;
    }
    for (let i = 0; i < 12; i++) await ok(host, 'adjustScore', { code, playerId: players[0].playerId, amount: 1 });
    await sleep(100);
    for (const [i, page] of pages.entries()) {
      check('score updates retain image node', await page.evaluate('document.querySelector(".imageRevealImg")===auditImage'), { screen: i });
      check('score updates retain question node', await page.evaluate('document.querySelector(".question")===auditQuestion'), { screen: i });
      check('unchanged image has no repeated request', !page.requests.slice(page.auditRequestStart).some(r => r.url.endsWith(photo)), { screen: i });
    }
    for(const p of players)await ok(p.socket,'reportNetworkStats',{code,rttMs:20,jitterMs:1,samples:5});
    const opened=await ok(host,'openBuzz',{code});await sleep(Math.max(0,opened.opensAt-Date.now())+25);
    await ok(players[0].socket,'buzz',{code,pressedAtServerTime:Date.now()});
    for(const page of pages)await wait(page,'state.phase === "answering"');
    await ok(host,'judge',{code,correct:false});
    for(const page of pages)await wait(page,'state.phase === "buzz"');
    host.emit('revealAnswer',{code});for(const page of pages)await wait(page,'state.phase === "result"');
    for(const page of pages){await settle(page);check('reopened answer stays inside its panel',await page.evaluate('(()=>{const p=document.querySelector(".obsSegmentAnswer"),a=p.querySelector(".answer"),b=p.getBoundingClientRect(),r=a.getBoundingClientRect();return r.top>=b.top-1&&r.bottom<=b.bottom+1})()'));}
    for(const page of pages)check('BUZZ/judge/reveal retain question image',await page.evaluate('document.querySelector(".imageRevealImg")===auditImage'));
    await ok(host,'togglePause',{code});
    for(const page of pages){await wait(page,'state.phase === "paused" && !!document.querySelector(".obsPauseOverlay")');check('technical pause keeps image attached',await page.evaluate('auditImage.isConnected && document.querySelector(".imageRevealImg")===auditImage'));}
    await ok(host,'togglePause',{code});
    for(const page of pages){await wait(page,'state.phase === "result" && !document.querySelector(".obsPauseOverlay")');check('resume retains image',await page.evaluate('document.querySelector(".imageRevealImg")===auditImage'));}
    for(const theme of ['halloween',null]){
      await ok(host,'setUiTheme',{code,uiTheme:theme});
      for(const page of pages){await wait(page,theme?'document.body.dataset.uiTheme === "halloween"':'!document.body.dataset.uiTheme');await settle(page);check('theme change retains image',await page.evaluate('document.querySelector(".imageRevealImg")===auditImage'));}
    }

    const audio = '/media/cinema_r1_malyovani_emotsii_400_bad.mp3';
    console.log('STAGE audio');
    await fixture({ phase: 'question', current: { ...base, questionType: 'audio', media: audio, audioTime: 0, audioPlaying: false, audioUpdatedAt: Date.now() } });
    for (const [i, page] of pages.entries()) {
      await page.activate();
      await wait(page, '!!document.querySelector("audio.quizAudio") && document.querySelector("audio.quizAudio").readyState>=1'); await settle(page);
      const track = await page.evaluate('(()=>{const e=document.querySelector(".obsAudioTrack"),a=document.querySelector("audio.quizAudio"),r=(e||a).getBoundingClientRect();return {custom:!!e,width:r.width,height:r.height,controls:a.controls}})()');
      check('audio has a visible read-only timeline', track.custom && track.height >= 35 && track.width >= 150 && !track.controls, { screen: i, track });
      await page.evaluate('window.auditAudio=document.querySelector("audio.quizAudio");window.auditCounts={load:0,emptied:0,play:0,pause:0};for(const n of ["loadstart","emptied","play","pause"])auditAudio.addEventListener(n,()=>{auditCounts[n==="loadstart"?"load":n]++});true');
    }
    for (const page of pages) await page.evaluate('(async()=>{const a=document.querySelector("audio.quizAudio");a.muted=true;await a.play();a.pause();a.muted=false;return true})()', { userGesture: true });
    await ok(host, 'hostAudioControl', { code, action: 'play', time: 0.5 });
    for (const page of pages) await wait(page, '!auditAudio.paused && auditAudio.currentTime>=0.5');
    for (const page of pages) await page.evaluate('auditCounts={load:0,emptied:0,play:0,pause:0};true');
    for (let i = 0; i < 12; i++) await ok(host, 'adjustScore', { code, playerId: players[0].playerId, amount: 1 });
    await sleep(150);
    for (const [i, page] of pages.entries()) {
      const state = await page.evaluate('({same:document.querySelector("audio.quizAudio")===auditAudio,playing:!auditAudio.paused,counts:auditCounts})');
      check('score updates keep audio attached and playing', state.same && state.playing && state.counts.load === 0 && state.counts.emptied === 0 && state.counts.pause === 0, { screen: i, state });
    }
    await ok(host, 'hostAudioControl', { code, action: 'pause', time: 1.5 });
    for (const page of pages) await wait(page, 'auditAudio.paused');
    await ok(host, 'hostAudioControl', { code, action: 'seek', time: 3 });
    for (const page of pages) await wait(page, 'Math.abs(auditAudio.currentTime-3)<0.2');
    await pages[1].evaluate('socket.disconnect();true');
    await ok(host,'hostAudioControl',{code,action:'seek',time:4});
    await pages[1].evaluate('socket.connect();true');
    await wait(pages[1],'window.PlayerOBS.authorized && Math.abs(auditAudio.currentTime-4)<0.2');
    check('reconnect catches missed commands without replacing audio',await pages[1].evaluate('document.querySelector("audio.quizAudio")===auditAudio'));
    await pages[1].screenshot(path.join(out, 'personal-audio.png'));
    console.log('STAGE Audio Reveal');
    const reveal=require('../../games/halloween_special_2026.json').rounds.flatMap(r=>r.categories.flatMap(c=>c.questions)).find(q=>q.type==='audioReveal');
    await fixture({phase:'buzz',current:{...base,ci:1,qi:0,questionType:'audioReveal',media:reveal.media,revealValues:reveal.revealValues,revealSeconds:reveal.revealSeconds,revealStage:0,value:reveal.revealValues[0],audioTime:0,audioPlaying:false,audioUpdatedAt:Date.now()}});
    for(const page of pages){await page.activate();await wait(page,'state.current?.questionType === "audioReveal" && document.querySelector("audio.quizAudio")?.readyState>=1');await page.evaluate('window.revealAudio=document.querySelector("audio.quizAudio");true');}
    for(const page of pages)await page.evaluate('Object.defineProperty(revealAudio,"readyState",{configurable:true,get:()=>0});window.stalePlayCalls=0;window.originalRevealPlay=revealAudio.play;revealAudio.play=function(){stalePlayCalls++;return originalRevealPlay.call(this)};true');
    await ok(host,'hostAudioControl',{code,action:'play',time:0.5});await sleep(30);
    await ok(host,'revealAudioStep',{code});
    for(const page of pages){await wait(page,'state.current.revealStage===1');await page.evaluate('delete revealAudio.readyState;revealAudio.dispatchEvent(new Event("loadedmetadata"));true');check('late metadata cannot replay an older fragment',await page.evaluate('stalePlayCalls===0 && revealAudio.paused && revealAudio.currentTime<0.15'));}
    for(let stage=2;stage<reveal.revealValues.length;stage++){
      await ok(host,'revealAudioStep',{code});
      for(const page of pages){await wait(page,`state.current.revealStage === ${stage}`);check('Audio Reveal stages keep the decoded audio',await page.evaluate('document.querySelector("audio.quizAudio")===revealAudio && revealAudio.paused && revealAudio.currentTime<0.15'));}
    }
    const afterPrevious=Number(reveal.revealSeconds.at(-2))+0.3;
    await ok(host,'hostAudioControl',{code,action:'play',time:afterPrevious});
    for(const page of pages)await wait(page,`!revealAudio.paused && revealAudio.currentTime>=${afterPrevious}`);
    check('last Audio Reveal fragment uses the full recording',await pages[1].evaluate('Number(revealAudio.dataset.clipSeconds)===0'));
    await ok(host,'hostAudioControl',{code,action:'pause',time:afterPrevious+0.2});

    console.log('STAGE video STOP');
    const stop=require('../../games/sami_naprosylysia.json').rounds.flatMap(r=>r.categories.flatMap(c=>c.questions)).filter(q=>q.type==='video'&&(q.pauseAt||q.stopAt)).at(-1);
    const stopAt=Number(stop.pauseAt||stop.stopAt);
    await fixture({phase:'question',revealAnswer:false,current:{...base,ci:2,qi:0,questionType:'video',media:stop.media,pauseAt:stopAt,videoTime:0,videoPlaying:false,videoUpdatedAt:Date.now()}});
    for(const page of pages){await page.activate();await wait(page,'state.current?.questionType === "video" && document.querySelector("video.quizVideo")?.readyState>=1');check('obsolete audio is stopped and released',await page.evaluate('!revealAudio.isConnected && revealAudio.paused && !revealAudio.getAttribute("src")'));await page.evaluate('window.auditVideo=document.querySelector("video.quizVideo");true');}
    await ok(host,'hostVideoControl',{code,action:'play',time:0.1});
    for(const page of pages)await wait(page,'!auditVideo.paused');
    for(const theme of ['halloween',null]){
      await ok(host,'setUiTheme',{code,uiTheme:theme});
      for(const page of pages){await wait(page,theme?'document.body.dataset.uiTheme === "halloween"':'!document.body.dataset.uiTheme');await settle(page);check('theme changes keep video attached and playing',await page.evaluate('document.querySelector("video.quizVideo")===auditVideo && !auditVideo.paused'));}
    }
    await ok(host,'hostVideoControl',{code,action:'play',time:Math.max(0,stopAt-0.2)});
    for(const page of pages)await wait(page,`auditVideo.paused && Math.abs(auditVideo.currentTime-${stopAt})<0.15`);
    for(let i=0;i<5;i++)await ok(host,'adjustScore',{code,playerId:players[0].playerId,amount:1});
    for(const page of pages)check('video STOP survives service updates',await page.evaluate('document.querySelector("video.quizVideo")===auditVideo && auditVideo.paused'));
    host.emit('revealAnswer',{code});for(const page of pages)await wait(page,'state.phase === "result"');
    await ok(host,'hostVideoControl',{code,action:'play',time:stopAt+0.2});
    for(const page of pages)await wait(page,`!auditVideo.paused && auditVideo.currentTime>${stopAt}`);
    host.emit('nextFromResult',{code});for(const page of pages){await wait(page,'state.phase === "board"');check('board transition releases video',await page.evaluate('!auditVideo.isConnected && auditVideo.paused && !auditVideo.getAttribute("src")'));}
    await fixture({ phase: 'duel_question', current: { ...base, type: 'duel' }, duelPlayers: players.slice(0, 2).map(p => p.playerId) });
    await wait(pages[1], 'state.phase === "duel_question"'); await settle(pages[1]);
    await pages[1].screenshot(path.join(out, 'personal-duel.png'));
    for(const [i,page]of pages.entries())check('one metadata request per OBS',page.requests.filter(r=>/\/games\/[^/]+\.json/.test(r.url)).length===1,{screen:i});
    fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({ screens: 5, findings }, null, 2) + '\n');
    console.log(JSON.stringify({ screens: 5, findings }, null, 2));
    assert.equal(findings.length, 0, 'OBS media lifecycle regressions');
    assert.ok(pages.every(p => p.errors.length === 0), 'no browser exceptions');
    console.log('PASS: HOST + four personal OBS: readable duel, image/question identity, audio timeline and native HOST play/pause/seek without media reload');
  } finally {
    for (const page of pages) await page.close().catch(() => {});
    browser?.stop(); for (const socket of sockets) socket.disconnect(); server.stop();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
