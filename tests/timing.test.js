const test=require("node:test");
const assert=require("node:assert/strict");
const {ResponseClock}=require("../static/timing.js");

test("response clock excludes paused and pre-prompt audio time",()=>{
  let now=0;const c=new ResponseClock(()=>now);
  now=500;assert.equal(c.elapsed(),0);
  c.resume();now=900;c.pause();assert.equal(c.elapsed(),400);
  now=5000;assert.equal(c.elapsed(),400);
  c.resume();now=5250;assert.equal(c.elapsed(),650);
  c.pause();now=6200;assert.equal(c.elapsed(),650);
  c.reset();assert.equal(c.elapsed(),0);
});
test("clock is monotonic and pause/resume are idempotent",()=>{
  let now=100;const c=new ResponseClock(()=>now);
  c.resume();now=160;c.resume();now=200;c.pause();now=1000;c.pause();
  assert.equal(c.elapsed(),100);
});
