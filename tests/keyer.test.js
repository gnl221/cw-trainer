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
  assert.equal(r.k.held.size,0);assert.equal(r.k.memory.size,0);
});
