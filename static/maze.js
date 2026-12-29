/* Original procedural maze. Direction commands are separate from the maze topology. */
(function(root){
  const directions=[{name:"North",key:"N",dx:0,dy:-1,bit:1,opposite:4},{name:"East",key:"E",dx:1,dy:0,bit:2,opposite:8},{name:"South",key:"S",dx:0,dy:1,bit:4,opposite:1},{name:"West",key:"W",dx:-1,dy:0,bit:8,opposite:2}];
  class MazeGame{
    constructor({pool,size=7,random=Math.random}){
      if(![7,9,11].includes(size))throw new Error("Choose a valid maze size.");
      this.pool=[...new Set(pool)];if(!this.pool.length)throw new Error("Select a character pool.");
      this.extra=[];for(const c of "ETIMAN")if(this.pool.length<4&&!this.pool.includes(c)){this.pool.push(c);this.extra.push(c);}
      this.size=size;this.random=random;this.status="running";this.moves=0;this.misses=0;
      this.cells=Array(size*size).fill(15);this.position=0;this.exit=this.cells.length-1;this.visited=new Set([0]);
      this.generate();this.remap();
    }
    neighbor(index,dir){
      const x=index%this.size+dir.dx,y=Math.floor(index/this.size)+dir.dy;
      return x<0||y<0||x>=this.size||y>=this.size?null:y*this.size+x;
    }
    generate(){
      const stack=[0],seen=new Set(stack);
      while(stack.length){
        const index=stack[stack.length-1],choices=directions.filter(dir=>{const next=this.neighbor(index,dir);return next!==null&&!seen.has(next);});
        if(!choices.length){stack.pop();continue;}
        const dir=choices[Math.floor(this.random()*choices.length)],next=this.neighbor(index,dir);
        this.cells[index]&=~dir.bit;this.cells[next]&=~dir.opposite;seen.add(next);stack.push(next);
      }
    }
    remap(){
      const shuffled=[...this.pool];
      for(let i=shuffled.length-1;i>0;i--){const j=Math.floor(this.random()*(i+1));[shuffled[i],shuffled[j]]=[shuffled[j],shuffled[i]];}
      let labels=shuffled.slice(0,4);
      if(this.mapping){
        // Guarantee every direction changes, even with exactly four labels.
        for(let shift=0;shift<4;shift++){
          const rotated=labels.slice(shift).concat(labels.slice(0,shift));
          if(directions.every((d,i)=>this.mapping[d.key]!==rotated[i])){labels=rotated;break;}
          if(shift===3)labels=directions.map((d,i)=>this.mapping[directions[(i+1)%4].key]);
        }
      }
      this.mapping=Object.fromEntries(directions.map((d,i)=>[d.key,labels[i]]));
    }
    command(character){
      if(this.status!=="running")return {kind:"inactive"};
      const dir=directions.find(d=>this.mapping[d.key]===character);
      if(!dir){this.misses++;return {kind:"miss",message:"Unknown movement character. Check the direction legend."};}
      const next=this.neighbor(this.position,dir);
      if(next===null||(this.cells[this.position]&dir.bit)){this.misses++;return {kind:"miss",message:"A wall blocks "+dir.name.toLowerCase()+". Try a different direction."};}
      this.position=next;this.visited.add(next);this.moves++;
      if(next===this.exit){this.status="won";return {kind:"win",message:"Exit reached in "+this.moves+" moves!"};}
      if(this.moves%5===0){this.remap();return {kind:"hit",message:"Direction codes changed. Check the new legend."};}
      return {kind:"move",message:"Moved "+dir.name.toLowerCase()+"."};
    }
    pause(){if(this.status==="running")this.status="paused";}
    resume(){if(this.status==="paused")this.status="running";}
  }
  root.MazeGame=MazeGame;root.mazeDirections=directions;
  if(typeof module!=="undefined")module.exports={MazeGame,directions};
})(typeof window!=="undefined"?window:globalThis);
