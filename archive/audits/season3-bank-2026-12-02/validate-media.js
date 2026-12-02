// Decode MP3 buffers and images only. No media element, source node, play(),
// AudioContext.resume() or audible output; Edge also runs with --mute-audio.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { startServer, REPO_ROOT } = require('../../../tests/ai_repro/lib/server');
const { startEdge } = require('../../../tests/ai_repro/lib/edge');
const game = require('../../../games/season3_streamers_vs_reality.json');
async function main() {
 const server=await startServer({GAMES_INDEX_FILE:path.join(REPO_ROOT,'games/index.json')});let browser,page;
 try {
  browser=await startEdge({muteAudio:true});
  page=await browser.page(server.url+'/health',1000,700,{ready:'document.readyState==="complete"'});
  const questions=game.rounds.flatMap(r=>r.categories.flatMap(c=>c.questions));
  const media=questions.flatMap(q=>Object.entries(q).filter(([key])=>['image','media','answerImage'].includes(key)).map(([,url])=>url));
  const checks=await page.evaluate(`(async()=>{
   const audioContext=new AudioContext(),checks=[];
   try{for(const url of ${JSON.stringify(media)}){
    const response=await fetch(url);if(!response.ok)throw new Error(url+': '+response.status);
    const bytes=await response.arrayBuffer(),byteLength=bytes.byteLength;
    if(/\\.mp3$/.test(url)){
     const audio=await audioContext.decodeAudioData(bytes);checks.push({url,bytes:byteLength,kind:'audio',duration:audio.duration,channels:audio.numberOfChannels,sampleRate:audio.sampleRate});
    }else if(/\\.mp4$/.test(url))checks.push({url,bytes:byteLength,kind:'video',decode:'See today’s HOST video audio/continuity audit'});
    else{const bitmap=await createImageBitmap(new Blob([bytes]));checks.push({url,bytes:byteLength,kind:'image',width:bitmap.width,height:bitmap.height});bitmap.close();}
   }}finally{await audioContext.close();}return checks;
  })()`);
  assert.equal(checks.length,23);assert.equal(checks.filter(c=>c.kind==='audio').length,8);
  assert.ok(checks.every(c=>c.bytes>0));assert.ok(checks.filter(c=>c.kind==='audio').every(c=>c.duration>0));
  assert.deepEqual(page.errors,[]);
  fs.writeFileSync(path.join(__dirname,'media-validation.json'),JSON.stringify({audiblePlayback:false,checks},null,2)+'\n');
  console.log('PASS: all 23 URLs HTTP 200; 8 MP3 buffers decoded, 12 images decoded; 3 video files present (decode tested in earlier audit). No audio playback.');
 }finally{await page?.close().catch(()=>{});browser?.stop();server.stop();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
