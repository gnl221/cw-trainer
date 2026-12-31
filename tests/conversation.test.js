const {test}=require("node:test");
const assert=require("node:assert/strict");
const {ConversationDecoder,morseSchedule,copyScore,recentContext}=require("../static/conversation.js");
const morse={E:".",T:"-",A:".-",M:"--",S:"...",O:"---"};
test("continuous marks distinguish element, character and word spaces",()=>{
  const d=new ConversationDecoder({morse,wpm:20});
  d.mark(".",0,60);d.mark("-",120,300); // A
  d.mark(".",480,540); // E, 3-unit character gap
  d.mark("-",960,1140); // T, 7-unit word gap
  const result=d.flush(1140);
  assert.equal(result.text,"AE T");assert.deepEqual(result.marks.map(x=>x.gap_ms),[null,60,180,420]);
  assert.deepEqual(result.events.filter(x=>x.type==="character").map(x=>x.pattern),[".-",".","-"]);
});
test("adjustable character and word thresholds and timer deadlines",()=>{
  const d=new ConversationDecoder({morse,wpm:20,characterUnits:4,wordUnits:10});
  d.mark(".",0,60);
  assert.equal(d.nextDelay(100),200);d.advance(299);assert.equal(d.text,"");
  d.advance(300);assert.equal(d.text,"E");assert.equal(d.nextDelay(300),360);
  d.advance(659);assert.equal(d.text,"E");d.advance(660);assert.equal(d.text,"E ");assert.equal(d.nextDelay(660),null);
  d.mark("-",700,880);assert.equal(d.flush(880).text,"E T");
});
test("late timer still separates marks by their actual start times",()=>{
  const d=new ConversationDecoder({morse,wpm:20});
  d.mark(".",0,60);d.mark("-",600,780);
  assert.equal(d.flush(780).text,"E T");
});
test("unknown patterns and cleared draft preserve raw keying log",()=>{
  const d=new ConversationDecoder({morse,wpm:20});
  for(let i=0;i<5;i++)d.mark(".",i*120,i*120+60);
  d.advance(750);assert.equal(d.text,"�");
  d.clear(800);d.mark("-",900,1080);d.word(1080);d.mark(".",1200,1260);
  const result=d.flush(1260);
  assert.equal(result.text,"T E");assert.equal(result.marks.length,7);
  assert.equal(result.events.find(x=>x.type==="character").decoded,null);
  assert.equal(result.events.find(x=>x.type==="clear").draft,"�");
});
test("playback uses exact 1, 3 and 7 unit Morse mark spacing",()=>{
  const s=morseSchedule("AE T",morse,20);
  assert.deepEqual(s.marks.map(m=>[m.symbol,m.start_ms,m.duration_ms]),[[".",0,60],["-",120,180],[".",480,60],["-",960,180]]);
  assert.equal(s.duration_ms,1140);assert.equal(morseSchedule("E T",morse,10).duration_ms,1320);
});
test("copy comparison matches full text and counts insertions deletions substitutions",()=>{
  assert.deepEqual(copyScore("CQ DE K1ABC","CQ DE K1ABC"),{edit_distance:0,accuracy:100});
  assert.deepEqual(copyScore("ET","E T"),{edit_distance:1,accuracy:67});
  assert.deepEqual(copyScore("ET","EF"),{edit_distance:1,accuracy:50});
});

test("context contains the latest user turn and complete recent QSO exchanges",()=>{
  const history=Array.from({length:41},(_,i)=>({role:i%2?"assistant":"user",content:String(i)}));
  assert.deepEqual(recentContext(history.slice(0,3),"ragchew"),history.slice(0,3));
  const rag=recentContext(history,"ragchew");assert.equal(rag.length,19);assert.equal(rag[0].role,"user");assert.equal(rag.at(-1).content,"40");
  const qso=recentContext(history,"qso");assert.equal(qso.length,19);assert.equal(qso[0].role,"user");assert.equal(qso.at(-1).role,"user");assert.deepEqual(qso,rag);
});
