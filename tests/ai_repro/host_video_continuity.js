// Compare HOST audio continuity with original decoded PCM, using an audio-thread
// AudioWorklet rather than occasional main-thread analyser samples.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { io } = require('socket.io-client');
const { startServer, REPO_ROOT } = require('./lib/server');
const { startEdge } = require('./lib/edge');
const game = require('../../games/season3_streamers_vs_reality.json');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const nativeOutput = process.argv.includes('--windows-output');
if (nativeOutput && !process.argv.includes('--audible')) {
  console.error('This mode plays sound independently of the real game. Use --windows-output --audible only for an explicitly agreed audible test.');
  process.exit(2);
}

// Serialized into the test page; all changes here are diagnostic-only.
async function installProbe() {
  window.continuityContext = new AudioContext();
  const processor = `class ContinuityProbe extends AudioWorkletProcessor {
    constructor(){super();this.sum=0;this.count=0;}
    process(inputs,outputs){
      const input=inputs[0],output=outputs[0];
      for(let c=0;c<output.length;c++) output[c].set(input[c]||new Float32Array(output[c].length));
      const data=input[0];if(data)for(const x of data){this.sum+=x*x;this.count++;}
      if(this.count>=1024){this.port.postMessage({audioTime:currentTime,rms:Math.sqrt(this.sum/this.count)});this.sum=0;this.count=0;}
      return true;
    }
  }registerProcessor('continuity-probe',ContinuityProbe);`;
  const moduleUrl = URL.createObjectURL(new Blob([processor], { type: 'text/javascript' }));
  await continuityContext.audioWorklet.addModule(moduleUrl);
  URL.revokeObjectURL(moduleUrl);
  window.runContinuity = async (element, stress, nativeOutput = false) => {
    // Decode the source independently to identify silence already in the file.
    const pcm = await continuityContext.decodeAudioData(await (await fetch(element.src)).arrayBuffer());
    const channel = pcm.getChannelData(0), rate = pcm.sampleRate;
    const originalRms = time => {
      const start = Math.max(0, Math.floor((time - 0.025) * rate));
      const end = Math.min(channel.length, Math.ceil((time + 0.025) * rate));
      let sum = 0; for (let i = start; i < end; i++) sum += channel[i] * channel[i];
      return Math.sqrt(sum / Math.max(1, end - start));
    };
    const source = nativeOutput ? null : continuityContext.createMediaElementSource(element);
    const probe = nativeOutput ? null : new AudioWorkletNode(continuityContext, 'continuity-probe');
    if (source) source.connect(probe).connect(continuityContext.destination);
    const bins = [], events = [];
    const types = ['waiting', 'stalled', 'pause', 'playing', 'seeking', 'seeked', 'emptied', 'error'];
    const receive = event => events.push({ event: event.type, time: element.currentTime, wall: performance.now() });
    types.forEach(type => element.addEventListener(type, receive));
    if (probe) probe.port.onmessage = ({ data }) => {
      const time = element.currentTime;
      // End/start padding avoids counting decoder priming and natural completion.
      if (!element.paused && time > 0.35 && time < element.duration - 0.35)
        bins.push({ time, rms: data.rms, originalRms: originalRms(time), audioTime: data.audioTime });
    };
    const nativeSamples = nativeOutput ? setInterval(() => {
      const time = element.currentTime;
      if (!element.paused && time > 0.35 && time < element.duration - 0.35)
        bins.push({ utcMs: Date.now(), time, originalRms: originalRms(time), readyState: element.readyState });
    }, 20) : null;
    let updates = 0, renders = 0;
    const originalRender = window.render;
    // render is a top-level function binding in HOST; count real full renders.
    if (stress) window.render = function () { renders++; return originalRender(); };
    const timer = stress ? setInterval(() => {
      const snapshot = JSON.parse(JSON.stringify(state));
      snapshot.players.forEach(p => { p.networkRttMs = 30 + updates; p.syncReady = !!(updates % 2); });
      // Every fifth update changes visible scores, exercising the full render.
      if (updates % 5 === 0) snapshot.players[0].score += 1;
      socket.listeners('state')[0](snapshot);
      socket.listeners('voiceSpeaking')[0]({ code, playerIds: updates % 2 ? [state.players[0].id] : [] });
      updates++;
    }, 100) : null;
    await continuityContext.resume();
    const start = performance.now();
    try {
      await element.play();
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Video did not finish')), (element.duration + 12) * 1000);
        element.addEventListener('ended', () => { clearTimeout(timeout); resolve(); }, { once: true });
      });
      await new Promise(r => setTimeout(r, 150));
      // Consecutive near-zero output bins with non-silent source are candidates.
      // Keep all bins in the report so timings/thresholds can be inspected.
      const gaps = [];
      for (const bin of bins) {
        if (bin.rms < 0.00001 && bin.originalRms > 0.002) {
          const previous = gaps[gaps.length - 1];
          if (previous && bin.audioTime - previous.endAudio < 0.035) {
            previous.end = bin.time; previous.endAudio = bin.audioTime; previous.bins++;
          } else gaps.push({ start: bin.time, end: bin.time, startAudio: bin.audioTime, endAudio: bin.audioTime, bins: 1 });
        }
      }
      return { duration: element.duration, wallSeconds: (performance.now() - start) / 1000,
        decodedPcm: { sampleRate: rate, channels: pcm.numberOfChannels, duration: pcm.duration },
        updates, renders, bins, gaps: gaps.filter(g => g.bins >= 3), events,
        decodedAudioBytes: element.webkitAudioDecodedByteCount,
        sameHostNode: !stress || element === document.querySelector('video.quizVideo'),
        error: element.error?.message || null };
    } finally {
      clearInterval(timer);
      clearInterval(nativeSamples);
      if (stress) window.render = originalRender;
      types.forEach(type => element.removeEventListener(type, receive));
      source?.disconnect(); probe?.disconnect(); if (probe) probe.port.onmessage = null;
    }
  };
}

