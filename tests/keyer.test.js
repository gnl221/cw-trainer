const test = require("node:test");
const assert = require("node:assert/strict");
const {PaddleKeyer} = require("../static/keyer.js");
function rig(mode="iambic_a") {
  let pending=null, idle=0, emitted=[], clock=0, edges=[];
  const k=new PaddleKeyer({
    unitMs:()=>60,mode:()=>mode,now:()=>clock,
    onKeyDown:()=>edges.push("down"),onKeyUp:()=>edges.push("up"),
    onElement:(symbol,duration)=>emitted.push([symbol,duration]),
    onIdle:()=>idle++,
    setTimer:(fn,ms)=>{pending={fn,ms};return 1;},
    clearTimer:()=>pending=null
  });
  return {k,emitted,edges,advance(ms){clock+=ms;},next(){const p=pending;pending=null;clock+=p.ms;p.fn();return p.ms;},idle:()=>idle};
}
test("tap of dit and dah uses 1:3 timing and one-unit element gap",()=>{
  const r=rig();r.k.press(".");r.k.release(".");assert.equal(r.next(),120);
  r.k.press("-");r.k.release("-");assert.equal(r.next(),240);
  assert.deepEqual(r.emitted,[[".",60],["-",180]]);assert.equal(r.idle(),2);
});
test("holding a paddle repeats, release ends repeat",()=>{
  const r=rig();r.k.press(".");r.next();r.next();r.k.release(".");r.next();
  assert.deepEqual(r.emitted.map(x=>x[0]),[".",".","."]);assert.equal(r.idle(),1);
});
test("Iambic A alternates and stops on release during either element",()=>{
  for(const first of [".","-"]){
    const other=first==="."?"-":".", r=rig("iambic_a");
    r.k.press(first);r.k.press(other);r.next();r.next();
    r.k.release(other);r.k.release(first);r.next();
    assert.deepEqual(r.emitted.map(x=>x[0]),[first,other,first]);
    assert.equal(r.idle(),1);
  }
});
test("Iambic B adds exactly one opposite element on squeeze release",()=>{
  for(const first of [".","-"]){
    const other=first==="."?"-":".",r=rig("iambic_b");
    r.k.press(first);r.k.press(other);r.next();r.next();
    r.k.release(first);r.k.release(other);r.next();r.next();
    assert.deepEqual(r.emitted.map(x=>x[0]),[first,other,first,other]);
    assert.equal(r.idle(),1);
  }
});
test("short squeeze released before next element distinguishes A from B",()=>{
  for(const mode of ["iambic_a","iambic_b"]){
    const r=rig(mode);
    r.k.press("-");r.k.press(".");r.k.release(".");r.k.release("-");r.next();
    if(mode==="iambic_b")r.next();
    assert.equal(r.emitted.map(x=>x[0]).join(""),mode==="iambic_a"?"-":"-.");
  }
});
test("brief opposite paddle closure while the first is still held is remembered",()=>{
  for(const mode of ["iambic_a","iambic_b"]){
    const r=rig(mode);
    r.k.press("-");r.k.press(".");r.k.release(".");r.next();
    r.k.release("-");r.next();
    assert.deepEqual(r.emitted.map(x=>x[0]),["-","."]);
  }
});
test("single paddle repeats in B without adding an opposite tail",()=>{
  const r=rig("iambic_b");r.k.press(".");r.next();r.k.release(".");r.next();
  assert.equal(r.emitted.map(x=>x[0]).join(""),"..");
});
test("forced release never adds a B tail, physical release does",()=>{
  const r=rig("iambic_b");r.k.press(".");r.k.press("-");r.k.releaseAll();r.next();
  assert.equal(r.emitted.map(x=>x[0]).join(""),".");
  r.k.press(".");r.k.press("-");r.k.release(".");r.k.release("-");r.k.releaseAll();r.next();r.next();
  assert.equal(r.emitted.map(x=>x[0]).join(""),"..-");
});
test("reset clears pressed paddles and memory",()=>{
  const r=rig();r.k.press("-");r.k.press(".");r.k.reset();assert.equal(r.k.busy,false);
  assert.equal(r.k.held.size,0);assert.equal(r.k.memory.length,0);
});


