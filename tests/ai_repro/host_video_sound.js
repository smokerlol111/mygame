// Real HOST video sound measured with Web Audio in isolated Edge.
// Browser output is muted; this does not test physical speakers or OBS capture.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { io } = require('socket.io-client');
const { startServer, REPO_ROOT } = require('./lib/server');
const { startEdge } = require('./lib/edge');
const game = require('../../games/season3_streamers_vs_reality.json');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const report = {
    date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kiev' }).format(new Date()),
    sourceCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim(),
    gameId: game.id,
    scope: 'Isolated real Edge HOST; decoded audio signal via MediaElementAudioSourceNode. Browser output muted; physical speakers, system mixer and OBS capture not tested.',
    checks: [], passed: false,
  };
  const server = await startServer({ GAMES_INDEX_FILE: path.join(REPO_ROOT, 'games/index.json') });
  let browser, control, host;
  const until = async (expression, label) => {
    const end = Date.now() + 12000;
    while (!await host.evaluate(expression)) {
      assert.ok(Date.now() < end, label);
      await sleep(30);
    }
  };
  try {
    control = io(server.url, { transports: ['websocket'], reconnection: false });
    await new Promise((resolve, reject) => { control.once('connect', resolve); control.once('connect_error', reject); });
    const room = await control.timeout(5000).emitWithAck('createRoom', { hostToken: 'host-video-sound-test', gameId: game.id });
    assert.ok(room.ok, JSON.stringify(room));
    browser = await startEdge({ muteAudio: true });
    host = await browser.page(server.url + '/host', 1280, 900, {
      ready: 'typeof state !== "undefined" && state?.phase === "lobby"',
      session: { sgHostToken: room.hostToken, sgRoomCode: room.code },
    });
    const command = async (event, extra = {}) => {
      const payload = JSON.stringify({ code: room.code, ...extra });
      if (['revealAnswer', 'nextFromResult'].includes(event)) return host.evaluate(`socket.emit(${JSON.stringify(event)},${payload});true`);
      const result = await host.evaluate(`socket.timeout(5000).emitWithAck(${JSON.stringify(event)},${payload})`);
      assert.ok(result.ok, event + JSON.stringify(result));
    };
    const native = async expression => { await host.activate(); return host.evaluate(expression, { userGesture: true }); };
    await command('skipFirstTurnQuiz');
    await until('state.phase === "board"', 'board ready');
    // Sample the actual decoded output. Keep each analyser attached to its HOST node
    // across state renders, STOP and answer, detecting any lost audio connection.
    await native(`window.soundContext=new AudioContext();window.soundContext.resume();
      window.sampleSound=async(ms)=>{
        const e=document.querySelector('video.quizVideo'),a=window.soundAnalyser;
        const samples=new Float32Array(a.fftSize);let peak=0,energy=0,count=0,active=0;
        const start=e.currentTime,end=performance.now()+ms;
        while(performance.now()<end){
          a.getFloatTimeDomainData(samples);let sum=0;
          for(const x of samples){peak=Math.max(peak,Math.abs(x));sum+=x*x;}
          const rms=Math.sqrt(sum/samples.length);energy+=sum;count+=samples.length;if(rms>0.0001)active++;
          await new Promise(r=>setTimeout(r,20));
        }
        return {peak,rms:Math.sqrt(energy/count),activeSamples:active,start,time:e.currentTime,
          paused:e.paused,muted:e.muted,volume:e.volume,context:soundContext.state,
          decodedAudioBytes:e.webkitAudioDecodedByteCount,error:e.error?.message||null};
      };true`);
    for (let ri = 0; ri < game.rounds.length; ri++) {
      if (ri) { await command('nextRound'); await until('state.phase === "board" && state.round === ' + ri, 'next round'); }
      for (let ci = 0; ci < game.rounds[ri].categories.length; ci++) {
        const category = game.rounds[ri].categories[ci];
        for (let qi = 0; qi < category.questions.length; qi++) {
          const q = category.questions[qi];
          if (q.type !== 'video') continue;
          const check = { round: ri + 1, category: category.name, value: q.value, media: q.media, pauseAt: q.pauseAt };
          report.checks.push(check);
          await command('chooseTile', { ci, qi });
          await until(`state.current?.media===${JSON.stringify(q.media)} && !!document.querySelector('video.quizVideo')`, 'video selected');
          await until('document.querySelector("video.quizVideo").readyState>=2', 'video data loaded');
          check.initial = await host.evaluate(`(()=>{const e=document.querySelector('video.quizVideo');return {muted:e.muted,volume:e.volume,duration:e.duration};})()`);
          assert.equal(check.initial.muted, false, 'HOST video must start unmuted');
          assert.ok(check.initial.volume > 0, 'HOST video must have nonzero volume');
          await native(`(()=>{const e=document.querySelector('video.quizVideo');window.soundVideo=e;
            window.soundAnalyser=soundContext.createAnalyser();soundAnalyser.fftSize=2048;
            window.soundSource=soundContext.createMediaElementSource(e);soundSource.connect(soundAnalyser);soundAnalyser.connect(soundContext.destination);
            return soundContext.resume().then(()=>e.play());})()`);
          check.beforeStop = await host.evaluate(`sampleSound(${q.pauseAt * 1000 + 650})`);
          assert.equal(check.beforeStop.context, 'running', 'audio context running');
          assert.ok(check.beforeStop.activeSamples > 0, 'non-silent sound before STOP: ' + q.media);
          assert.ok(check.beforeStop.decodedAudioBytes > 0, 'audio stream decoded');
          assert.ok(check.beforeStop.paused && Math.abs(check.beforeStop.time - q.pauseAt) < 0.3, 'automatic STOP');
          check.stopped = await host.evaluate('sampleSound(350)');
          assert.equal(check.stopped.peak, 0, 'no audio after STOP settles');
          await command('revealAnswer');
          await until('state.phase === "result" && !document.querySelector("video.quizVideo").paused', 'answer resumes video');
          check.afterAnswer = await host.evaluate('sampleSound(1500)');
          assert.ok(check.afterAnswer.activeSamples > 0, 'sound resumes after answer');
          assert.ok(await host.evaluate('soundVideo===document.querySelector("video.quizVideo")'), 'same sound source after answer');
          await native('soundVideo.pause();true');
          await sleep(150);
          check.manualPause = await host.evaluate('sampleSound(300)');
          assert.equal(check.manualPause.peak, 0, 'manual pause silences video');
          await native('soundVideo.play()');
          check.manualResume = await host.evaluate('sampleSound(1000)');
          assert.ok(check.manualResume.activeSamples > 0, 'manual resume restores sound');
          await host.evaluate(`(async()=>{for(let i=0;i<50;i++){
            const s=JSON.parse(JSON.stringify(state));s.players.forEach(p=>{p.networkRttMs=30+i;});await socket.listeners('state')[0](s);
          }return true;})()`);
          check.afterUpdates = await host.evaluate('sampleSound(700)');
          assert.ok(check.afterUpdates.activeSamples > 0, 'sound survives 50 state updates');
          await native(`(async()=>{soundVideo.pause();soundVideo.currentTime=0.2;
            await new Promise(r=>soundVideo.addEventListener('seeked',r,{once:true}));await soundVideo.play();return true;})()`);
          check.afterSeek = await host.evaluate('sampleSound(1200)');
          assert.ok(check.afterSeek.activeSamples > 0, 'sound survives seek');
          await command('nextFromResult');
          await until('state.phase === "board"', 'back to board');
          await sleep(150);
          check.afterBoard = await host.evaluate(`(async()=>{const a=new Float32Array(soundAnalyser.fftSize);let peak=0;
            for(let i=0;i<10;i++){soundAnalyser.getFloatTimeDomainData(a);for(const x of a)peak=Math.max(peak,Math.abs(x));await new Promise(r=>setTimeout(r,20));}
            return {peak,paused:soundVideo.paused,connected:soundVideo.isConnected};})()`);
          assert.equal(check.afterBoard.peak, 0, 'no lingering video sound on board');
          assert.equal(check.afterBoard.connected, false, 'video removed on board');
          await host.evaluate('soundSource.disconnect();soundAnalyser.disconnect();true');
          check.passed = true;
          console.log('PASS ' + q.media + ': sound before STOP / after answer / pause-resume / 50 updates / seek / board cleanup');
        }
      }
    }
    assert.equal(report.checks.length, 3, 'all three active-game videos tested');
    assert.deepEqual(host.errors, [], 'no browser exceptions');
    report.passed = true;
    console.log('PASS: all 3 HOST video audio tracks; physical speakers and OBS capture not tested.');
  } catch (error) {
    report.error = error.stack;
    throw error;
  } finally {
    if (process.argv.includes('--report')) {
      const dir = path.join(REPO_ROOT, 'archive/audits/host-video-sound-' + report.date);
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, 'run-' + Date.now() + '.json');
      fs.writeFileSync(file, JSON.stringify(report, null, 2) + '\n');
      console.log('Report: ' + file);
    }
    await host?.close().catch(() => {});
    browser?.stop(); control?.disconnect(); server.stop();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
