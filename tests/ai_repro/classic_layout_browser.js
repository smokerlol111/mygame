// Presentation fixtures only; isolated server and muted Edge, no approved questions added.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { io } = require('socket.io-client');
const { startServer, REPO_ROOT } = require('./lib/server');
const { startEdge } = require('./lib/edge');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const output = path.join(REPO_ROOT, 'output/classic-layout');
async function until(page, expression) {
  const deadline = Date.now() + 10000;
  while (!await page.evaluate(expression)) { assert.ok(Date.now() < deadline, expression); await sleep(30); }
}
async function main() {
  fs.mkdirSync(output, { recursive:true });
  const server = await startServer({ HOST_KEY:'' });
  const control = io(server.url, { transports:['websocket'], reconnection:false });
  let browser;
  const report = [];
  try {
    await new Promise((resolve,reject) => { control.once('connect',resolve); control.once('connect_error',reject); });
    browser = await startEdge({ muteAudio:true });
    for (const [width,height] of [[1920,940],[945,933],[390,844],[320,740]]) {
      const room = await control.timeout(4000).emitWithAck('classicCreateRoom', {pool:{title:'SMOKERLOL QUIZ — Шкільний святковий квіз',questions:[{id:'layout-fixture',q:'FIXTURE PROMPT',a:'FIXTURE ANSWER'}]}});
      assert.equal(room.ok,true);
      const pages = [];
      try {
        const ready = 'document.readyState === "complete" && !!window.ClassicUI?.socket.connected';
        const host = await browser.page(server.url+'/classic/host',width,height,{ready,session:{classicHostSession:JSON.stringify({code:room.code,hostToken:room.hostToken})}});
        pages.push(host); await until(host,'!!ClassicUI.state');
        const screen = await browser.page(server.url+'/screen/'+room.code,width,height,{ready});
        pages.push(screen); await until(screen,'!!ClassicUI.state');
        const captain = await browser.page(server.url+'/classic/play?room='+room.code,width,height,{ready});
        pages.push(captain);
        await captain.evaluate(`document.getElementById('name').value='LAYOUT CAPTAIN';document.getElementById('joinForm').requestSubmit()`);
        await until(captain,'!!ClassicUI.team');
        const fixtures = [
          {name:'text',q:'Ця всесвітньо відома пам’ятка влітку стає вищою, а взимку — нижчою. І все це завдяки звичайному тепловому розширенню металу. Назвіть її.'},
          {name:'image',q:'Перед вами збільшена під мікроскопом шкіра морської тварини. Вона вкрита крихітними зубоподібними лусочками, які допомагають їй плавати. Назвіть цю тварину.',type:'image',media:'/classic-media/school-2026-12-17/school_q08_shark_skin.jpg'},
          {name:'emoji',q:'Вгадайте мультфільм за емоджі: 🦁 👑 🌅'},
          {name:'emoji-graphemes',q:'FIXTURE: 👨‍👩‍👧‍👦 👍🏽 🇺🇦 1️⃣'},
          {name:'audio',q:'FIXTURE AUDIO PROMPT',type:'audio',media:'/media/halloween_music_results.wav'},
          {name:'video',q:'FIXTURE VIDEO PROMPT',type:'video',media:'/media/sami_naprosylysia_r2_c3_1000_sandman.mp4'},
          {name:'result',q:'FIXTURE RESULT PROMPT',answer:'FIXTURE REVEALED ANSWER'},
        ];
        for (const fixture of fixtures) for (const [role,page] of [['host',host],['screen',screen],['captain',captain]]) {
          await page.activate();
          await page.evaluate(`(()=>{const question=${JSON.stringify({points:1,type:'text',...fixture})};ClassicUI.team={...ClassicUI.team,questionKey:'layout',submitted:false,draft:''};ClassicUI.setState({...ClassicUI.state,phase:${JSON.stringify(fixture.answer?'classic_result':'classic_question')},questionKey:'layout',question,questionNumber:8,totalQuestions:30,endsAt:Date.now()+60000,serverNow:Date.now(),remainingMs:60000,media:{time:0,playing:false,updatedAt:Date.now(),revision:1}});return true})()`);
          await page.evaluate('(async()=>{await document.fonts.ready;await Promise.all([...document.images].map(img=>img.decode()));await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));return true})()');
          const metrics = await page.evaluate(`(()=>{const rect=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,b:r.bottom,r:r.right}};const q=document.getElementById('question'),content=q.querySelector('.question-content'),text=document.getElementById('questionText'),media=document.querySelector('#media img,#media video'),form=document.getElementById('answerForm'),label=text.querySelector('.prompt-label'),emoji=text.querySelector('.prompt-emoji');return {card:rect(q),content:rect(content),text:rect(text),textAlign:getComputedStyle(text).textAlign,media:media?rect(media):null,emoji:emoji?rect(emoji):null,label:label?rect(label):null,emojiText:emoji?.textContent,lineHeight:parseFloat(getComputedStyle(text).lineHeight),scrollX:document.documentElement.scrollWidth>innerWidth,cardOverflow:q.scrollHeight>q.clientHeight+1,form:form&&!form.hidden?{input:rect(document.getElementById('answer')),button:rect(document.getElementById('send')),status:rect(document.getElementById('answerStatus'))}:null}})()`);
          const context = `${role} ${width} ${fixture.name}`;
          assert.equal(metrics.textAlign,'center',context+' text alignment');
          assert.equal(metrics.scrollX,false,context+' horizontal overflow');
          assert.ok(Math.abs(metrics.text.x+metrics.text.w/2-metrics.card.x-metrics.card.w/2)<2,context+' horizontal center');
          if (fixture.name.startsWith('emoji')) {
            assert.ok(metrics.emoji.y>=metrics.label.b+15,context+' emoji on a separate spaced line');
            assert.equal(metrics.emojiText,fixture.name==='emoji'?'🦁 👑 🌅':'👨‍👩‍👧‍👦 👍🏽 🇺🇦 1️⃣',context+' intact graphemes');
            if (width===1920) assert.ok(metrics.label.h<=metrics.lineHeight+1,context+' one desktop text line');
          }
          if (role==='screen') {
            assert.equal(metrics.cardOverflow,false,context+' full question fits');
            const bottom=metrics.media?.b||metrics.text.b;
            assert.ok(Math.abs((metrics.text.y+bottom)/2-(metrics.content.y+metrics.content.h/2))<3,context+' vertical content center');
            if (metrics.media) assert.ok(metrics.media.b<=metrics.content.b+1,context+' full media bounds');
          }
          if (metrics.form) {
            assert.ok(metrics.form.button.y-metrics.form.input.b>=15,context+' input/button gap');
            assert.ok(metrics.form.status.y-metrics.form.button.b>=15,context+' button/status gap');
          }
          if (['audio','video'].includes(fixture.name)) {
            assert.equal(await page.evaluate(`(()=>{const node=document.querySelector('#media audio,#media video');for(let i=0;i<30;i++)ClassicUI.setState(ClassicUI.state);return node===document.querySelector('#media audio,#media video')&&node.paused})()`),true,context+' stable paused media');
          }
          if (['text','image','emoji'].includes(fixture.name) && (width===1920 || (role==='captain'&&width===390))) await page.screenshot(path.join(output,`${role}-${fixture.name}-${width}.png`));
          if (fixture.name==='text' && role==='captain' && [1920,390].includes(width)) {
            await page.evaluate(`document.getElementById('answerForm').scrollIntoView({block:'center'});true`);
            await page.screenshot(path.join(output,`captain-answer-form-${width}.png`));
            await page.evaluate('scrollTo(0,0);true');
          }
          report.push({role,width,height,fixture:fixture.name,metrics});
        }
        for (const page of pages) assert.deepEqual(page.errors,[]);
        const closed=await host.evaluate(`ClassicUI.request('classicCloseRoom')`);assert.equal(closed.ok,true);
      } finally { for (const page of pages) await page.close().catch(()=>{}); }
    }
    fs.writeFileSync(path.join(output,'layout-report.json'),JSON.stringify({status:'PASS',scenes:report.length,checks:report},null,2)+'\n');
    console.log(`PASS: ${report.length} classic HOST/captain/OBS scenes; centered text/media, separate intact emoji, answer-form gaps, stable media`);
  } finally { control.disconnect();browser?.stop();server.stop(); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
