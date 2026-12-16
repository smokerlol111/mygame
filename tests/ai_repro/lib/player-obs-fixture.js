// Test-only IPC fixtures and counters. Never adds a production HTTP endpoint.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {fork}=require('node:child_process');
const {REPO_ROOT,REPLAY_CATALOG}=require('./server');
async function startFixture(overrides={}) {
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'smokerlol-player-obs-'));
  const env={...process.env,...overrides,HOST_KEY:overrides.HOST_KEY??'player-obs-test-host',GAMES_INDEX_FILE:REPLAY_CATALOG,PLAYER_OBS_ENABLED:overrides.PLAYER_OBS_ENABLED??'true',VDO_NINJA_ENABLED:'true',DATA_DIR:directory,PUBLIC_URL:'',FUNNEL_URL_FILE:path.join(directory,'no-funnel')};
  for(const key of ['DATABASE_URL','PGSSL','DISCORD_BOT_TOKEN','DISCORD_GUILD_ID','DISCORD_VOICE_CHANNEL_ID'])delete env[key];
  const child=fork(__filename,[],{cwd:REPO_ROOT,env,silent:true});let output='';child.stderr.on('data',d=>output+=d);
  const pending=new Map();let serial=0;
  const ready=new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(new Error('Fixture startup timed out: '+output)),10000);child.once('message',msg=>{clearTimeout(timeout);resolve(msg.url);});child.once('exit',()=>{clearTimeout(timeout);reject(new Error('Fixture exited: '+output));});});
  child.on('message',msg=>{if(pending.has(msg.id)){pending.get(msg.id)(msg.value);pending.delete(msg.id);}});
  const url=await ready;
  return {url,directory,pid:child.pid,ask:message=>new Promise(resolve=>{const id=++serial;pending.set(id,resolve);child.send({...message,id});}),stop(){child.kill();const target=path.resolve(directory);if(target.startsWith(path.resolve(os.tmpdir())+path.sep)&&path.basename(target).startsWith('smokerlol-player-obs-'))try{fs.rmSync(target,{recursive:true,force:true});}catch{}}};
}
if(require.main===module){
  const {monitorEventLoopDelay}=require('node:perf_hooks');
  const loop=monitorEventLoopDelay({resolution:10});loop.enable();
  const {createApplication}=require('../../../server/app');
  const runtime=createApplication({rootDir:REPO_ROOT});
  let websocketBytes=0,httpBytes=0,packets=0;
  runtime.io.on('connection',socket=>socket.conn.on('packetCreate',packet=>{if(packet.type==='message'){websocketBytes+=Buffer.byteLength(String(packet.data||''));packets++;}}));
  runtime.server.prependListener('request',(_,res)=>{const write=res.write,end=res.end;res.write=function(chunk,...rest){if(chunk)httpBytes+=Buffer.byteLength(chunk);return write.call(this,chunk,...rest);};res.end=function(chunk,...rest){if(chunk)httpBytes+=Buffer.byteLength(chunk);return end.call(this,chunk,...rest);};});
  runtime.server.listen(0,'127.0.0.1',()=>process.send({url:'http://127.0.0.1:'+runtime.server.address().port}));
  process.on('message',msg=>{
    const room=runtime.rooms.get(msg.code);
    let value;
    if(msg.action==='fixture'&&room){Object.assign(room,msg.fields||{});if(msg.locked)room.answeringLocked=new Set(msg.locked);for(const item of msg.players||[]){const p=room.players.find(x=>x.id===item.id);if(p)Object.assign(p,item.fields);}runtime.emitState(room);value={ok:true};}
    if(msg.action==='records')value=room?{players:room.players.map(p=>({id:p.id,socketId:p.socketId,connected:p.connected,keyHash:crypto.createHash('sha256').update(p.key).digest('hex'),rtt:p.networkRttMs,jitter:p.networkJitterMs,samples:p.syncSamples})),audience:room.audience.length}:null;
    if(msg.action==='metrics'){value={cpu:process.cpuUsage(),rss:process.memoryUsage().rss,heap:process.memoryUsage().heapUsed,websocketBytes,httpBytes,packets,sockets:runtime.io.sockets.sockets.size,rooms:runtime.rooms.size,eventLoop:{meanMs:Number.isFinite(loop.mean)?loop.mean/1e6:0,p95Ms:loop.percentile(95)/1e6,maxMs:loop.max/1e6}};loop.reset();}
    process.send({id:msg.id,value});
  });
}else module.exports={startFixture};
