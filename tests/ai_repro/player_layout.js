// Silent actual Edge, isolated server. No webcam capture or production rooms.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {startServer,REPO_ROOT}=require('./lib/server');
const {startEdge}=require('./lib/edge');
const sampleRound=JSON.parse(fs.readFileSync(path.join(REPO_ROOT,'games/season3_streamers_vs_reality.json'),'utf8')).rounds[1];
const sampleCategory=sampleRound.categories[2];
const paragraphQuestion=sampleCategory.questions[2];
const textOnlyQuestion=sampleCategory.questions[4];
const leonQuestion=JSON.parse(fs.readFileSync(path.join(REPO_ROOT,'games/sami_naprosylysia.json'),'utf8')).rounds[0].categories.flatMap(c=>c.questions).find(q=>q.q.includes('«Леон»'));
const longVideoQuestion=JSON.parse(fs.readFileSync(path.join(REPO_ROOT,'games/sami_naprosylysia.json'),'utf8')).rounds[0].categories.flatMap(c=>c.questions).filter(q=>q.type==='video').sort((a,b)=>b.q.length-a.q.length)[0];
const measure=`(() => {
  const rect=el=>el.getBoundingClientRect().toJSON();
  const app=document.getElementById('app'), box=rect(app), outside=[];
  const walker=document.createTreeWalker(app,NodeFilter.SHOW_TEXT);
  while(walker.nextNode()) {
    const node=walker.currentNode;
    if(!node.textContent.trim() || !node.parentElement.checkVisibility())continue;
    const range=document.createRange();range.selectNodeContents(node);
    const local=rect(node.parentElement.closest('.playerQuestionViewport')||app);
    for(const r of range.getClientRects())if(r.width && r.height && [box,local].some(b=>r.top<b.top-1||r.bottom>b.bottom+1||r.left<b.left-1||r.right>b.right+1))outside.push({text:node.textContent.slice(0,65),range:r.toJSON(),box:local});
  }
  const style=getComputedStyle(app),content=app.querySelector('.playerFitContent');
  return {main:rect(document.querySelector('.wrap')),app:box,stage:rect(document.getElementById('playerStage')),outside,
    unused:content?box.bottom-(parseFloat(style.paddingBottom)||0)-(parseFloat(style.borderBottomWidth)||0)-rect(content).bottom:null,
    media:[...document.querySelectorAll('.playerImageRevealFrame,img[alt="Ілюстрація правильної відповіді"],#playerVideo')].filter(el=>el.checkVisibility()).map(el=>({kind:el.id==='playerVideo'?'video':'image',rect:rect(el)})),
    imageRatios:[...app.querySelectorAll('.playerImageRevealImg,img[alt="Ілюстрація правильної відповіді"]')].filter(el=>el.checkVisibility()&&el.naturalWidth).map(el=>({rendered:rect(el).width/rect(el).height,natural:el.naturalWidth/el.naturalHeight})),
    scroll:[document.documentElement.scrollWidth,document.documentElement.scrollHeight],
    scrolling:[...app.querySelectorAll('*')].filter(e=>!e.matches('textarea,input')&&e.checkVisibility()&&/(auto|scroll)/.test(getComputedStyle(e).overflowY)&&e.scrollHeight>e.clientHeight+1).map(e=>e.className),
    sidebar:!!document.getElementById('playerBroadcast'),
    cameraWindows:document.querySelectorAll('.playerCameraWindow').length,
    cameras:[...document.querySelectorAll('#playerCameras article')].map((el,i)=>({rect:rect(el),stable:el===window.fixedCards[i],owner:el.dataset.playerId,score:el.querySelector('.playerCameraScore').textContent,
      caption:rect(el.querySelector('.playerCameraCaption')),name:rect(el.querySelector('b')),reaction:rect(el.querySelector('.playerCameraReaction')),reactionText:el.querySelector('.playerCameraReaction').textContent})),
    oldIdentity:!!app.querySelector('.top,.playerLeaveRow'),leave:{rect:rect(document.getElementById('leaveRoom')),visible:document.getElementById('leaveRoom').checkVisibility(),stable:document.getElementById('leaveRoom')===window.fixedLeave,inHeader:!!document.querySelector('.playerSessionControls > #leaveRoom')},badge:rect(document.getElementById('netBadge')),
    actions:[...app.querySelectorAll('button,input,textarea')].filter(el=>el.checkVisibility()).map(el=>({id:el.id,rect:rect(el)})),
    video:document.getElementById('playerVideo')===window.fixedVideo,
    audio:document.getElementById('playerAudio')===window.fixedAudio};
})()`;
const settle=`(async()=>{await document.fonts.ready;await Promise.allSettled([...document.images].map(img=>img.decode()));await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));return true})()`;
async function main() {
  const server=await startServer(),pages=[],mediaSizes=[];let browser,checks=0;
  try {
    browser=await startEdge({muteAudio:true});
    for(const [width,height] of [[1920,1080],[1366,768],[1280,720],[390,844],[360,640],[844,390]]) {
      const page=await browser.page(server.url+'/play?preview=halloween&theme=standard&view=photo',width,height,{ready:'document.readyState==="complete" && typeof state!=="undefined" && state?.players?.length===4 && !!document.getElementById("buzz")'});
      pages.push(page);
      await page.evaluate('window.fixedCards=[...document.querySelectorAll("#playerCameras article")];window.fixedVideo=document.getElementById("playerVideo");window.fixedAudio=document.getElementById("playerAudio");window.fixedLeave=document.getElementById("leaveRoom");true');
      const base=await page.evaluate('JSON.parse(JSON.stringify(state))');
      await page.evaluate(settle);
      const reduced=await page.evaluate(measure);
      assert.equal(reduced.cameraWindows,0,`${width}: empty camera windows are removed`);
      assert.ok(reduced.main.height>height*.82,`${width}: gameplay occupies the freed height`);
      assert.equal(reduced.sidebar,false,`${width}: no camera/chat sidebar`);
      assert.ok(Math.abs(reduced.main.left-height*.011)<.5,`${width}: gameplay uses the freed left column`);
      for(let i=0;i<4;i++) {
        const a=reduced.cameras[i];
        assert.ok(a.rect.height<=48.5,`${width}/${i}: compact scores without a video area`);
        const left=i===0;
        const right=i===3;
        if(left) assert.ok(Math.abs(a.rect.left-reduced.main.left)<.5,`${width}/${i}: no outer left inset`);
        else if(right) assert.ok(Math.abs(a.rect.right-reduced.main.right)<.5,`${width}/${i}: no outer right inset`);
        assert.ok(Math.abs(a.rect.bottom-(height-height*.011))<.5,`${width}/${i}: bottom edge inset`);
        assert.ok(a.stable,`${width}/${i}: same score card`);
      }
      const current={...base.current,questionType:'text',image:'',q:'Коротке запитання?',a:'Правильна відповідь'};
      const cases=[
        ['photo',{}],['text',{phase:'question',current}],
        ['long-text',{phase:'question',current:{...current,q:'Запитання з багатьма подробицями. '.repeat(80)}}],
        ['board',{phase:'board',current:null,selectedTile:null,round:1,turnPlayerId:base.players[0].id,
          board:sampleRound.categories.map(c=>({name:c.name,questions:c.questions.map(q=>({value:q.value}))})),used:{'1:2:2':true,'1:2:4':true}}],
        ['lobby',{phase:'lobby',current:null}],['paused',{phase:'paused',current:null}],
        ['video',{phase:'question',current:{...current,questionType:'video',media:'/media/SMOKERLOL_GrandFinal_Ratatouille_500_STOP.mp4'}}],
        ['video-long-prompt',{phase:'question',current:{...current,...longVideoQuestion,questionType:'video'}}],
        ['audio',{phase:'question',current:{...current,questionType:'audio',media:'/media/simpsons-doh.mp3',audioPlaying:false}}],
        ['answering',{phase:'answering',current,buzzer:base.players[0].id}],
        ['reactions',{phase:'answering',current,buzzer:base.players[0].id,players:base.players.map((p,i)=>({...p,reactionMs:[100,150,0,null][i],reactionWrong:i===2}))}],
        ['result',{phase:'result',revealAnswer:true,current:{...current,answerImage:'/media/surprise_tibetan_fox.jpg'}}],
        ['text-result',{phase:'result',revealAnswer:true,current:{...current,...leonQuestion}}],
        ['long-text-result',{phase:'result',revealAnswer:true,current:{...current,q:leonQuestion.q,a:'Довга відповідь із поясненням. '.repeat(35)}}],
        ['first-turn',{phase:'first_turn_quiz',current:null,firstTurnQuiz:{question:'Скільки?',timerStatus:'running',remainingMs:30000,submittedPlayerIds:[]}}],
        ['numeric',{phase:'numeric_question',current:null,numericChallenge:{question:'Назвіть число.',value:300,remainingMs:30000,submittedPlayerIds:[]}}],
        ['va-bank',{phase:'va_bank_bet',current,vaBankPlayer:base.players[0].id}],
        ['duel',{phase:'duel_choose',current,turnPlayerId:base.players[0].id}],
        ['cat',{phase:'cat_choose',current,catChooser:base.players[0].id}],
        ['final-bet',{phase:'final_bets',current:null}],
        ['final-answer',{phase:'final_question',current,finalSeconds:30}],
        ['final-result',{phase:'final_result',current:null}],
        ['reordered',{players:base.players.slice().reverse().map(p=>({...p,score:p.score+100}))}],
        ['empty-offline',{players:base.players.filter(p=>p.cameraSlot!==1).map(p=>({...p,connected:false}))}],
      ];
      let baseline;
      for(const uiTheme of [null,'halloween']) for(const [label,patch] of cases) {
        await page.evaluate(`state=${JSON.stringify({...base,...patch,uiTheme})};render();true`);
        await page.evaluate(settle);
        const m=await page.evaluate(measure),tag=`${width}x${height}/${uiTheme||'standard'}/${label}`;
        assert.equal(m.outside.length,0,`${tag}: clipped text: ${JSON.stringify(m.outside.slice(0,2))}`);
        assert.ok(m.scroll[0]<=width+1 && m.scroll[1]<=height+1,`${tag}: page scroll ${m.scroll}`);
        assert.deepEqual(m.scrolling,[],`${tag}: nested scrolling`);
        assert.ok(m.video && m.audio,`${tag}: persistent players`);
        assert.equal(m.oldIdentity,false,`${tag}: no old identity block`);
        assert.ok(m.leave.stable&&m.leave.visible&&m.leave.inHeader,`${tag}: persistent exit in header`);
        assert.ok(m.leave.rect.left>=m.badge.right-1 && m.leave.rect.right<=width+1 && Math.abs(m.leave.rect.top+m.leave.rect.height/2-m.badge.top-m.badge.height/2)<1,`${tag}: exit right of online badge`);
        assert.equal(m.cameras.length,4,tag);
        if(['video','video-long-prompt'].includes(label)) assert.equal(await page.evaluate('document.querySelector(".question")?.textContent'),patch.current.q,`${tag}: full video question is rendered`);
        if(['text-result','long-text-result'].includes(label)) {
            const result=await page.evaluate(`(() => {const content=document.querySelector('.playerQuestionView'),question=content?.querySelector('.question'),answer=content?.querySelector('.playerQuestionResult');return {mode:!!content,question:question?.getBoundingClientRect().toJSON(),answer:answer?.getBoundingClientRect().toJSON(),font:question&&parseFloat(getComputedStyle(question).fontSize)};})()`);
          assert.ok(result.mode&&result.font>=28,`${tag}: text result retains large question typography`);
          assert.ok(result.answer.top>=result.question.bottom-1,`${tag}: answer follows the question`);
          assert.ok(result.answer.top>m.app.top+m.app.height*.75,`${tag}: result occupies the reserved bottom action row`);
          if(process.argv.includes('--screenshots')&&label==='text-result'&&!uiTheme&&[1920,390].includes(width)) {
            const dir=path.join(REPO_ROOT,'output/player-layout');fs.mkdirSync(dir,{recursive:true});await page.screenshot(path.join(dir,`player-text-result-${width}.png`));
          }
        }
        if(['photo','text','long-text','answering','reactions'].includes(label)) assert.equal(await page.evaluate('!!document.querySelector(".playerQuestionArea .playerQuestionViewport") && !!document.querySelector(".playerQuestionArea + .playerAction")'),true,`${tag}: shared dynamic question region above action`);
        assert.equal(m.cameraWindows,0,`${tag}: no reserved camera area`);
        const columns=4;
        for(let row=0;row<4/columns;row++) {
          const gaps=[];
          for(let col=1;col<columns;col++)gaps.push(m.cameras[row*columns+col].rect.left-m.cameras[row*columns+col-1].rect.right);
          assert.ok(Math.max(...gaps)-Math.min(...gaps)<.5,`${tag}: evenly spaced camera row`);
        }
        assert.ok(m.cameras[0].rect.top>m.main.bottom,`${tag}: score strip is outside gameplay`);
        assert.ok(Math.abs(m.cameras[3].rect.bottom-(height-height*.011))<.5,`${tag}: bottom edge inset`);
        assert.equal(m.sidebar,false,`${tag}: no left sidebar`);
        for(let i=0;i<4;i++) {
          const c=m.cameras[i],p=(patch.players||base.players).find(p=>p.cameraSlot===i);
          assert.ok(c.stable,`${tag}: stable score card`);
          assert.equal(c.owner,p?.id,`${tag}: fixed owner`);assert.equal(c.score,p&&patch.phase!=='final_result'?String(p.score):'',`${tag}: score (hidden before final reveal)`);
          assert.ok(c.rect.left>=m.main.left-1 && c.rect.right<=m.main.right+1 && c.rect.bottom<=height+1 && c.rect.top>=m.main.bottom-1,`${tag}: camera outside gameplay`);
          if(c.reactionText) assert.ok(c.reaction.left>=c.caption.left-1 && c.reaction.right<=c.caption.right+1 && c.reaction.top>=c.caption.top-1 && c.reaction.bottom<=c.caption.bottom+1,`${tag}: reaction fits compact score strip`);
          if(label==='reactions') assert.equal(c.reactionText,['100 мс','150 мс(+50 мс)','0 мс','-'][i],`${tag}: reaction and late difference`);
        }
        const geometry={cameras:m.cameras.map(c=>c.rect)};
        if(!baseline)baseline=geometry;else assert.deepEqual(geometry,baseline,`${tag}: fixed coordinates across phases/themes`);
        for(const a of m.actions) assert.ok(a.rect.width>0&&a.rect.height>0&&a.rect.top>=m.app.top-1&&a.rect.bottom<=m.app.bottom+1,`${tag}/${a.id}: action reachable`);
        for(const media of m.media) {
          assert.ok(media.rect.top>=m.stage.top-1 && media.rect.bottom<=m.stage.bottom+1,`${tag}: media inside gameplay`);
          assert.ok(media.rect.width<=m.stage.width+1,`${tag}: media frame respects shared width`);
        }
        for(const ratio of m.imageRatios) assert.ok(Math.abs(ratio.rendered-ratio.natural)<.02,`${tag}: natural image proportions without an inflated frame`);
        if(['photo','video'].includes(label) && !uiTheme && width>=1280) {
          const media=m.media.find(el=>el.kind===(label==='photo'?'image':'video'));
          const previousCap=Math.min(height*.30,m.stage.height*(label==='photo'?.35:.40));
          assert.ok(media.rect.height>previousCap+30,`${tag}: media uses previously unused height`);
          assert.ok(media.rect.height<=m.stage.height*.75+5,`${tag}: media respects percentage height cap`);
          if(label==='photo') assert.ok(m.unused>=-1 && m.unused<=m.stage.height*.3,`${tag}: bounded space below controls (${m.unused})`);
          mediaSizes.push({viewport:`${width}x${height}`,kind:label,previousCap:Math.round(previousCap),height:Math.round(media.rect.height),unused:Math.round(m.unused)});
        }
        if(process.argv.includes('--screenshots')&&label==='audio'&&!uiTheme&&[1920,390].includes(width)) {
          const dir=path.join(REPO_ROOT,'output/player-layout');fs.mkdirSync(dir,{recursive:true});await page.screenshot(path.join(dir,`player-audio-centered-${width}.png`));
        }
        if(process.argv.includes('--screenshots') && ['reactions','board'].includes(label) && !uiTheme && [1920,390].includes(width)) {
          const dir=path.join(REPO_ROOT,'output/player-layout');fs.mkdirSync(dir,{recursive:true});
          await page.screenshot(path.join(dir,`player-${label}-${width}.png`));
        }
        if(label==='board') {
          const board=await page.evaluate(`(() => {
            const rect=e=>e.getBoundingClientRect().toJSON(),el=document.querySelector('.playerBoard');
            return {rect:rect(el),categories:[...el.children].map(c=>({rect:rect(c),heading:rect(c.querySelector('.mobileCategoryName')),
              label:rect(c.querySelector('.mobileCategoryName > span')),name:c.querySelector('.mobileCategoryName').textContent,
              cells:[...c.querySelectorAll('button')].map(b=>({rect:rect(b),ci:+b.dataset.ci,qi:+b.dataset.qi,text:b.textContent,
                disabled:b.disabled,used:b.classList.contains('is-used'),label:b.getAttribute('aria-label')}))}))};
          })()`);
          assert.equal(board.categories.length,5,`${tag}: five categories`);
          assert.ok(Math.abs(board.rect.bottom-m.app.bottom+height*.01+1)<5,`${tag}: board uses the available height`);
          for(let ci=0;ci<5;ci++) {
            const category=board.categories[ci];
            assert.equal(category.name,sampleRound.categories[ci].name,`${tag}: original category name`);
            assert.equal(category.cells.length,5,`${tag}: five prices`);
            assert.ok(category.label.top>=category.heading.top-1&&category.label.bottom<=category.heading.bottom+1,`${tag}: category label fits`);
            for(let qi=0;qi<5;qi++) {
              const cell=category.cells[qi],used=ci===2&&[2,4].includes(qi);
              assert.equal(cell.text,used?'—':String(sampleRound.categories[ci].questions[qi].value),`${tag}: price/used text`);
              assert.equal(cell.used,used,`${tag}: used state`);assert.equal(cell.disabled,used,`${tag}: available selections`);
              assert.equal(cell.ci,ci);assert.equal(cell.qi,qi);
              assert.ok(cell.label.includes(category.name)&&cell.label.includes('балів'),`${tag}: accessible category and price`);
              const previous=category.cells[qi-1];
              if(previous) assert.ok(width<=600?cell.rect.left>previous.rect.right&&Math.abs(cell.rect.top-previous.rect.top)<1:cell.rect.top>previous.rect.bottom&&Math.abs(cell.rect.left-previous.rect.left)<1,`${tag}: price flow`);
              if(ci&&width>600)assert.ok(Math.abs(cell.rect.top-board.categories[0].cells[qi].rect.top)<1,`${tag}: aligned price rows`);
            }
            if(ci) {
              const previous=board.categories[ci-1];
              assert.ok(width<=600?category.rect.top>previous.rect.bottom:category.rect.left>previous.rect.right,`${tag}: category flow`);
            }
          }
          const selection=await page.evaluate(`(() => {
            const emit=socket.emit;let sent;
            try {socket.emit=(event,payload)=>{sent={event,...payload};return socket;};
              document.querySelector('[data-ci="1"][data-qi="3"]').onclick();return sent;
            } finally {socket.emit=emit;}
          })()`);
          assert.deepEqual(selection,{event:'chooseTile',code:base.code,ci:1,qi:3},`${tag}: correct selection payload`);
          await page.evaluate('state.selectedTile={round:1,ci:1,qi:3};render();true');await page.evaluate(settle);
          assert.equal(await page.evaluate('document.querySelectorAll(".phoneTile:disabled").length===25 && document.querySelector(".tile-selecting").dataset.ci==="1" && document.querySelector(".tile-selecting").dataset.qi==="3"'),true,`${tag}: selection locks grid and highlights selected price`);
          for(let player=1;player<4;player++) {
            await page.evaluate(`playerId=state.players[${player}].id;state.selectedTile=null;render();true`);await page.evaluate(settle);
            assert.equal(await page.evaluate('document.querySelectorAll(".playerBoard.is-readonly .phoneTile:disabled").length===25 && [...document.querySelectorAll(".phoneTile")].every(b=>b.onclick===null) && document.querySelectorAll(".mobileCategoryName").length===5'),true,`${tag}/${player}: all other players see a board without selection handlers`);
            assert.equal((await page.evaluate(measure)).outside.length,0,`${tag}/${player}: observer board fits`);
            if(process.argv.includes('--screenshots')&&player===1&&!uiTheme&&[1920,390].includes(width)) {
              const dir=path.join(REPO_ROOT,'output/player-layout');fs.mkdirSync(dir,{recursive:true});
              await page.screenshot(path.join(dir,`player-board-waiting-${width}.png`));
            }
          }
          await page.evaluate('state.turnPlayerId=playerId;render();true');await page.evaluate(settle);
          assert.equal(await page.evaluate('document.querySelectorAll(".phoneTile:not(:disabled)").length===23 && document.querySelector(".playerBoardHeader").textContent.includes("Ваша черга")'),true,`${tag}: receiving the turn unlocks only unused cells`);
          await page.evaluate('playerId=state.players[0].id;state.turnPlayerId=playerId;true');
          const longNames=sampleRound.categories.map((c,i)=>({...patch.board[i],name:i===0?'Категорія з довгою назвою про історію, культуру та незвичайні світові рекорди':c.name}));
          await page.evaluate('state.board='+JSON.stringify(longNames)+';render();true');await page.evaluate(settle);
          assert.equal(await page.evaluate(`[...document.querySelectorAll('.mobileCategoryName')].every(el=>{const r=el.getBoundingClientRect(),label=el.firstElementChild.getBoundingClientRect();return label.top>=r.top-1&&label.bottom<=r.bottom+1})`),true,`${tag}: long category names fit their headers`);
          assert.equal((await page.evaluate(measure)).outside.length,0,`${tag}: long categories remain within the app`);
        }
        checks++;
      }
      // All action states, including both answerers, share a reduced fixed box.
      for(const uiTheme of [null,'halloween']) for(const [kind,question] of [
        ['text',{...current,answerImage:'/media/surprise_tibetan_fox.jpg'}],
        ['photo',{...base.current,a:'Перевірена відповідь'}],
        ['video',{...current,questionType:'video',media:'/media/SMOKERLOL_GrandFinal_Ratatouille_500_STOP.mp4'}],
        ['audio',{...current,questionType:'audio',media:'/media/simpsons-doh.mp3',audioPlaying:false}],
        ['emoji',{...current,questionType:'emoji',emoji:'🎬 🐼 🍜'}],
      ]) {
        let fixed;
        for(const phase of ['question','buzz','answering','result']) {
          await page.evaluate('state='+JSON.stringify({...base,uiTheme,phase,current:question,buzzer:base.players[0].id,buzzOpensAt:0,revealAnswer:phase==='result'})+';render();true');await page.evaluate(settle);
          const geometry=await page.evaluate(`(()=>{const r=e=>e.getBoundingClientRect().toJSON();return {question:r(document.querySelector('.playerQuestionViewport')),media:r(document.querySelector('.playerMediaRegion')),action:r(document.querySelector('.playerAction,.playerQuestionResult')),scores:r(document.getElementById('playerCameras'))}})()`);
          const center=await page.evaluate(`(()=>{const a=document.querySelector('.playerQuestionArea').getBoundingClientRect(),q=document.querySelector('.playerQuestionViewport').getBoundingClientRect(),t=document.querySelector('.playerQuestionContent').getBoundingClientRect(),m=document.querySelector('.playerMediaRegion').getBoundingClientRect(),audio=document.getElementById('playerAudioPanel');return {expected:(a.top+a.bottom)/2,text:(t.top+t.bottom)/2,group:(q.top+m.bottom)/2,audio:audio.getBoundingClientRect().height};})()`);
          assert.ok(Math.abs((kind==='text'?center.text:center.group)-center.expected)<1,`${width}/${uiTheme}/${kind}/${phase}: content centered above fixed action: ${JSON.stringify(center)}`);
          if(kind==='audio')assert.ok(center.audio<=88.5,`${width}/${uiTheme}/${phase}: audio panel stays compact`);
          if(!fixed)fixed=geometry;else assert.deepEqual(geometry,fixed,`${width}/${uiTheme}/${kind}/${phase}: revealing the answer cannot move text/media/action/scores`);
          assert.equal((await page.evaluate(measure)).outside.length,0,`${width}/${uiTheme}/${kind}/${phase}: transition text is contained`);
          if(process.argv.includes('--screenshots')&&phase==='result'&&kind==='video'&&!uiTheme&&width===1920) {
            const dir=path.join(REPO_ROOT,'output/player-layout');fs.mkdirSync(dir,{recursive:true});await page.screenshot(path.join(dir,'player-video-result-1920.png'));
          }
        }
      }
      for(const uiTheme of [null,'halloween']) {
        const buttonMetrics=`(() => {
          const button=document.querySelector('.playerAction > #buzz,.playerAction > .playerAnswerStatus'),box=button.getBoundingClientRect(),range=document.createRange();range.selectNodeContents(button);
          const label=button.querySelector('.buzzPenaltyLabel')?.getBoundingClientRect(),timer=button.querySelector('.buzzPenaltyTimer')?.getBoundingClientRect();
          return {width:box.width,height:box.height,extra:[...button.parentElement.childNodes].some(node=>node!==button&&node.textContent.trim()),
            breaks:button.querySelectorAll('br').length,timer:button.querySelector('#penaltyTime')?.textContent,
            oneLine:!label||Math.abs(label.y+label.height/2-timer.y-timer.height/2)<1,
            overflow:[...range.getClientRects()].filter(r=>r.width&&r.height).some(r=>r.left<box.left-1||r.right>box.right+1||r.top<box.top-1||r.bottom>box.bottom+1),
            media:[...document.querySelectorAll('.playerImageRevealFrame,#playerVideo')].filter(el=>el.checkVisibility()).map(el=>{const r=el.getBoundingClientRect();return [r.x,r.y,r.width,r.height].map(n=>Math.round(n*100)/100)})};
        })()`;
        await page.evaluate('state='+JSON.stringify({...base,uiTheme})+';render();document.body.style.setProperty("--player-buzz-scale","1");true');await page.evaluate(settle);
        const fullButton=await page.evaluate(buttonMetrics);
        await page.evaluate('document.body.style.removeProperty("--player-buzz-scale");true');
        let dimensions;
        for(const mode of ['waiting','ready','scheduled','penalty','self','other']) {
          const snapshot={...base,uiTheme,phase:['self','other'].includes(mode)?'answering':mode==='ready'||mode==='scheduled'?'buzz':'question',buzzer:base.players[mode==='self'?0:1].id,buzzOpensAt:mode==='scheduled'?Date.now()+10000:0,
            players:base.players.map((p,i)=>({...p,falseStartUntil:mode==='penalty'&&i===0?Date.now()+3000:0,falseStartRemainingMs:mode==='penalty'&&i===0?3000:0}))};
          await page.evaluate('state='+JSON.stringify(snapshot)+';render();true');await page.evaluate(settle);
          const button=await page.evaluate(buttonMetrics),tag=`${width}/${uiTheme||'standard'}/${mode}`;
          assert.ok(Math.abs(button.width-fullButton.width*.75)<1&&Math.abs(button.height-fullButton.height*.75)<1,`${tag}: 25% smaller in both dimensions: full=${JSON.stringify(fullButton)}, button=${JSON.stringify(button)}`);
          assert.ok(!button.extra&&!button.overflow&&button.breaks===0&&button.oneLine,`${tag}: one line, no text underneath, all text fits`);
          if(!dimensions)dimensions=button;else assert.ok(Math.abs(button.width-dimensions.width)<.5&&Math.abs(button.height-dimensions.height)<.5,`${tag}: fixed button size`);
          assert.deepEqual(button.media,dimensions.media,`${tag}: image cannot jump between action states`);
          if(process.argv.includes('--screenshots')&&!uiTheme&&['self','other'].includes(mode)&&[1920,390].includes(width)) {
            const dir=path.join(REPO_ROOT,'output/player-layout');fs.mkdirSync(dir,{recursive:true});
            await page.screenshot(path.join(dir,`player-answering-${mode}-${width}.png`));
          }
          if(mode==='penalty') {
            await page.evaluate('new Promise(r=>setTimeout(()=>r(true),250))');
            const tick=await page.evaluate(buttonMetrics);
            assert.ok(Number(tick.timer)<Number(button.timer),`${tag}: live penalty countdown`);
            assert.ok(Math.abs(tick.width-button.width)<.5&&Math.abs(tick.height-button.height)<.5&&tick.oneLine,`${tag}: timer tick cannot resize button`);
            assert.deepEqual(tick.media,button.media,`${tag}: media stays fixed while penalty timer ticks`);
            if(process.argv.includes('--screenshots')&&!uiTheme&&[1920,390].includes(width)) {
              const dir=path.join(REPO_ROOT,'output/player-layout');fs.mkdirSync(dir,{recursive:true});
              await page.screenshot(path.join(dir,`player-false-start-${width}.png`));
            }
          }
        }
        let videoGeometry;
        for(const mode of ['waiting','self','other']) {
          await page.evaluate('state='+JSON.stringify({...base,uiTheme,phase:mode==='waiting'?'question':'answering',buzzer:base.players[mode==='self'?0:1].id,
            current:{...current,questionType:'video',media:'/media/SMOKERLOL_GrandFinal_Ratatouille_500_STOP.mp4'}})+';render();true');await page.evaluate(settle);
          const geometry=(await page.evaluate(buttonMetrics)).media;
          if(!videoGeometry)videoGeometry=geometry;else assert.deepEqual(geometry,videoGeometry,`${width}/${mode}: video cannot jump between action states`);
        }
        for(const q of ['Коротке текстове запитання?',textOnlyQuestion.q]) {
          await page.evaluate('state='+JSON.stringify({...base,uiTheme,phase:'question',current:{...current,q}})+';render();true');await page.evaluate(settle);
          const centered=await page.evaluate(`(() => {
            const area=document.querySelector('.playerQuestionViewport'),text=area.querySelector('.playerQuestionContent'),a=area.getBoundingClientRect(),t=text.getBoundingClientRect(),range=document.createRange();range.selectNodeContents(text);
            return {mode:!!document.querySelector('.playerTextOnly'),font:parseFloat(getComputedStyle(area).fontSize),vertical:Math.abs(t.y+t.height/2-a.y-a.height/2),
              horizontal:[...range.getClientRects()].filter(r=>r.width>1&&r.height>1).every(r=>Math.abs(r.x+r.width/2-a.x-a.width/2)<1),
              fits:t.top>=a.top-1&&t.bottom<=a.bottom+1};
          })()`);
          assert.ok(centered.mode&&centered.font>=28&&centered.vertical<1&&centered.horizontal&&centered.fits,`${width}: larger centered text-only question: ${JSON.stringify(centered)}`);
          assert.equal((await page.evaluate(measure)).outside.length,0,`${width}: text-only view fits`);
          if(process.argv.includes('--screenshots')&&!uiTheme&&q===textOnlyQuestion.q&&[1920,390].includes(width)) {
            const dir=path.join(REPO_ROOT,'output/player-layout');fs.mkdirSync(dir,{recursive:true});await page.screenshot(path.join(dir,`player-text-only-${width}.png`));
          }
        }
      }
      // The supplied reference uses this existing question with a blank source line.
      // Its visual flow must equal a single paragraph, also when the whole phase scales.
      for(const uiTheme of [null,'halloween']) {
        if(width>=800) await page.evaluate('document.body.style.setProperty("--player-score-height","10dvh");true');
        let paragraph;
        for(const q of [paragraphQuestion.q,paragraphQuestion.q.replace(/\s+/g,' ')]) {
          const sample={...base,uiTheme,phase:'question',activeQuestion:null,current:{...base.current,...paragraphQuestion,type:'normal',questionType:'imageReveal',q}};
          await page.evaluate('state='+JSON.stringify(sample)+';render();true');await page.evaluate(settle);
          const m=await page.evaluate(measure);
          assert.equal(m.outside.length,0,`${width}: paragraph text fits`);
          const flow=await page.evaluate(`(() => {
            const question=document.querySelector('.playerQuestionViewport'),inner=question.querySelector('.playerQuestionContent');
            const range=document.createRange();range.selectNodeContents(inner);
            return {height:question.getBoundingClientRect().height,width:question.getBoundingClientRect().width,innerWidth:inner.getBoundingClientRect().width,
              lines:[...range.getClientRects()].filter(r=>r.width>1&&r.height>1).map(r=>[r.x,r.y,r.width,r.height].map(n=>Math.round(n*100)/100))};
          })()`);
          assert.ok(Math.abs(flow.width-flow.innerWidth)<1,`${width}: question fills its parent after phase scaling`);
          if(!paragraph)paragraph=flow;
          else assert.deepEqual(flow,paragraph,`${width}: source newlines do not create visual paragraph gaps`);
        }
        if(process.argv.includes('--screenshots') && width===1366 && !uiTheme) {
          const dir=path.join(REPO_ROOT,'output/player-layout');fs.mkdirSync(dir,{recursive:true});
          await page.screenshot(path.join(dir,'player-paragraph-1366.png'));
        }
        await page.evaluate('document.body.removeAttribute("style");true');
      }
      await page.evaluate('state='+JSON.stringify(base)+';render();document.body.style.setProperty("--player-media-max-height","20dvh");true');
      await page.evaluate(settle);
      const capped=await page.evaluate(measure);
      assert.ok(capped.media[0].rect.height<=height*.20+5,`${width}: media cap remains configurable`);
      await page.evaluate('document.body.removeAttribute("style");true');
      // Fitting must preserve focus, draft values and media nodes on local updates.
      await page.evaluate('state='+JSON.stringify({...base,phase:'final_question',current,finalSeconds:30})+';render();true');
      await page.evaluate(settle);
      await page.evaluate('document.getElementById("finalAnswer").value="Моя чернетка";document.getElementById("finalAnswer").focus();window.draft=document.activeElement;state.players.reverse();PlayerLayout.update(state);true');
      await page.evaluate(settle);
      assert.equal(await page.evaluate('document.activeElement===window.draft && window.draft.value==="Моя чернетка"'),true,`${width}: focus/draft preserved`);
      await page.evaluate('document.body.style.setProperty("--player-edge","2dvh");document.body.style.setProperty("--player-score-height","7dvh");document.body.style.setProperty("--player-gap","1dvh");true');
      await page.evaluate(settle);
      const custom=await page.evaluate(measure);
      assert.ok(custom.main.left>baseline.cameras[0].left,`${width}: edge parameter changes geometry`);
      assert.equal(custom.outside.length,0,`${width}: custom parameters fit`);
      assert.ok(custom.cameras.every(c=>c.stable&&c.rect.top>=custom.main.bottom-1&&c.rect.bottom<=height+1),`${width}: custom camera geometry fits`);
      assert.equal(await page.evaluate('document.activeElement===window.draft && window.draft.value==="Моя чернетка"'),true,`${width}: custom dimensions preserve draft/focus`);
      await page.evaluate('document.body.removeAttribute("style");true');
      const exit=await page.evaluate(`(() => {
        const button=document.getElementById('leaveRoom'),emit=socket.emit,confirm=window.confirm;
        let sent=0;
        try {
          socket.emit=(event,payload,callback)=>{if(event==='leavePlayer'){sent++;callback({ok:true});}return socket;};
          window.confirm=()=>false;button.onclick();
          const cancelled=sent===0 && !!state && !button.hidden;
          window.confirm=()=>true;button.onclick();
          return {cancelled,sent,loggedOut:state===null && !joined && !!document.getElementById('join'),same:button===document.getElementById('leaveRoom'),hidden:button.hidden};
        } finally {socket.emit=emit;window.confirm=confirm;}
      })()`);
      assert.deepEqual(exit,{cancelled:true,sent:1,loggedOut:true,same:true,hidden:true},`${width}: persistent exit preserves cancel and logout behavior`);
      await page.evaluate('login("DEMO");true');await page.evaluate(settle);
      const login=await page.evaluate(measure);
      assert.equal(login.outside.length,0,`${width}: login fits`);
      assert.ok(login.leave.stable&&!login.leave.visible,`${width}: exit hidden on login`);
      assert.ok(login.cameras.every(c=>c.stable && !c.owner && !c.text),`${width}: empty stable slots after logout`);
      assert.deepEqual(page.errors,[],`${width}: browser exceptions`);
      if(process.argv.includes('--screenshots') && [1920,390].includes(width)) {
        await page.evaluate('playerId=QuizPreview.playerId;code=QuizPreview.state.code;joined=true;state='+JSON.stringify(base)+';render();true');await page.evaluate(settle);
        const dir=path.join(REPO_ROOT,'output/player-layout');fs.mkdirSync(dir,{recursive:true});
        await page.screenshot(path.join(dir,`player-${width}.png`));
      }
      await page.close();
    }
    console.log(`PASS: ${checks} silent PLAYER fixtures across 6 viewport sizes and both themes; compact scores without camera windows, no scrolling/clipping, media identity, focus and login; 12 paragraph-flow comparisons including scaled phases; percentage media size and configurable cap.`);
    console.log('MEDIA: '+JSON.stringify(mediaSizes));
  } finally {for(const p of pages)await p.close().catch(()=>{});if(browser)await browser.stop();server.stop();}
}
main().catch(e=>{console.error(e);process.exitCode=1});
