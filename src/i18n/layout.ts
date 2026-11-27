export type FittedText={lines:string[];size:number};
/** Fit translated copy by reflowing at each size; never shrink an already-wrapped layout. */
export function fitText(text:string,maxSize:number,width:number,height:number,wrap:boolean,leading:number,measure:(text:string,size:number)=>number):FittedText{
 const layout=(size:number):string[]=>{
  const lines:string[]=[];
  for(const paragraph of text.replace(/\\r|\\n|\r\n|\r/g,'\n').split('\n')){
   if(!wrap){lines.push(paragraph);continue;}
   let line='';
   for(const token of paragraph.split(/(\s+)/u).filter(Boolean)){
    if(!token.trim()){if(line)line+=' ';continue;}
    if(measure(line+token,size)<=width){line+=token;continue;}
    if(line.trim()){lines.push(line.trimEnd());line='';}
    if(measure(token,size)<=width){line=token;continue;}
    // CJK paragraphs and unusually long words still need bounded lines.
    for(const char of token){if(line&&measure(line+char,size)>width){lines.push(line);line='';}line+=char;}
   }
   lines.push(line.trimEnd());
  }
  return lines;
 };
 const fits=(size:number,lines:string[])=>lines.length*(size+leading)<=height&&lines.every(line=>measure(line,size)<=width+.01);
 let low=.5,high=Math.max(.5,maxSize),best=low;
 const full=layout(high);if(fits(high,full))return {size:high,lines:full};
 for(let n=0;n<10;n++){const size=(low+high)/2,lines=layout(size);if(fits(size,lines)){best=size;low=size;}else high=size;}
 return {size:best,lines:layout(best)};
}
