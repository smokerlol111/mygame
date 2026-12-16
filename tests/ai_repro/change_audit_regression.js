const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {io}=require('socket.io-client');
const {JSDOM}=require('jsdom');
const {startFixture}=require('./lib/player-obs-fixture');
async function malformedCommands(){
  const server=await startFixture(),socket=io(server.url,{transports:['websocket'],reconnection:false});
  try{
    await new Promise((r,j)=>{socket.once('connect',r);socket.once('connect_error',j);});
    for(const event of ['cameraSubscribe','cameraPrepare','cameraPublisherConnect','cameraStop','cameraControl','cameraReceiverStatus']){
      const response=await socket.timeout(1200).emitWithAck(event,{code:{toString:null}}).catch(()=>null);
      const health=await fetch(server.url+'/health').then(r=>r.ok).catch(()=>false);
      assert.equal(health,true,event+': malformed room must never terminate the server');
      assert.equal(response?.ok,false,event+': malformed room is rejected');
    }
    console.log('PASS audit: malformed camera room payloads are rejected without terminating the server');
  }finally{socket.disconnect();server.stop();}
}
function latePublisherAck(){
  const dom=new JSDOM(fs.readFileSync(path.resolve('public/camera-publish.html'),'utf8'),{url:'https://quiz.test/camera#room=ABCD&ticket=test',runScripts:'outside-only'});
  try{
    const handlers=new Map();let ack;
    const socket={connected:true,on:(event,fn)=>handlers.set(event,fn),timeout(){return this;},emit(event,p,cb){if(event==='cameraPublisherConnect')ack=cb;},disconnect(){}};
    dom.window.io=()=>socket;dom.window.eval(fs.readFileSync(path.resolve('public/camera-publish.js'),'utf8'));
    dom.window.document.getElementById('startCamera').click();assert.equal(typeof ack,'function');
    handlers.get('cameraPublisherStop')({reason:'HOST revoked capture'});
    ack(null,{ok:true,pushURL:'https://vdo.ninja/?push=stub&audiodevice=0'});
    assert.equal(dom.window.document.querySelectorAll('#publisher iframe').length,0,'late start acknowledgement must not restart capture after HOST stop');
    console.log('PASS audit: stale camera acknowledgement cannot recreate capture after HOST stop');
  }finally{dom.window.close();}
}
async function keylessHostData(){
 const server=await startFixture({HOST_KEY:''}),socket=io(server.url,{transports:['websocket'],reconnection:false});
 try{
  await new Promise((r,j)=>{socket.once('connect',r);socket.once('connect_error',j);});
  const hostToken='audit-room-only-host',room=await socket.timeout(3000).emitWithAck('createRoom',{hostToken,gameId:'general-knowledge'});assert.equal(room.ok,true);
  const read=(id,headers={})=>fetch(server.url+'/games/'+id+'.json',{headers}).then(r=>r.json());
  const safe=g=>g.rounds[0].categories[0].questions.every(q=>Object.keys(q).every(k=>k==='value'));
  assert.equal(safe(await read('general-knowledge')),true);
  assert.equal(safe(await read('general-knowledge',{'X-Quiz-Room':room.code,'X-Quiz-Host-Token':'wrong'})),true);
  assert.equal(safe(await read('general-knowledge',{'X-Quiz-Room':room.code,'X-Quiz-Host-Token':hostToken})),false,'authenticated room HOST receives full game settings');
  assert.equal(safe(await read('kinohardkor',{'X-Quiz-Room':room.code,'X-Quiz-Host-Token':hostToken})),true,'room HOST cannot read a different game');
  await socket.timeout(3000).emitWithAck('closeRoom',{code:room.code});
  assert.equal(safe(await read('general-knowledge',{'X-Quiz-Room':room.code,'X-Quiz-Host-Token':hostToken})),true,'closed-room token loses HTTP access');
  console.log('PASS audit: keyless HOST game-data access is room-scoped; anonymous, wrong, cross-game and closed-room credentials remain metadata-only');
 }finally{socket.disconnect();server.stop();}
}
(async()=>{let failures=0;for(const fn of [malformedCommands,latePublisherAck,keylessHostData])try{await fn();}catch(e){failures++;console.error(e.message);}if(failures)process.exitCode=1;})();
