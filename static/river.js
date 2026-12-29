/* Original river-crossing training game. Coordinates are normalized to the board. */
(function(root){
  const currents={relaxed:.026,normal:.043,fast:.064};
  const controlPairs=[["E","T"],["I","M"],["A","N"],["S","O"],["F","L"],["U","R"]];
  const safe=x=>x>=.035&&x<=.965;
  class RiverGame{
    constructor({pool,levels=5,difficulty="relaxed",lateral=true,wpm=20,random=Math.random}){
      this.pool=[...new Set(pool)];if(!this.pool.length||!currents[difficulty]||!Number.isInteger(levels)||levels<1)throw new Error("Choose a character pool and level count.");
      this.random=random;this.levels=levels;this.level=1;this.falls=0;this.jumps=0;this.lateral=lateral;
      this.speed=currents[difficulty]*Math.min(1,wpm/20);this.status="running";this.setup();
    }
    pick(values){return values[Math.floor(this.random()*values.length)];}
    setup(){
      this.rows=Math.min(6,3+this.level);this.reach=Math.max(.16,.25-(this.level-1)*.018);
      this.controls=null;this.labels=this.pool;
      if(this.lateral){
        // Reserve distinct movement codes; do not exhaust a small lesson pool.
        const pairs=controlPairs.slice(Math.min(this.level-1,controlPairs.length-1)).concat(controlPairs.slice(0,Math.min(this.level-1,controlPairs.length-1)));
        const pair=pairs.find(p=>this.pool.some(c=>!p.includes(c)))||["E","T"];
        this.controls={left:pair[0],right:pair[1]};this.labels=this.pool.filter(c=>!pair.includes(c));
      }
      this.lanes=[];let id=0;
      for(let row=1;row<=this.rows;row++){
        const velocity=this.speed*(1+(this.level-1)*.22)*(row%2===0?-1:1)*(1+(row%3)*.1);
        const offset=this.random()*.25;
        const logs=Array.from({length:5},(_,i)=>({id:++id,x:-.125+i*.25+offset,spots:[
          {id:id*2,offset:-.046,char:this.pick(this.labels)},
          {id:id*2+1,offset:.046,char:this.pick(this.labels)}]}));
        this.lanes.push({row,velocity,logs});
      }
      this.exitChar=this.pick(this.labels);this.resetFrog();
    }
    resetFrog(){this.row=0;this.x=.5;this.riding=null;}
    fall(message){this.falls++;this.resetFrog();return {kind:"miss",message:message+" Back to the starting bank."};}
    spots(row){
      if(row===this.rows+1)return [{id:"exit",row,x:this.x,char:this.exitChar}];
      const lane=this.lanes[row-1];if(!lane)return [];
      return lane.logs.flatMap(log=>log.spots.map(s=>({id:s.id,row,x:log.x+s.offset,char:s.char,logId:log.id,offset:s.offset}))).filter(s=>safe(s.x));
    }
    reachable(){return this.spots(this.row+1).filter(s=>Math.abs(s.x-this.x)<=this.reach);}
    lateralTargets(direction){return this.spots(this.row).filter(s=>(s.x-this.x)*direction>.01&&Math.abs(s.x-this.x)<=this.reach);}
    jump(spot){this.row=spot.row;this.x=spot.x;this.riding=spot;this.jumps++;}
    command(char){
      if(this.status!=="running")return {kind:"inactive"};
      if(this.controls&&(char===this.controls.left||char===this.controls.right)){
        const dir=char===this.controls.left?-1:1;
        if(this.row===0){this.x=Math.max(.035,Math.min(.965,this.x+dir*.14));this.jumps++;return {kind:"move",message:"Moved along the bank."};}
        const dest=this.lateralTargets(dir).sort((a,b)=>Math.abs(a.x-this.x)-Math.abs(b.x-this.x))[0];
        if(!dest)return this.fall("No log spot within sideways jumping distance.");
        this.jump(dest);return {kind:"move",message:"Sideways jump landed."};
      }
      const dest=this.reachable().filter(s=>s.char===char).sort((a,b)=>Math.abs(a.x-this.x)-Math.abs(b.x-this.x))[0];
      if(!dest)return this.fall("Missed the jump.");
      if(dest.row===this.rows+1){
        this.row=dest.row;this.riding=null;this.jumps++;
        this.status=this.level>=this.levels?"won":"level_complete";
        return {kind:"win",message:this.status==="won"?"All crossings complete!":"Crossing complete. Start the next level when ready."};
      }
      this.jump(dest);return {kind:"hit",message:"Landed! Key a highlighted spot in the next row."};
    }
    nextLevel(){if(this.status!=="level_complete")return false;this.level++;this.setup();this.status="running";return true;}
    advance(ms){
      if(this.status!=="running"||!Number.isFinite(ms)||ms<=0)return null;
      let swept=false;
      for(const lane of this.lanes)for(const log of lane.logs){
        const delta=lane.velocity*ms/1000;log.x+=delta;
        if(this.riding?.logId===log.id){this.x+=delta;if(!safe(this.x))swept=true;}
        while(log.x>1.125)log.x-=1.25;
        while(log.x<-.125)log.x+=1.25;
      }
      if(swept)return this.fall("The current carried you off the board.");
      return null;
    }
    pause(){if(this.status==="running")this.status="paused";}
    resume(){if(this.status==="paused")this.status="running";}
  }
  root.RiverGame=RiverGame;
  if(typeof module!=="undefined")module.exports={RiverGame,currents,controlPairs};
})(typeof window!=="undefined"?window:globalThis);
