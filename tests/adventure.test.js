const {test}=require("node:test");
const assert=require("node:assert/strict");
const {RiverGame}=require("../static/river.js");
const {MazeGame,directions}=require("../static/maze.js");
test("river reachable spots are only in adjacent row; invalid or distant jumps restart",()=>{
  const g=new RiverGame({pool:"MK",random:()=>.5,lateral:false});
  const targets=g.reachable();assert.ok(targets.length);
  assert.ok(targets.every(t=>t.row===1&&Math.abs(t.x-g.x)<=g.reach));
  assert.equal(g.command(targets[0].char).kind,"hit");assert.equal(g.row,1);
  assert.equal(g.command("?").kind,"miss");assert.equal(g.row,0);assert.equal(g.falls,1);
});
test("river log carries frog, pause freezes position, offscreen resets",()=>{
  const g=new RiverGame({pool:"MK",random:()=>.5,lateral:false});
  g.command(g.reachable()[0].char);const before=g.x;
  g.pause();g.advance(1000);assert.equal(g.x,before);
  g.resume();g.advance(1000);assert.notEqual(g.x,before);
  const result=g.advance(100000);assert.equal(result.kind,"miss");assert.equal(g.row,0);assert.equal(g.falls,1);
});
test("river completes crossings and lateral command pair becomes harder",()=>{
  const g=new RiverGame({pool:"MK",random:()=>.5,levels:2});
  assert.deepEqual(g.controls,{left:"E",right:"T"});
  const before=g.x;g.command("E");assert.ok(g.x<before);g.resetFrog();
  for(let n=0;n<2;n++){
    for(let i=0;i<=g.rows;i++){const next=g.reachable()[0];assert.ok(next);g.command(next.char);}
    if(n===0){assert.equal(g.status,"level_complete");assert.equal(g.nextLevel(),true);assert.deepEqual(g.controls,{left:"I",right:"M"});}
  }
  assert.equal(g.status,"won");
});
test("river never assigns reserved lateral code to a spot",()=>{
  for(const pool of ["ET","MK","ETIMANSO","E"]){
    const g=new RiverGame({pool,random:()=>.5});
    assert.ok(g.labels.length);assert.ok(g.labels.every(c=>c!==g.controls.left&&c!==g.controls.right));
  }
});
function solve(g){
  const queue=[[0,[]]],seen=new Set([0]);
  for(let i=0;i<queue.length;i++){
    const [pos,path]=queue[i];if(pos===g.exit)return path;
    for(const dir of directions){
      const next=g.neighbor(pos,dir);
      if(next!==null&&!(g.cells[pos]&dir.bit)&&!seen.has(next)){seen.add(next);queue.push([next,[...path,dir]]);}
    }
  }
}
test("maze generates connected solvable passages and symmetric walls",()=>{
  for(const size of [7,9,11]){
    const g=new MazeGame({pool:"MK",size,random:()=>.25});
    assert.equal(new Set(Object.values(g.mapping)).size,4);assert.deepEqual(g.extra,["E","T"]);
    for(let i=0;i<g.cells.length;i++)for(const d of directions){
      const next=g.neighbor(i,d);
      if(next!==null)assert.equal(Boolean(g.cells[i]&d.bit),Boolean(g.cells[next]&d.opposite));
      else assert.ok(g.cells[i]&d.bit);
    }
    const path=solve(g);assert.ok(path.length);
    for(const d of path)g.command(g.mapping[d.key]);
    assert.equal(g.status,"won");assert.equal(g.position,g.exit);
  }
});
test("maze changes every direction after five successful moves; errors don't count",()=>{
  const g=new MazeGame({pool:"MK",random:()=>.25}),old={...g.mapping};
  g.command("?");assert.equal(g.moves,0);
  for(let i=0;i<5;i++){
    const dir=directions.find(d=>g.neighbor(g.position,d)!==null&&!(g.cells[g.position]&d.bit));
    g.command(g.mapping[dir.key]);
    if(i<4)assert.deepEqual(g.mapping,old);
  }
  for(const d of directions)assert.notEqual(g.mapping[d.key],old[d.key]);
  assert.equal(g.moves,5);g.pause();assert.equal(g.command(g.mapping.N).kind,"inactive");g.resume();
});

