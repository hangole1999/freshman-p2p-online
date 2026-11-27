/** Draw the title wordmark. */
export function drawWordmark(ctx:CanvasRenderingContext2D,gray=false,paint=(v:number[])=>`rgba(${v[0]},${v[1]},${v[2]},${v[3]/255})`):void{
 ctx.save();ctx.textAlign='center';ctx.textBaseline='middle';ctx.lineJoin='round';ctx.font="italic 900 30px Impact,'Arial Black',sans-serif";
 ctx.lineWidth=4;ctx.strokeStyle=paint([15,15,20,255]);
 for(let n=6;n>=1;n--)ctx.strokeText('FRESHMAN',n,10+n*.7,140);
 ctx.strokeStyle=paint([255,255,255,255]);ctx.strokeText('FRESHMAN',0,10,140);
 ctx.fillStyle=paint(gray?[130,136,150,255]:[235,25,35,255]);ctx.fillText('FRESHMAN',0,10,140);ctx.restore();
}
