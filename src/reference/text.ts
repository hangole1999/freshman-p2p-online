/** Small, non-executing Flash HTML text parser. Only text formatting is read;
 * links, scripts, image tags and external resources are never interpreted. */
export type TextStyle={size:number;color:number[];align:number;bold?:boolean;italic?:boolean;face?:string};
export type TextRun={text:string;style:TextStyle};export type TextLine={runs:TextRun[];align:number};
const entity=(s:string)=>s.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,(_,n:string)=>{const named:Record<string,string>={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '};if(n[0]==='#'){const v=n[1]?.toLowerCase()==='x'?parseInt(n.slice(2),16):Number(n.slice(1));return v>=0&&v<=0x10ffff?String.fromCodePoint(v):'';}return named[n.toLowerCase()]??'';});
export function textLines(content:string,html:boolean,base:TextStyle):TextLine[]{
  content=content.replace(/\\r/g,'\r').replace(/\\n/g,'\n');let style={...base},lines:TextLine[]=[{runs:[],align:style.align}];const stack:{tag:string;style:TextStyle}[]=[];
  const line=()=>lines.at(-1)!;const newline=()=>{lines.push({runs:[],align:style.align});};
  const add=(text:string)=>{const parts=(html?entity(text):text).split(/\r\n|\r|\n/);parts.forEach((s,i)=>{if(i)newline();if(s)line().runs.push({text:s,style:{...style}});});};
  if(!html){add(content);return lines;}
  for(const token of content.match(/<[^>]*>|[^<]+/g)??[]){
    if(token[0]!=='<'){add(token);continue;}
    const tag=/^<\s*(\/?)\s*([\w]+)/.exec(token);if(!tag)continue;const closing=!!tag[1],name=tag[2].toLowerCase();
    if(name==='br'){newline();continue;}
    if(closing){const index=stack.map(v=>v.tag).lastIndexOf(name);if(index>=0){style=stack[index].style;stack.splice(index);}if(name==='p'&&line().runs.length)newline();continue;}
    if(!['font','p','b','i','u','textformat'].includes(name))continue;
    if(name==='p'&&line().runs.length)newline();stack.push({tag:name,style:{...style}});
    const attr=(key:string)=>new RegExp('\\b'+key+'\\s*=\\s*["\\\']([^"\\\']*)["\\\']','i').exec(token)?.[1];
    if(name==='font'){const size=Number(attr('size'));if(size>0&&size<256)style.size=size;const color=attr('color');if(color&&/^#[\da-f]{6}$/i.test(color))style.color=[parseInt(color.slice(1,3),16),parseInt(color.slice(3,5),16),parseInt(color.slice(5,7),16),255];style.face=attr('face')??style.face;}
    if(name==='b')style.bold=true;if(name==='i')style.italic=true;if(name==='p'){const align=attr('align')?.toLowerCase();style.align=align==='center'?2:align==='right'?1:0;line().align=style.align;}
  }
  if(lines.length>1&&!line().runs.length)lines.pop();return lines;
}
export function textFont(style:TextStyle){const face=style.face??'';const family=face.includes('明朝')?"'Hiragino Mincho ProN',serif":face.includes('等幅')?"'Hiragino Kaku Gothic ProN',monospace":"Arial,'Hiragino Kaku Gothic ProN',sans-serif";return `${style.italic?'italic ':''}${style.bold?'bold ':''}${style.size}px ${family}`;}
