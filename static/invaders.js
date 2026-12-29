/* Original column-defense game. Lane IDs stay stable when their labels rotate. */
(function(root) {
  const difficulties={
    relaxed:{descent:48000,spawn:7600},normal:{descent:34000,spawn:5400},fast:{descent:23000,spawn:3600}
  };
  class InvadersGame {
    constructor({pool,goal=50,difficulty="normal",wpm=20,round=1,random=Math.random}){
      this.pool=[...new Set(pool)];
      if(!this.pool.length||!Number.isInteger(goal)||goal<1||!difficulties[difficulty])
        throw new Error("Choose a character pool, goal and difficulty.");
      this.random=random;this.goal=goal;this.round=round;
      const progression=InvadersGame.progression(round);
      this.columnPool=[...this.pool];this.extra=[];
      for(const c of "ETIMANSOURWDKG")if(this.columnPool.length<progression.columns&&!this.columnPool.includes(c)){this.columnPool.push(c);this.extra.push(c);}
      const scale=Math.max(1,20/wpm),speed=difficulties[difficulty];
      this.speedTier=progression.speedTier;
      this.descent=speed.descent*scale/progression.multiplier;this.interval=speed.spawn*scale/progression.multiplier;
      const labels=[...this.columnPool];
      for(let i=labels.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[labels[i],labels[j]]=[labels[j],labels[i]];}
      this.columns=labels.slice(0,progression.columns).map((label,id)=>({id,label,kills:0}));
      this.score=0;this.misses=0;this.spawned=0;this.enemies=[];
      this.selected=null;this.ship=null;this.status="running";this.untilSpawn=this.interval;
      this.spawn();
    }
    static progression(round){
      if(!Number.isInteger(round)||round<1)throw new Error("Invalid round.");
      const speedTier=Math.floor((round-1)/4);
      return {columns:5+(round-1)%4,speedTier,multiplier: Math.min(4,1.2**speedTier)};
    }
    pick(values){return values[Math.floor(this.random()*values.length)];}
    spawn(){
      if(this.spawned>=this.goal)return false;
      const open=this.columns.filter(c=>!this.enemies.some(e=>e.column===c.id&&e.y<.16));
      if(!open.length)return false;
      this.enemies.push({id:++this.spawned,column:this.pick(open).id,character:this.pick(this.pool),y:0});return true;
    }
    advance(ms){
      if(this.status!=="running"||!Number.isFinite(ms)||ms<=0)return;
      while(ms>0&&this.status==="running"){
        const step=Math.min(ms,this.untilSpawn);
        for(const e of this.enemies)e.y+=step/this.descent;
        if(this.enemies.some(e=>e.y>=1)){this.status="lost";return;}
        ms-=step;this.untilSpawn-=step;
        if(this.untilSpawn<=0){this.spawn();this.untilSpawn=this.interval;}
      }
    }
    pause(){if(this.status==="running")this.status="paused";}
    resume(){if(this.status==="paused")this.status="running";}
    target(){
      return this.enemies.filter(e=>e.column===this.selected).reduce((lowest,e)=>!lowest||e.y>lowest.y?e:lowest,null);
    }
    rotate(id){
      const lane=this.columns[id],old=lane.label;
      const spare=this.columnPool.filter(c=>!this.columns.some(l=>l.label===c));
      if(spare.length)lane.label=this.pick(spare);
      else if(this.columns.length>1){
        const other=this.pick(this.columns.filter(l=>l.id!==id));
        [lane.label,other.label]=[other.label,lane.label];
      }
      return lane.label!==old;
    }
    miss(message){this.misses++;this.selected=null;this.ship=null;return {kind:"miss",message:message+" Docked — key a column."};}
    command(character){
      if(this.status!=="running")return {kind:"inactive"};
      if(this.selected===null){
        const lane=this.columns.find(c=>c.label===character);
        if(!lane)return this.miss("That is not a column.");
        this.ship=lane.id;
        if(!this.enemies.some(e=>e.column===lane.id)){
          return {kind:"move",message:"Column "+character+" is empty. Key another column."};
        }
        this.selected=lane.id;return {kind:"move",message:"Column "+character+" selected. Key its lowest invader."};
      }
      const target=this.target();
      if(!target||target.character!==character)return this.miss("Miss.");
      const lane=this.columns[target.column];
      this.enemies=this.enemies.filter(e=>e.id!==target.id);
      this.score++;this.selected=null;lane.kills++;
      const changed=lane.kills%2===0&&this.rotate(lane.id);
      if(this.score===this.goal){this.status="won";return {kind:"win",column:lane.id,message:"Victory! All "+this.goal+" invaders eliminated."};}
      if(!this.enemies.length){this.spawn();this.untilSpawn=this.interval;}
      return {kind:"hit",column:lane.id,message:changed?"Hit! Column labels changed. Key a column.":"Hit! Key a column for your next shot."};
    }
  }
  root.InvadersGame=InvadersGame;
  if(typeof module!=="undefined")module.exports={InvadersGame,difficulties};
})(typeof window!=="undefined"?window:globalThis);