test("browser-native timers retain the Window receiver",()=>{
  const vm=require("node:vm");
  const fs=require("node:fs");
  const source=fs.readFileSync(require.resolve("../static/keyer.js"),"utf8");
  let callback=null, symbols=[];
  const window={
    setTimeout(fn){assert.equal(this,window);callback=fn;return 1;},
    clearTimeout(){assert.equal(this,window);callback=null;}
  };
  vm.runInNewContext(source,{window,setTimeout:window.setTimeout,clearTimeout:window.clearTimeout});
  const keyer=new window.PaddleKeyer({unitMs:()=>60,onElement:s=>symbols.push(s),onIdle:()=>{}});
  keyer.press(".");keyer.release(".");keyer.press("-");keyer.release("-");
  callback();assert.deepEqual(symbols,[".","-"]);
  keyer.reset();assert.equal(callback,null);
});
test("rapid discrete taps are queued in original order, including repeated dits",()=>{
  const r=rig();
  for(const symbol of "-..-"){r.k.press(symbol);r.k.release(symbol);}
  r.next();r.next();r.next();r.next();
  assert.equal(r.emitted.map(x=>x[0]).join(""),"-..-");
  assert.equal(r.idle(),1);
});
test("manual submission releases held paddles without dropping the queued taps",()=>{
  const r=rig();r.k.press("-");r.k.release("-");r.k.press(".");r.k.release(".");
  r.k.press(".");r.k.releaseAll();r.next();r.next();r.next();
  assert.equal(r.emitted.map(x=>x[0]).join(""),"-..");
  assert.equal(r.idle(),1);
});
test("reset from an element callback cancels its scheduled tick",()=>{
  let scheduled=null;let k;
  k=new PaddleKeyer({unitMs:()=>60,onElement:()=>k.reset(),onIdle:()=>{},
    setTimer:fn=>{scheduled=fn;return 1;},clearTimer:()=>scheduled=null});
  k.press(".");assert.equal(scheduled,null);assert.equal(k.busy,false);
});

test("pausing retains queued taps and clears held paddles",()=>{
  const r=rig();r.k.press("-");r.k.release("-");r.k.press(".");r.k.release(".");
  r.k.press(".");r.k.suspend();
  assert.equal(r.k.busy,false);assert.equal(r.k.held.size,0);
  assert.equal(r.k.memory.length,2);r.k.resume();r.next();r.next();
  assert.deepEqual(r.emitted.map(x=>x[0]),["-",".","."]);
});

test("straight key sounds while held, classifies measured durations on release",()=>{
  const r=rig("straight");
  r.k.press(".");r.advance(60);r.k.press("."); // repeated down must not reset time
  assert.equal(r.k.straightDown,true);assert.deepEqual(r.emitted,[]);
  r.k.release(".");r.k.press(".");r.advance(180);r.k.release(".");
  assert.deepEqual(r.emitted,[[".",60],["-",180]]);
  assert.deepEqual(r.edges,["down","up","down","up"]);assert.equal(r.idle(),2);
});
test("straight key duration threshold is two dit units and dah paddle is ignored",()=>{
  const r=rig("straight");r.k.press("-");r.advance(500);r.k.release("-");
  assert.deepEqual(r.edges,[]);
  for(const ms of [119,120]){r.k.press(".");r.advance(ms);r.k.release(".");}
  assert.deepEqual(r.emitted,[[".",119],["-",120]]);
});
test("straight key cancellation, pause, reset do not decode incomplete marks",()=>{
  const r=rig("straight");
  for(const method of ["releaseAll","suspend","reset"]){
    r.k.press(".");r.advance(100);r.k[method]();r.k.release(".");
    assert.equal(r.k.busy,false);assert.equal(r.k.straightDown,false);
  }
  assert.deepEqual(r.emitted,[]);assert.deepEqual(r.edges,["down","up","down","up","down","up"]);
});