async function main() {
  const report = {
    date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kiev' }).format(new Date()),
    sourceCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim(),
    scope: nativeOutput
      ? 'Audible native HOST output, original PCM timing reference and read-only Windows endpoint peak meters; no MediaElementAudioSourceNode routing. Endpoint meters include all apps and do not isolate this browser; physical headphone listening requires user observation.'
      : 'Full native playback, original PCM reference, AudioWorklet bins; standalone vs HOST with 10 updates/sec and 2 full renders/sec. Muted browser output; physical output/OBS not tested.',
    checks: [], passed: false,
  };
  const server = await startServer({ GAMES_INDEX_FILE: path.join(REPO_ROOT, 'games/index.json') });
  let browser, host, baseline, control, player;
  const connect = async () => {
    const socket = io(server.url, { transports: ['websocket'], reconnection: false });
    await new Promise((r, j) => { socket.once('connect', r); socket.once('connect_error', j); });
    return socket;
  };
  const until = async (page, expression, label, timeout = 12000) => {
    const end = Date.now() + timeout;
    while (!await page.evaluate(expression)) { assert.ok(Date.now() < end, label); await sleep(100); }
  };
  try {
    control = await connect();
    const room = await control.timeout(5000).emitWithAck('createRoom', { hostToken: 'video-continuity', gameId: game.id });
    assert.ok(room.ok);
    player = await connect();
    const joined = await player.timeout(5000).emitWithAck('joinPlayer', { code: room.code, name: 'Continuity test' });
    assert.ok(joined.ok);
    browser = await startEdge({ muteAudio: !nativeOutput });
    host = await browser.page(server.url + '/host', 1280, 900, {
      session: { sgHostToken: room.hostToken, sgRoomCode: room.code }, ready: 'typeof state!=="undefined" && state?.phase==="lobby"',
    });
    baseline = await browser.page(server.url + '/health', 1280, 900, { ready: 'document.readyState==="complete"' });
    for (const page of [host, baseline]) await page.evaluate(`(${installProbe.toString()})().then(()=>true)`, { userGesture: true });
    const command = async (event, extra = {}) => {
      const payload = JSON.stringify({ code: room.code, ...extra });
      if (['revealAnswer', 'nextFromResult'].includes(event)) return host.evaluate(`socket.emit(${JSON.stringify(event)},${payload});true`);
      const result = await host.evaluate(`socket.timeout(5000).emitWithAck(${JSON.stringify(event)},${payload})`);
      assert.ok(result.ok, event + JSON.stringify(result));
    };
    await command('skipFirstTurnQuiz'); await until(host, 'state.phase==="board"', 'board');
    for (let ri = 0; ri < game.rounds.length; ri++) {
      if (ri) { await command('nextRound'); await until(host, 'state.phase==="board" && state.round===' + ri, 'round'); }
      for (let ci = 0; ci < game.rounds[ri].categories.length; ci++) {
        const category = game.rounds[ri].categories[ci];
        for (let qi = 0; qi < category.questions.length; qi++) {
          const q = category.questions[qi]; if (q.type !== 'video') continue;
          if (nativeOutput && !q.media.includes('weather')) continue;
          const check = { media: q.media, category: category.name, value: q.value }; report.checks.push(check);
          await host.activate();
          await command('chooseTile', { ci, qi });
          await until(host, `state.current?.media===${JSON.stringify(q.media)} && !!document.querySelector('video.quizVideo')`, 'selected');
          await until(host, 'document.querySelector("video.quizVideo").readyState>=2', 'question video loaded');
          // Reveal first to intentionally allow full, uninterrupted playback beyond STOP.
          await command('revealAnswer'); await until(host, 'state.phase==="result"', 'result');
          await host.evaluate(`(()=>{const e=document.querySelector('video.quizVideo');e.pause();e.currentTime=0;return true;})()`);
          // Chromium may keep an exact-zero seek pending while paused; play below
          // completes it. Only require metadata here, not a completed seek.
          await until(host, 'document.querySelector("video.quizVideo").readyState>=1', 'HOST metadata');
          await baseline.evaluate(`(()=>{window.referenceVideo=document.createElement('video');referenceVideo.src=${JSON.stringify(q.media)};referenceVideo.preload='auto';document.body.append(referenceVideo);return true;})()`);
          await baseline.activate();
          await until(baseline, 'referenceVideo.readyState>=2', 'baseline loaded');
          const passes = nativeOutput ? [[host, 'document.querySelector("video.quizVideo"),true,true']] : [[baseline, 'referenceVideo,false'], [host, 'document.querySelector("video.quizVideo"),true']];
          for (const [page, expression] of passes) {
            const label = page === host ? 'HOST stress' : 'standalone';
            let meterProcess, meterFile;
            if (nativeOutput) {
              meterFile = path.join(REPO_ROOT, 'archive/audits/host-video-sound-' + report.date, 'windows-meters-' + Date.now() + '.json');
              const { spawn } = require('node:child_process');
              meterProcess = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'windows_audio_probe.ps1'), '-Seconds', '42', '-OutputFile', meterFile], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
              meterProcess.diagnosticOutput = '';
              for (const stream of [meterProcess.stdout, meterProcess.stderr]) stream.on('data', data => { meterProcess.diagnosticOutput += data; });
              meterProcess.completion = new Promise((resolve, reject) => { meterProcess.once('exit', code => code === 0 ? resolve() : reject(new Error(meterProcess.diagnosticOutput))); meterProcess.once('error', reject); });
              await sleep(1500);
            }
            await page.activate();
            await page.evaluate(`window.continuityResult=null;window.continuityError=null;
              runContinuity(${expression}).then(r=>continuityResult=r).catch(e=>continuityError=e.stack);true`, { userGesture: true });
            await until(page, 'continuityResult!==null || continuityError!==null', label + ' finishes', 60000);
            const error = await page.evaluate('continuityError'); assert.equal(error, null, label + ': ' + error);
            const result = await page.evaluate('continuityResult');
            check[page === host ? 'host' : 'baseline'] = result;
            if (meterProcess) {
              await meterProcess.completion;
              check.meterFile = path.relative(REPO_ROOT, meterFile);
              const meters = JSON.parse(fs.readFileSync(meterFile, 'utf8'));
              check.outputMeters = meters.endpoints.map((endpoint, index) => {
                const samples = meters.samples.filter(s => s.utcMs >= result.bins[0].utcMs && s.utcMs <= result.bins[result.bins.length - 1].utcMs + 500);
                const peaks = samples.map(s => s.peaks[index]);
                return { name: endpoint.name, defaultRoles: endpoint.defaultRoles, sampleRate: endpoint.sampleRate,
                  maxPeak: Math.max(...peaks), activeSamples: peaks.filter(p => p > 0.0001).length, samples: peaks.length };
              });
              console.log('Windows output meters: ' + JSON.stringify(check.outputMeters.filter(e => e.activeSamples > 0 || e.defaultRoles.length > 0)));
              assert.ok(check.outputMeters.some(e => e.defaultRoles.includes('multimedia') && e.activeSamples > 0), 'Windows default output has signal during the test (not per-app isolation)');
            }
            console.log(`${q.media} ${label}: ${result.bins.length} ${nativeOutput ? 'timing' : 'audio'} bins, ${nativeOutput ? 'endpoint meters recorded' : result.gaps.length + ' gaps >=~70ms'}, ${result.renders} renders, events=${result.events.map(e => e.event).join(',')}`);
          }
          assert.ok(check.host.bins.length > 100, 'enough audio-thread observations');
          assert.ok(check.host.renders > 10, 'full HOST renders exercised');
          assert.ok(check.host.sameHostNode, 'HOST preserves original media node');
          assert.equal(check.host.error, null);
          check.passed = check.host.gaps.length === 0;
          await command('nextFromResult'); await until(host, 'state.phase==="board"', 'back to board');
          await baseline.evaluate('referenceVideo.remove();true');
        }
      }
    }
    assert.equal(report.checks.length, nativeOutput ? 1 : 3);
    assert.deepEqual(host.errors, []);
    report.passed = report.checks.every(c => c.passed);
    assert.ok(report.passed, 'HOST audio gaps detected; inspect PCM comparison report');
    console.log(nativeOutput ? 'PASS: native HOST playback completed with Windows endpoint meter observations; these meters include other apps and cannot certify headphone continuity.' : 'PASS: full playback of all three videos under HOST update/render stress; no candidate audio gaps >=~70ms.');
  } catch (error) { report.error = error.stack; throw error; }
  finally {
    const dir = path.join(REPO_ROOT, 'archive/audits/host-video-sound-' + report.date); fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, (nativeOutput ? 'native-output-' : 'continuity-') + Date.now() + '.json'); fs.writeFileSync(file, JSON.stringify(report, null, 2) + '\n'); console.log('Report: ' + file);
    for (const page of [host, baseline]) await page?.close().catch(() => {});
    browser?.stop(); control?.disconnect(); player?.disconnect(); server.stop();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
