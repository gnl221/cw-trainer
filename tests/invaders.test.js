const {test}=require("node:test");
const assert=require("node:assert/strict");
const {InvadersGame}=require("../static/invaders.js");

test("unique selectable columns, target characters limited to pool",()=>{
  const g=new InvadersGame({pool:"AABCDU",random:()=>0.3});
  assert.equal(g.columns.length,5);
  assert.equal(new Set(g.columns.map(c=>c.label)).size,5);
  assert.ok(g.columns.some(c=>c.id===g.enemies[0].column));
  assert.ok(g.pool.includes(g.enemies[0].character));
});
test("requires two commands and eliminates exactly 50 invaders to win",()=>{
  const g=new InvadersGame({pool:"AU",random:()=>0.8});
  for(let i=0;i<50;i++){
    const target=g.enemies[0];
    assert.equal(g.command(g.columns[target.column].label).kind,"move");
    assert.equal(g.score,i);
    assert.equal(g.ship,target.column);
    assert.equal(g.command(target.character).kind,i===49?"win":"hit");
    assert.equal(g.score,i+1);
    assert.equal(g.selected,null);
  }
  assert.equal(g.status,"won");assert.equal(g.spawned,50);
  assert.equal(g.enemies.length,0);assert.equal(g.command("A").kind,"inactive");
});
test("empty columns move without firing; incorrect commands send ship to dock",()=>{
  const g=new InvadersGame({pool:"AU",random:()=>0.8});
  const enemy=g.enemies[0];
  assert.equal(g.command("Z").kind,"miss");assert.equal(g.ship,null);assert.equal(g.selected,null);
  const empty=g.columns.find(c=>c.id!==enemy.column);
  assert.equal(g.command(empty.label).kind,"move");assert.equal(g.ship,empty.id);assert.equal(g.selected,null);
  assert.equal(g.misses,1);
  assert.equal(g.command(g.columns[enemy.column].label).kind,"move");
  assert.equal(g.command(enemy.character==="A"?"U":"A").kind,"miss");
  assert.equal(g.selected,null);assert.equal(g.ship,null);
  assert.equal(g.score,0);assert.equal(g.misses,2);
});
test("each physical lane rotates after its own second kill, preserving enemies and distinct labels",()=>{
  const g=new InvadersGame({pool:"ABCDEFG",random:()=>0,goal:6});
  const lane=g.columns[0],old=lane.label;
  g.enemies=[{id:1,column:0,character:"A",y:.5},{id:2,column:0,character:"B",y:.3},{id:3,column:0,character:"C",y:.1}];
  g.spawned=3;
  g.command(lane.label);g.command("A");assert.equal(lane.label,old);
  g.command(lane.label);g.command("B");assert.notEqual(lane.label,old);
  assert.equal(g.enemies[0].column,0);assert.equal(g.enemies[0].character,"C");
  assert.equal(new Set(g.columns.map(c=>c.label)).size,g.columns.length);
  assert.equal(g.ship,0);assert.equal(g.selected,null);assert.equal(lane.kills,2);
});
test("rotating a full pool swaps labels, but single-character pools can only retain the label",()=>{
  const g=new InvadersGame({pool:"MK",random:()=>0});
  const prev=g.columns.map(c=>c.label);
  assert.equal(g.rotate(0),true);assert.deepEqual(g.columns.map(c=>c.label),prev.reverse());
  const solo=new InvadersGame({pool:"M"});assert.equal(solo.rotate(0),false);
});
test("fires at lowest invader in selected column",()=>{
  const g=new InvadersGame({pool:"A",random:()=>0});
  g.advance(g.interval*2);
  assert.equal(g.enemies.length,2);
  const lowest=g.enemies[0],other=g.enemies[1];
  g.command("A");assert.equal(g.target().id,lowest.id);
  assert.equal(g.command("A").kind,"hit");
  assert.equal(g.enemies[0].id,other.id);
});
test("descent, spawn limits, pause and loss",()=>{
  const g=new InvadersGame({pool:"AB",goal:2,random:()=>0});
  g.advance(g.interval);assert.equal(g.enemies.length,2);
  const position=g.enemies[0].y;
  g.pause();g.advance(100000);assert.equal(g.enemies[0].y,position);
  assert.equal(g.command("A").kind,"inactive");
  g.resume();g.advance(g.descent);assert.equal(g.status,"lost");
  assert.equal(g.spawned,2);assert.equal(g.score,0);
});
test("slower WPM scales descent and spawn cadence; difficulty matters",()=>{
  const normal=new InvadersGame({pool:"MK",wpm:20});
  const slower=new InvadersGame({pool:"MK",wpm:10});
  const fast=new InvadersGame({pool:"MK",difficulty:"fast"});
  assert.equal(slower.descent,normal.descent*2);
  assert.equal(slower.interval,normal.interval*2);
  assert.ok(fast.descent<normal.descent);
});
