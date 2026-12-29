const test = require("node:test");
const assert = require("node:assert/strict");
const {PaddleKeyer} = require("../static/keyer.js");
function rig() {
  let pending=null, idle=0, emitted=[];
  const k=new PaddleKeyer({
    unitMs:()=>60,
    onElement:(symbol,duration)=>emitted.push([symbol,duration]),
    onIdle:()=>idle++,
    setTimer:(fn,ms)=>{pending={fn,ms};return 1;},
    clearTimer:()=>pending=null
  });
  return {k,emitted,next(){const p=pending;pending=null;p.fn();return p.ms;},idle:()=>idle};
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
test("squeezing paddles alternates and short opposite taps are remembered",()=>{
  const r=rig();r.k.press(".");r.k.press("-");r.next();r.next();r.k.release(".");r.k.release("-");r.next();
  assert.deepEqual(r.emitted.map(x=>x[0]),[".","-","."]);
  r.k.press("-");r.k.press(".");r.k.release(".");r.k.release("-");r.next();r.next();
  assert.deepEqual(r.emitted.map(x=>x[0]),[".","-",".","-","."]);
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
  const r=rig();r.k.press("-");r.k.press(".");r.k.release(".");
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
  const r=rig();r.k.press("-");r.k.press(".");r.k.release(".");
  r.k.press(".");r.k.suspend();
  assert.equal(r.k.busy,false);assert.equal(r.k.held.size,0);
  assert.equal(r.k.memory.length,2);r.k.resume();r.next();r.next();
  assert.deepEqual(r.emitted.map(x=>x[0]),["-",".","."]);
});
