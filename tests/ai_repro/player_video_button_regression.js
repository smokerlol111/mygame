// Isolated, silent Edge reproduction of PLAYER video/button layout.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startServer, REPO_ROOT } = require('./lib/server');
const { startEdge } = require('./lib/edge');

async function main() {
  const server = await startServer();
  let browser;
  const pages = [];
  try {
    browser = await startEdge({ muteAudio: true });
    const game = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'games/league_of_legends_special.json'), 'utf8'));
    const question = game.rounds[1].categories[2].questions[3];
    const dir = path.join(REPO_ROOT, 'output/player-video-button');
    fs.mkdirSync(dir, {recursive: true});
    let checks = 0;
    for (const [width, height] of [[1200, 647], [1920, 1080], [1366, 768], [1280, 720], [390, 844], [360, 640], [844, 390]]) {
      const page = await browser.page(server.url + '/play?preview=halloween&theme=standard&view=photo', width, height, {
        ready: 'document.readyState==="complete" && typeof state!=="undefined" && !!document.getElementById("buzz")',
      });
      pages.push(page);
      const players = await page.evaluate('JSON.parse(JSON.stringify(state.players))');
      await page.evaluate(`window.fixedVideo=document.getElementById('playerVideo');state.uiTheme=null;state.players=state.players.slice(0,1);state.phase='question';state.current={...state.current,...${JSON.stringify(question)},type:'normal',questionType:'video',videoPlaying:false};render();true`);
      for (const uiTheme of [null, 'halloween']) for (const mode of ['waiting', 'ready', 'self', 'other']) {
      await page.evaluate(`state.uiTheme=${JSON.stringify(uiTheme)};state.players=${JSON.stringify(mode === 'other' ? players : players.slice(0, 1))};state.phase=${JSON.stringify(mode==='waiting'?'question':mode==='ready'?'buzz':'answering')};state.buzzer=${JSON.stringify(players[mode==='other'?1:0].id)};state.buzzOpensAt=0;render();true`);
      await page.evaluate('(async()=>{await document.fonts.ready;await new Promise(r=>setTimeout(r,100));return true})()');
      const measurement = await page.evaluate(`(() => {
        const button=document.querySelector('#buzz,.playerAnswerStatus'),app=document.getElementById('app'),video=document.getElementById('playerVideo');
        const range=document.createRange();range.selectNodeContents(button);
        return {viewport:[innerWidth,innerHeight],app:app.getBoundingClientRect().toJSON(),video:video.getBoundingClientRect().toJSON(),button:button.getBoundingClientRect().toJSON(),text:button.textContent,textRects:[...range.getClientRects()].filter(r=>r.width&&r.height).map(r=>r.toJSON()),transform:document.querySelector('.playerFitContent').style.transform,persistentVideo:video===window.fixedVideo};
      })()`);
      assert.deepEqual(page.errors, []);
      const tag = `${width}x${height}/${uiTheme || 'standard'}/${mode}`;
      assert.ok(measurement.textRects.some(r => r.height >= 12 && r.width >= 40), `${tag}: button label must remain readable: ${JSON.stringify(measurement)}`);
      const box = measurement.button;
      assert.ok(measurement.textRects.every(r=>r.left>=box.left-1&&r.right<=box.right+1&&r.top>=box.top-1&&r.bottom<=box.bottom+1), `${tag}: complete label inside button`);
      assert.ok(box.top>=measurement.app.top-1&&box.bottom<=measurement.app.bottom+1, `${tag}: button inside panel`);
      assert.ok(measurement.persistentVideo, `${tag}: video element retained`);
      if (mode === 'ready') {
        const sent = await page.evaluate(`(() => {let sent;const emit=socket.emit;try{socket.emit=(event,payload)=>{sent={event,...payload}};document.getElementById('buzz').onpointerdown();return sent}finally{socket.emit=emit}})()`);
        assert.equal(sent.event, 'buzz', `${tag}: button sends BUZZ`);
        assert.ok(Number.isFinite(sent.pressedAtServerTime), `${tag}: timestamp retained`);
      }
      if(!uiTheme&&[1920,390].includes(width)&&mode==='ready') await page.screenshot(path.join(dir, `video-ready-${width}.png`));
      checks++;
      }
      await page.close(); pages.pop();
    }
    console.log(`PASS: ${checks} KT Rolster video states: readable button/status, contained text, working BUZZ, persistent video across 7 sizes and 2 themes`);
  } finally {
    for (const page of pages) await page.close();
    browser?.stop();server.stop();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1});