test("river forward and backward codes never overlap, including small pools and banks",()=>{
  for(const pool of ["M","ET","MK","ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"]){
    const g=new RiverGame({pool,random:()=>.5});
    for(let row=1;row<=g.rows;row++){
      g.row=row;g.x=.5;
      const forward=g.spots(row+1),back=g.spots(row-1);
      assert.ok(forward.length&&back.length);
      assert.ok(forward.every(a=>back.every(b=>a.char!==b.char)));
      assert.ok(g.reachable().every(a=>g.backward().every(b=>a.char!==b.char)));
    }
    g.resetFrog();g.command(g.reachable()[0].char);
    const backward=g.backward()[0];assert.ok(backward);
    assert.equal(g.command(backward.char).kind,"hit");assert.equal(g.row,0);assert.equal(g.falls,0);assert.equal(g.riding,null);
    assert.equal(g.spots(g.rows+1).length,5);
    for(const x of [.035,.25,.5,.75,.965]){
      g.row=g.rows;g.x=x;assert.ok(g.reachable().length);
    }
  }
});
test("river continues beyond configured crossing count",()=>{
  const g=new RiverGame({pool:"MK",levels:1,random:()=>.5});
  for(let i=0;i<=g.rows;i++)g.command(g.reachable()[0].char);
  assert.equal(g.status,"won");assert.ok(g.nextLevel());assert.equal(g.level,2);assert.equal(g.levels,2);assert.equal(g.row,0);
});
test("maze invalid commands and blocked walls rewind five path steps, not move count",()=>{
  const g=new MazeGame({pool:"MK",random:()=>.25});
  const path=solve(g);assert.ok(path.length>7);
  for(const d of path.slice(0,7))g.command(g.mapping[d.key]);
  const target=g.history[2],old={...g.mapping};
  assert.equal(g.command("?").kind,"miss");assert.equal(g.position,target);assert.equal(g.history.length,3);assert.equal(g.moves,7);assert.deepEqual(g.mapping,old);
  const wall=directions.find(d=>g.cells[g.position]&d.bit);
  assert.equal(g.command(g.mapping[wall.key]).kind,"miss");assert.equal(g.position,0);assert.equal(g.history.length,1);
  g.command("?");assert.equal(g.position,0);
});
test("maze snake begins on third successful move, obeys walls, pauses and catches",()=>{
  for(const difficulty of ["training","novice","intermediate","expert"]){
    const g=new MazeGame({pool:"MK",difficulty,random:()=>.25});
    const path=solve(g);
    for(const d of path.slice(0,2))g.command(g.mapping[d.key]);
    assert.equal(g.snake,null);g.advance(100000);assert.equal(g.snake,null);
    g.command(g.mapping[path[2].key]);
    if(difficulty==="training"){assert.equal(g.snake,null);continue;}
    assert.equal(g.snake,0);g.pause();g.advance(g.snakeInterval*2);assert.equal(g.snake,0);g.resume();
    g.advance(g.snakeInterval-1);assert.equal(g.snake,0);g.advance(1);
    assert.equal(g.snake,g.history[1]);assert.equal(g.status,"running");
    const result=g.advance(g.snakeInterval*2);assert.equal(result.kind,"miss");assert.equal(g.status,"lost");assert.equal(g.snake,g.position);
  }
});
test("maze penalty can land on snake; snake speed scales with difficulty and WPM",()=>{
  const g=new MazeGame({pool:"MK",difficulty:"expert",random:()=>.25});
  for(const d of solve(g).slice(0,3))g.command(g.mapping[d.key]);
  assert.equal(g.command("?").kind,"miss");assert.equal(g.status,"lost");
  const novice=new MazeGame({pool:"MK",difficulty:"novice"});
  const medium=new MazeGame({pool:"MK",difficulty:"intermediate"});
  const slowWpm=new MazeGame({pool:"MK",difficulty:"expert",wpm:10});
  assert.ok(novice.snakeInterval>medium.snakeInterval&&medium.snakeInterval>g.snakeInterval);
  assert.equal(slowWpm.snakeInterval,g.snakeInterval*2);
  assert.equal(new MazeGame({pool:"MK",size:21}).cells.length,441);
});
