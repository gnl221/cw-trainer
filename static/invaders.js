/* Original column-defense game; the engine is independent of the browser. */
(function(root) {
  const difficulties = {
    relaxed: { descent: 48000, spawn: 7600 },
    normal: { descent: 34000, spawn: 5400 },
    fast: { descent: 23000, spawn: 3600 },
  };
  class InvadersGame {
    constructor({pool, goal=50, difficulty="normal", wpm=20, random=Math.random}) {
      this.pool=[...new Set(pool)];
      if(!this.pool.length || !Number.isInteger(goal) || goal<1 || !difficulties[difficulty])
        throw new Error("Choose a character pool, goal and difficulty.");
      this.random=random;this.goal=goal;
      const scale=Math.max(1,20/wpm), speed=difficulties[difficulty];
      this.descent=speed.descent*scale;this.interval=speed.spawn*scale;
      this.columns=[...this.pool];
      for(let i=this.columns.length-1;i>0;i--){
        const j=Math.floor(random()*(i+1));
        [this.columns[i],this.columns[j]]=[this.columns[j],this.columns[i]];
      }
      this.columns=this.columns.slice(0,5);
      this.score=0;this.misses=0;this.spawned=0;this.enemies=[];
      this.selected=null;this.ship=this.columns[Math.floor(this.columns.length/2)];this.status="running";this.untilSpawn=this.interval;
      this.spawn();
    }
    pick(values){return values[Math.floor(this.random()*values.length)];}
    spawn(){
      if(this.spawned>=this.goal)return false;
      // Keep a readable gap between invaders at the top of each column.
      const open=this.columns.filter(c=>!this.enemies.some(e=>e.column===c&&e.y<.16));
      if(!open.length)return false;
      const column=this.pick(open), character=this.pick(this.pool);
      this.enemies.push({id:++this.spawned,column,character,y:0});
      return true;
    }
    advance(ms){
      if(this.status!=="running" || !Number.isFinite(ms) || ms<=0)return;
      // Advance to each spawn event, so simulation is consistent across frame rates.
      while(ms>0 && this.status==="running"){
        const step=Math.min(ms,this.untilSpawn);
        for(const e of this.enemies)e.y+=step/this.descent;
        if(this.enemies.some(e=>e.y>=1)){this.status="lost";return;}
        ms-=step;this.untilSpawn-=step;
        if(this.untilSpawn<=0){
          this.spawn();this.untilSpawn=this.interval;
        }
      }
    }
    pause(){if(this.status==="running")this.status="paused";}
    resume(){if(this.status==="paused")this.status="running";}
    target(){
      return this.enemies.filter(e=>e.column===this.selected)
        .reduce((lowest,e)=>!lowest||e.y>lowest.y?e:lowest,null);
    }
    command(character){
      if(this.status!=="running")return {kind:"inactive"};
      if(this.selected===null){
        if(!this.columns.includes(character)){this.misses++;return {kind:"miss",message:"That is not a column. Key one of the labels below."};}
        this.ship=this.selected=character;
        return {kind:"move",message:"Column "+character+" selected. Key its lowest invader."};
      }
      const target=this.target();
      if(!target||target.character!==character){
        this.misses++;
        // Always allow a new column selection after a miss, rather than trapping
        // the operator in a column that has no enemies.
        this.selected=null;
        return {kind:"miss",message:target?"Miss — select a column and try again.":"Column empty — select another column."};
      }
      this.enemies=this.enemies.filter(e=>e.id!==target.id);
      this.score++;this.selected=null;
      if(this.score===this.goal){this.status="won";return {kind:"win",column:target.column,message:"Victory! All "+this.goal+" invaders eliminated."};}
      if(!this.enemies.length){this.spawn();this.untilSpawn=this.interval;}
      return {kind:"hit",column:target.column,message:"Hit! Key a column for your next shot."};
    }
  }
  root.InvadersGame=InvadersGame;
  if(typeof module!=="undefined")module.exports={InvadersGame,difficulties};
})(typeof window!=="undefined"?window:globalThis);
