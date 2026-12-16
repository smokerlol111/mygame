// Isolated, silent Edge fixtures; does not open the user's OBS or a live room.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startServer, REPO_ROOT } = require('./lib/server');
const { startEdge } = require('./lib/edge');
const fixtureImage = (width,height) => 'data:image/svg+xml;base64,' + Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#6f5893"/></svg>`).toString('base64');

const measure = `(() => {
  const rect = el => el.getBoundingClientRect().toJSON();
  const app = document.getElementById('app');
  const outside = [];
  const walker = document.createTreeWalker(app, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!node.textContent.trim() || !node.parentElement.checkVisibility()) continue;
    const range = document.createRange(); range.selectNodeContents(node);
    const bounds = node.parentElement.closest('.obsFitViewport') || app;
    const box = rect(bounds);
    for (const r of range.getClientRects()) if (r.width && r.height &&
      (r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1)) outside.push({text:node.textContent.slice(0,60),range:r.toJSON(),box});
  }
  return {host:rect(document.querySelector('.cameraSafe')),main:rect(document.querySelector('.wrap')),
    cameras:[...document.querySelectorAll('#obsPlayerCameras article')].map((card,i)=>({
      rect:rect(card),window:rect(card.querySelector('.camera-window')),owner:card.dataset.playerId,
      name:card.querySelector('b').textContent,score:card.querySelector('.camera-caption > span').textContent,
      stable:card.querySelector('.camera-window')===window.fixedWindows[i],classes:card.className
    })), segments:[...app.querySelectorAll('.obsSegment:not(.obsSegmentPlayers)')].map(rect),
    media:[...app.querySelectorAll('.obsSegmentMedia img,.obsSegmentMedia video,.obsSegmentMedia .obsAudioTrack')].map(el=>({...rect(el),ratio:el.naturalWidth/el.naturalHeight})),
    mediaFrames:[...app.querySelectorAll('.obsSegmentMedia .media-question,.obsSegmentMedia .imageRevealWrap')].map(rect),
    textScale:app.querySelector('.obsSegmentQuestion .obsFitContent')?.style.transform,
    grouped:!!app.querySelector('.obsQuestionContent > .obsSegmentQuestion') && !!app.querySelector('.obsQuestionContent > .obsSegmentMedia'),outside,
    scrollWidth:document.documentElement.scrollWidth,scrollHeight:document.documentElement.scrollHeight};
})()`;

