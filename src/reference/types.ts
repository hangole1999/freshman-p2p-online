export type Matrix = [number,number,number,number,number,number];
export type Box = [number,number,number,number];
export type Color = {mult?:number[];add?:number[]};
export type EventBlock = {on:string[];key?:number;b:number};
export type Placement = {d:number;u:number;id?:number;n?:string;m?:Matrix;c?:Color;r?:number;mask?:number;events?:EventBlock[]};
export type SoundEvent = {id:number;stop?:boolean;noMultiple?:boolean;in?:number;out?:number;loops?:number;envelope?:[number,number,number][]};
export type Frame = {p:Placement[];a:number[];s:number[];soundEvents?:SoundEvent[];l:string[]};
export type Fill = {type:number;color?:number[];m?:Matrix;stops?:[number,number[]][]};
export type Shape = {bounds:Box;fills:Fill[];lines:{w:number;color:number[]}[];edges:[number,number,number,number[]][]};
export type GameData = {source:{sha256:string;fps:number;width:number;height:number};timelines:Record<number,Frame[]>;blocks:[number,string,any[]][][];exports:Record<string,number>;buttons:Record<number,{p:(Placement&{states:string[]})[];a:EventBlock[]}>;shapes:Record<number,Shape>;morphs:Record<number,{bounds:Box;endBounds:Box;start:Shape;end:Shape}>;texts:Record<number,{bounds:Box;text:string;variable:string;size:number;color:number[];align:number;html:boolean;multiline:boolean;leading:number;leftMargin:number;rightMargin:number;indent:number;wordWrap:boolean}>;sounds:Record<number,{file:string;playbackFile:string;samples:number;sampleRate:number;channels:number;seekSamples:number;pcmSha256:string;wavSha256:string;sha256:string}>;bg:string};
export const identity=():Matrix=>[1,0,0,1,0,0];
export function multiply(a:Matrix,b:Matrix):Matrix{return [a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]];}
export function inverse(m:Matrix):Matrix{const d=m[0]*m[3]-m[1]*m[2];if(!d)return identity();return [m[3]/d,-m[1]/d,-m[2]/d,m[0]/d,(m[2]*m[5]-m[3]*m[4])/d,(m[1]*m[4]-m[0]*m[5])/d];}
export function point(m:Matrix,x:number,y:number):[number,number]{return [m[0]*x+m[2]*y+m[4],m[1]*x+m[3]*y+m[5]];}
export function transformBox(b:Box,m:Matrix):Box{const p=[point(m,b[0],b[1]),point(m,b[2],b[1]),point(m,b[0],b[3]),point(m,b[2],b[3])];return [Math.min(...p.map(p=>p[0])),Math.min(...p.map(p=>p[1])),Math.max(...p.map(p=>p[0])),Math.max(...p.map(p=>p[1]))];}
