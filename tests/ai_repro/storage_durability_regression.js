const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { createJSONStore } = require('../../server/storage/json-file');
function fixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'smokerlol-durable-'));
  t.after(()=>{if(path.resolve(dir).startsWith(path.resolve(os.tmpdir())+path.sep)&&path.basename(dir).startsWith('smokerlol-durable-'))fs.rmSync(dir,{recursive:true,force:true});});
  return {dir,file:path.join(dir,'seasons.json')};
}
function loadStorage(t,dir) {
  const oldDir=process.env.DATA_DIR,oldDB=process.env.DATABASE_URL;
  process.env.DATA_DIR=dir;delete process.env.DATABASE_URL;delete require.cache[require.resolve('../../storage')];
  t.after(()=>{if(oldDir===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=oldDir;if(oldDB===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=oldDB;delete require.cache[require.resolve('../../storage')];});
  return require('../../storage');
}
test('fresh store and every committed mutation retain a valid previous backup',async t=>{
  const {dir,file}=fixture(t),storage=loadStorage(t,dir);await storage.init();
  const first=fs.readFileSync(file,'utf8');assert.equal(fs.readFileSync(file+'.bak','utf8'),first);
  const season=(await storage.listSeasons())[0];
  await storage.saveGame({seasonId:season.id,roomCode:'ABCD',gameId:'test',title:'Test',results:[{name:'A',score:700}]});
  assert.equal(fs.readFileSync(file+'.bak','utf8'),first);assert.equal(JSON.parse(fs.readFileSync(file)).games.length,1);
  assert.deepEqual(fs.readdirSync(dir).sort(),['seasons.json','seasons.json.bak']);
});
test('corrupt or invalid JSON stops initialization without modifying main or backup',async t=>{
  for(const content of ['{broken','null','[]','{}','{"seasons":{},"games":[]}',JSON.stringify({seasons:[],games:[{id:'orphan',seasonId:'missing',results:[]}]}),JSON.stringify({seasons:[{id:'s'},{id:'s'}],games:[]})]){
    const {dir,file}=fixture(t),backup='{"seasons":[],"games":[]}';fs.writeFileSync(file,content);fs.writeFileSync(file+'.bak',backup);
    const storage=loadStorage(t,dir);await assert.rejects(storage.init(),/Запуск зупинено/);
    assert.equal(fs.readFileSync(file,'utf8'),content);assert.equal(fs.readFileSync(file+'.bak','utf8'),backup);
  }
});
test('loading an existing valid store creates its missing backup without rewriting history',async t=>{
  const {dir,file}=fixture(t),original=JSON.stringify({seasons:[{id:'legacy',name:'Legacy',status:'active'}],games:[]});fs.writeFileSync(file,original);
  const storage=loadStorage(t,dir);await storage.init();assert.equal(fs.readFileSync(file,'utf8'),original);assert.equal(fs.readFileSync(file+'.bak','utf8'),original);
});
test('a missing main file with an existing backup never initializes an empty replacement',async t=>{
  const {dir,file}=fixture(t),backup='{"seasons":[],"games":[]}';fs.writeFileSync(file+'.bak',backup);
  const storage=loadStorage(t,dir);await assert.rejects(storage.init(),/Основний файл сховища відсутній/);
  assert.equal(fs.existsSync(file),false);assert.equal(fs.readFileSync(file+'.bak','utf8'),backup);
});
test('failed main replacement preserves on-disk data, rolls memory back and permits retry',async t=>{
  const {dir,file}=fixture(t),storage=loadStorage(t,dir);await storage.init();const before=fs.readFileSync(file,'utf8'),season=(await storage.listSeasons())[0];
  const rename=fs.renameSync;fs.renameSync=(from,to)=>{if(to===file)throw Error('injected rename failure');return rename(from,to);};
  const game={seasonId:season.id,roomCode:'FAIL',gameId:'test',title:'Test',results:[{name:'A',score:42}]};
  try{await assert.rejects(storage.saveGame(game),/injected rename failure/);}finally{fs.renameSync=rename;}
  assert.equal(fs.readFileSync(file,'utf8'),before);assert.equal(fs.readFileSync(file+'.bak','utf8'),before);
  assert.equal((await storage.seasonDetails(season.id)).games.length,0);assert.ok(!fs.readdirSync(dir).some(n=>n.endsWith('.tmp')));
  await storage.saveGame(game);assert.equal((await storage.seasonDetails(season.id)).games.length,1);
});
test('interrupted temporary-file write leaves originals and backup unchanged',t=>{
  const {file}=fixture(t),store=createJSONStore(file),before={seasons:[],games:[]};store.write(before);
  const original=fs.readFileSync(file),backup=fs.readFileSync(file+'.bak'),write=fs.writeFileSync;
  fs.writeFileSync=(target,bytes,...args)=>{if(typeof target==='number'){write(target,Buffer.from(bytes).subarray(0,5),...args);throw Error('injected partial write');}return write(target,bytes,...args);};
  try{assert.throws(()=>store.write({seasons:[{id:'new'}],games:[]}),/injected partial write/);}finally{fs.writeFileSync=write;}
  assert.deepEqual(fs.readFileSync(file),original);assert.deepEqual(fs.readFileSync(file+'.bak'),backup);
  assert.ok(!fs.readdirSync(path.dirname(file)).some(n=>n.endsWith('.tmp')));
});
test('external corruption during runtime cannot overwrite the good backup or leak a failed mutation into memory',async t=>{
  const {dir,file}=fixture(t),storage=loadStorage(t,dir);await storage.init();const season=(await storage.listSeasons())[0],backup=fs.readFileSync(file+'.bak');
  fs.writeFileSync(file,'{broken');
  await assert.rejects(storage.saveGame({seasonId:season.id,roomCode:'BAD',results:[{name:'A',score:9}]}));
  assert.equal(fs.readFileSync(file,'utf8'),'{broken');assert.deepEqual(fs.readFileSync(file+'.bak'),backup);assert.equal((await storage.seasonDetails(season.id)).games.length,0);
});
test('public season projection excludes pending games and derived leaderboard/champion values',async t=>{
  const {dir}=fixture(t),storage=loadStorage(t,dir);await storage.init();const season=(await storage.listSeasons())[0];
  await storage.saveGame({seasonId:season.id,roomCode:'HIDE',results:[{name:'Unannounced',score:918273}],isGrandFinal:true});
  assert.ok(JSON.stringify(await storage.publicData()).includes('918273'));
  const masked=await storage.publicData({excludeRoomCodes:()=>['HIDE']});assert.ok(!JSON.stringify(masked).includes('918273'));assert.equal(masked.seasons[0].games.length,0);assert.equal(masked.seasons[0].leaderboard.length,0);
});
