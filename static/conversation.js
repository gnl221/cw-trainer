/* Timing and Morse waveform helpers, independent of the UI and model. */
(function(root){
  class ConversationDecoder{
    constructor({morse,wpm=20,characterUnits=3,wordUnits=7,onChange=()=>{}}){
      if(characterUnits<=1||wordUnits<=characterUnits||wpm<=0)throw new Error("Invalid gap settings");
      this.reverse=Object.fromEntries(Object.entries(morse).map(([c,p])=>[p,c]));
      this.unit=1200/wpm;this.charGap=characterUnits*this.unit;this.wordGap=wordUnits*this.unit;
      this.onChange=onChange;this.reset();
    }
    reset(){this.text="";this.pattern="";this.lastEnd=null;this.marks=[];this.events=[];}
    stamp(at){return Math.round(at);}
    finishCharacter(at,reason){
      if(!this.pattern)return;
      const decoded=this.reverse[this.pattern]||null;
      this.events.push({type:"character",at_ms:this.stamp(at),pattern:this.pattern,decoded,reason});
      this.text+=decoded||"�";this.pattern="";this.onChange(this);
    }
    advance(at){
      if(this.lastEnd===null)return;
      const silence=at-this.lastEnd;
      if(silence>=this.charGap)this.finishCharacter(at,"character gap");
      if(silence>=this.wordGap&&this.text&&!this.text.endsWith(" ")){
        this.text+=" ";this.events.push({type:"word",at_ms:this.stamp(at),reason:"word gap",silence_ms:Math.round(silence)});this.onChange(this);
      }
    }
    mark(symbol,start,end){
      if(![".","-"].includes(symbol)||end<start)return;
      this.advance(start);
      this.marks.push({symbol,start_ms:this.stamp(start),duration_ms:Math.round(end-start),
        gap_ms:this.lastEnd===null?null:Math.max(0,Math.round(start-this.lastEnd))});
      this.pattern+=symbol;this.lastEnd=end;
      if(this.pattern.length>=16)this.finishCharacter(end,"pattern length limit");
      this.onChange(this);
    }
    word(at){
      this.finishCharacter(at,"manual word");
      if(this.text&&!this.text.endsWith(" ")){this.text+=" ";this.events.push({type:"word",at_ms:this.stamp(at),reason:"manual space"});}
      this.onChange(this);
    }
    clear(at){
      if(this.pattern||this.text)this.events.push({type:"clear",at_ms:this.stamp(at),draft:this.text,pattern:this.pattern});
      this.text="";this.pattern="";this.lastEnd=null;this.onChange(this);
    }
    flush(at,reason="submit"){
      this.finishCharacter(at,reason);
      return {text:this.text.trim(),marks:[...this.marks],events:[...this.events]};
    }
    // Delay to the next undecoded boundary, measured from the END of the mark.
    nextDelay(now){
      if(this.lastEnd===null)return null;
      if(this.pattern)return Math.max(0,this.lastEnd+this.charGap-now);
      if(this.text&&!this.text.endsWith(" "))return Math.max(0,this.lastEnd+this.wordGap-now);
      return null;
    }
  }
  function morseSchedule(message,morse,wpm){
    const words=message.trim().split(/\s+/).map(w=>[...w].filter(c=>morse[c])).filter(w=>w.length);
    const unit=1200/wpm,marks=[];let t=0;
    words.forEach((word,wi)=>{
      if(wi)t+=7*unit;
      word.forEach((c,ci)=>{
        if(ci)t+=3*unit;
        [...morse[c]].forEach((s,i)=>{
          if(i)t+=unit;
          const duration=unit*(s==="."?1:3);
          marks.push({symbol:s,start_ms:t,duration_ms:duration});t+=duration;
        });
      });
    });
    return {marks,duration_ms:t};
  }
  function copyScore(expected,actual){
    expected=expected.trim().replace(/\s+/g," ");actual=actual.trim().replace(/\s+/g," ");
    let row=Array.from({length:actual.length+1},(_,i)=>i);
    for(let i=1;i<=expected.length;i++){
      const next=[i];
      for(let j=1;j<=actual.length;j++)next[j]=Math.min(row[j]+1,next[j-1]+1,row[j-1]+(expected[i-1]===actual[j-1]?0:1));
      row=next;
    }
    const distance=row.at(-1);
    return {edit_distance:distance,accuracy:Math.round(100*(1-distance/Math.max(expected.length,actual.length,1)))};
  }
  const recentContext=(history,mode)=>history.slice(-(mode==="qso"?18:19));
  Object.assign(root,{ConversationDecoder,morseSchedule,copyScore,recentContext});
  if(typeof module!=="undefined")module.exports={ConversationDecoder,morseSchedule,copyScore,recentContext};
})(typeof window!=="undefined"?window:globalThis);