async function main() {
  const server = await startServer();
  let browser, checks = 0;
  const pages = [];
  try {
    browser = await startEdge({muteAudio:true});
    for (const [width,height] of [[1920,1080],[1280,720],[1024,576]]) {
      const page = await browser.page(server.url+'/screen?preview=halloween&theme=standard&view=photo',width,height,
        {ready:'document.readyState === "complete" && !!document.getElementById("obsPlayerCameras")'});
      pages.push(page);
      await page.evaluate('window.fixedWindows=[...document.querySelectorAll("#obsPlayerCameras .camera-window")];true');
      const base = await page.evaluate('JSON.parse(JSON.stringify(state))');
      const current = {...base.current,questionType:'text',image:'',q:'Довге запитання з подробицями. '.repeat(40),a:'Правильна відповідь із поясненням. '.repeat(20)};
      const cases = [
        ['photo',{}],
        ['short-text',{phase:'question',current:{...current,q:'Коротке запитання?'}}],
        ['medium-text',{phase:'question',current:{...current,q:'Речення з уточненнями й кількома додатковими подробицями. '.repeat(3)}}],
        ['long-text',{phase:'question',current}],
        ['no-text',{phase:'question',current:{...current,q:''}}],
        ['no-text-photo',{phase:'question',current:{...base.current,q:''}}],
        ['wide-photo',{phase:'question',current:{...base.current,q:'Фото',image:fixtureImage(1200,240)}}],
        ['portrait-photo',{phase:'question',current:{...base.current,q:'Фото',image:fixtureImage(600,1200)}}],
        ['long-text-photo',{phase:'question',current:{...base.current,q:current.q}}],
        ['long-answer',{phase:'result',revealAnswer:true,current}],
        ['video',{phase:'question',current:{...current,questionType:'video',media:'/media/SMOKERLOL_GrandFinal_Ratatouille_500_STOP.mp4'}}],
        ['audio-picture',{phase:'question',current:{...base.current,questionType:'audio',media:'/media/simpsons-doh.mp3'}}],
        ['audio-only',{phase:'question',current:{...current,q:'Звукова підказка',questionType:'audio',media:'/media/simpsons-doh.mp3'}}],
        ['audio-reveal',{phase:'question',current:{...base.current,questionType:'audioReveal',media:'/media/simpsons-doh.mp3',revealStage:0,revealValues:[300,200,100],revealSeconds:[2,4]}}],
        ['emoji',{phase:'question',current:{...current,questionType:'emoji',emoji:'🎃 👻 🦇'}}],
        ['empty-media',{phase:'answering',current:{...current,q:'Хто відповідає?'},buzzer:base.players[2].id}],
        ['board',{phase:'board',current:null,selectedTile:null}],
        ['lobby',{phase:'lobby',current:null}],
        ['paused',{phase:'paused',current:null}],
        ['final',{phase:'final_question',current:{q:'Фінальне запитання'},finalSeconds:30}],
        ['reordered',{players:base.players.slice().reverse().map(p=>({...p,score:p.score+500}))}],
        ['offline-speaking',{players:base.players.map((p,i)=>({...p,connected:i!==0})),voice:{speakingPlayerIds:[base.players[1].id]}}],
        ['empty-slot',{players:base.players.filter(p=>p.cameraSlot!==1)}],
      ];
      for (const custom of [false,true]) {
        if (custom) await page.evaluate(`Object.entries({'--obs-host-width':'22vw','--obs-column-gap':'2vw','--obs-player-gap':'1vw','--obs-player-video-height':'24vh','--obs-caption-height':'5vh','--obs-text-max-height':'30vh','--obs-text-empty-height':'5vh','--obs-media-max-height':'45vh','--obs-media-empty-height':'5vh','--obs-answer-height':'10vh'}).forEach(([k,v])=>document.body.style.setProperty(k,v));true`);
        let baseline;
        const heights = {};
        for (const [label,patch] of cases) {
          await page.evaluate(`state=${JSON.stringify({...base,...patch})};render();true`);
          await page.evaluate('(async()=>{await document.fonts.ready;await Promise.allSettled([...document.images].map(img=>img.decode()));await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));return true})()');
          const m = await page.evaluate(measure), tag = `${width}/${custom?'custom':'default'}/${label}`;
          assert.equal(m.cameras.length,4,tag);
          assert.equal(m.outside.length,0,`${tag}: text outside panel: ${JSON.stringify(m.outside)}`);
          assert.ok(m.scrollWidth<=width+1 && m.scrollHeight<=height+1,`${tag}: viewport overflow`);
          assert.ok(Math.abs(m.host.width-width*(custom ? .22 : .165))<1,`${tag}: host width parameter`);
          for (let i=0;i<4;i++) {
            const c=m.cameras[i], p=(patch.players||base.players).find(p=>p.cameraSlot===i);
            assert.ok(c.stable,`${tag}: mounted camera survives`);
            assert.equal(c.owner,p?.id,`${tag}: slot owner`);
            assert.equal(c.score,p?String(p.score):'—',`${tag}: live score`);
            assert.ok(c.rect.left>=m.main.left-1 && c.rect.right<=m.main.right+1 && c.rect.bottom<=height+1,`${tag}: camera bounds`);
            assert.ok(m.main.bottom<=c.rect.top+1,`${tag}: no gameplay/camera overlap`);
            if (!custom) assert.ok(Math.abs(c.window.width/c.window.height-16/9)<.01,`${tag}: 16:9 window`);
            else assert.ok(Math.abs(c.window.height-height*.24)<1,`${tag}: camera height parameter`);
          }
          if (!baseline) baseline=m.cameras.map(c=>c.rect);
          else assert.deepEqual(m.cameras.map(c=>c.rect),baseline,`${tag}: fixed camera geometry`);
          for(const segment of m.segments) assert.ok(segment.top>=m.main.top-1 && segment.bottom<=m.main.bottom+1,`${tag}: segment bounds`);
          for(const media of m.media) assert.ok(media.top>=m.segments[1].top-1 && media.bottom<=m.segments[1].bottom+1,`${tag}: media stays inside segment`);
          for(const frame of m.mediaFrames) assert.ok(Math.abs(frame.width-m.segments[1].width)<1&&Math.abs(frame.left-m.segments[1].left)<1,`${tag}: media frame keeps the same full width as text and answer frames`);
          if(m.segments.length) {
            assert.ok(m.grouped,`${tag}: text/media share a single region`);
            assert.ok(m.segments[0].height<=height*(custom?.30:.35)+1,`${tag}: text cap`);
            assert.ok(m.segments[1].height<=height*(custom?.45:.55)+1,`${tag}: media cap`);
            heights[label]=[m.segments[0].height,m.segments[1].height];
            if(['no-text','no-text-photo'].includes(label)) assert.ok(Math.abs(m.segments[0].height-height*(custom?.05:.04))<1,`${tag}: fixed empty text height`);
            if(['no-text','short-text','long-text'].includes(label)) assert.ok(Math.abs(m.segments[1].height-height*(custom?.05:.04))<1,`${tag}: fixed empty media height`);
            if(label==='long-text') {
              assert.ok(Math.abs(m.segments[0].height-height*(custom?.30:.35))<1,`${tag}: long text reaches cap`);
              assert.ok(Number(m.textScale.match(/scale\(([^)]+)\)/)[1])<1,`${tag}: long text shrinks after cap`);
            }
            for(const image of m.media.filter(el=>Number.isFinite(el.ratio))) assert.ok(Math.abs(image.width/image.height-image.ratio)<.02,`${tag}: original image aspect ratio`);
          }
          if(label==='video') {
            await page.evaluate('window.savedVideo=document.querySelector("video");window.savedVideo.muted=true;render();true');
            assert.equal(await page.evaluate('document.querySelector("video")===window.savedVideo'),true,`${tag}: video node preserved`);
          }
          if(label==='offline-speaking') assert.ok(m.cameras[1].classes.includes('is-speaking'),tag);
          checks++;
        }
        assert.ok(heights['short-text'][0]<heights['medium-text'][0] && heights['medium-text'][0]<=heights['long-text'][0],`${width}: larger text grows naturally up to its cap: ${JSON.stringify(heights)}`);
        assert.ok(heights['wide-photo'][1]<heights['portrait-photo'][1],`${width}: media height follows original aspect ratio`);
        assert.ok(heights['audio-only'][1]<heights['audio-picture'][1],`${width}: audio-only row uses its content height`);
        assert.ok(heights['long-text-photo'][1]<heights['photo'][1],`${width}: longer text reduces remaining media height`);
        // Changing a cap must refit existing content without rendering/restarting media.
        await page.evaluate('state='+JSON.stringify({...base,phase:'question',current})+';render();document.body.style.setProperty("--obs-text-max-height","20vh");true');
        await page.evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))');
        const live = await page.evaluate(measure);
        assert.ok(Math.abs(live.segments[0].height-height*.20)<1,`${width}: parameter update without render`);
        assert.equal(live.outside.length,0,`${width}: refitted text stays inside`);
        await page.evaluate('document.body.style.removeProperty("--obs-text-max-height");true');
      }
      // Theme changes clean up the other scene's frames without duplicating them.
      await page.evaluate('state.uiTheme="halloween";QuizTheme.renderOBS(state,app);true');
      assert.equal(await page.evaluate('document.querySelectorAll("#obsPlayerCameras").length'),0);
      assert.equal(await page.evaluate('document.querySelectorAll(".obsQuestionContent,.obsMediaContent").length'),0);
      assert.equal(await page.evaluate('document.querySelectorAll("#halloweenCameras article").length'),4);
      await page.evaluate('state.uiTheme=null;QuizTheme.renderOBS(state,app);true');
      assert.equal(await page.evaluate('document.querySelectorAll("#halloweenCameras,#halloweenBroadcast").length'),0);
      assert.equal(await page.evaluate('document.querySelectorAll("#obsPlayerCameras article").length'),4);
      assert.deepEqual(page.errors,[],`${width}: browser exceptions`);
      if (process.argv.includes('--screenshots') && width===1920) {
        await page.evaluate('document.body.removeAttribute("style");state='+JSON.stringify(base)+';render();true');
        await page.evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))');
        const dir=path.join(REPO_ROOT,'output/obs-layout');fs.mkdirSync(dir,{recursive:true});
        await page.screenshot(path.join(dir,'standard-1920.png'));
      }
      await page.close();
    }
    console.log(`PASS: ${checks} standard OBS geometry/content fixtures; 3 sizes, custom dimensions, fixed slots and theme switching. Audio muted.`);
  } finally {
    for (const page of pages) await page.close().catch(()=>{});
    if (browser) await browser.stop();
    server.stop();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
