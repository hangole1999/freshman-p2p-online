import type {GameData,SoundEvent} from './types.ts';
export type SoundAsset=GameData['sounds'][number];
/** SOUNDINFO in/out indexes are in 44.1kHz units. WAVs already exclude the
 * original MP3 encoder delay and padding, so offsets must never add it twice. */
export function soundRegion(asset:SoundAsset,event:SoundEvent){
  const rate=asset.sampleRate;
  const first=Math.min(asset.samples,Math.max(0,Math.floor((event.in??0)*rate/44100)));
  const last=Math.min(asset.samples,Math.max(first,event.out===undefined?asset.samples:Math.floor(event.out*rate/44100)));
  return {offset:first/rate,duration:(last-first)/rate,loops:event.loops??1};
}
/** Envelope positions run from the start of the event, independently of the
 * source in-point and repeats. They are not re-applied on each source loop. */
export function envelopePoints(event:SoundEvent,duration:number,channel:1|2):[number,number][]{
  const rows=event.envelope??[[0,32768,32768]];const out:[number,number][]=[[0,(rows[0]?.[channel]??32768)/32768]];
  for(const row of rows){const time=row[0]/44100,level=row[channel]/32768;if(time>duration){const [previous,value]=out.at(-1)!;out.push([duration,time===previous?level:value+(level-value)*(duration-previous)/(time-previous)]);break;}out.push([time,level]);}return out;
}
type Context=AudioContext;
type Voice={id:number;source:AudioBufferSourceNode;nodes:AudioNode[];start:number;end:number};
export class AudioBank {
  private audible=true;private volume=1;private context:Context|null=null;private master:GainNode|null=null;
  private bytes=new Map<number,ArrayBuffer>();private buffers=new Map<number,AudioBuffer>();private active=new Set<Voice>();
  private preparation?:Promise<void>;private clockBase?:number;
  private data:GameData;private factory:()=>Context;
  constructor(data:GameData,factory:()=>Context=()=>new AudioContext({sampleRate:44100,latencyHint:'interactive'})){this.data=data;this.factory=factory;}
  get enabled(){return this.audible;}
  set enabled(value:boolean){this.audible=value;this.updateVolume();}
  setVolume(value:number){this.volume=Math.min(1,Math.max(0,value));this.updateVolume();}
  private updateVolume(){if(this.context&&this.master)this.master.gain.setValueAtTime(this.audible?this.volume:0,this.context.currentTime);}
  /** Fetch without autoplay/context creation. No first-hit network round trip. */
  preload():Promise<void>{
    this.preparation??=(async()=>{const ids=Object.keys(this.data.sounds).map(Number);let next=0;await Promise.all(Array.from({length:4},async()=>{while(next<ids.length){const id=ids[next++],asset=this.data.sounds[id];const r=await fetch('/reference/'+asset.playbackFile);if(!r.ok)throw Error(`Audio ${id}: ${r.status}`);this.bytes.set(id,await r.arrayBuffer());}}));})();
    return this.preparation.catch(e=>{this.preparation=undefined;throw e;});
  }
  async unlock(){
    if(!this.context){this.context=this.factory();this.master=this.context.createGain();this.master.connect(this.context.destination);this.updateVolume();}
    // This known PCM WAV format can be prepared synchronously after preload.
    // A first keyboard tap therefore cannot race an asynchronous codec decode.
    const resumed=this.context.resume();if(this.bytes.size!==Object.keys(this.data.sounds).length)await this.preload();
    for(const [id,bytes] of this.bytes)if(!this.buffers.has(id)){
      const view=new DataView(bytes),asset=this.data.sounds[id];
      if(view.getUint32(0)!==0x52494646||view.getUint32(8)!==0x57415645||view.getUint16(20,true)!==1||view.getUint16(34,true)!==16||view.getUint32(36)!==0x64617461||view.getUint32(40,true)!==asset.samples*asset.channels*2)throw Error('Invalid PCM asset '+id);
      const buffer=this.context.createBuffer(asset.channels,asset.samples,asset.sampleRate);for(let channel=0;channel<asset.channels;channel++){const values=buffer.getChannelData(channel);for(let i=0;i<asset.samples;i++)values[i]=view.getInt16(44+2*(i*asset.channels+channel),true)/32768;}this.buffers.set(id,buffer);
    }
    await resumed;
  }

  resetClock(tick=0){if(this.context)this.clockBase=this.context.currentTime+.015-tick/24;}
  private time(tick?:number){
    const now=this.context!.currentTime;if(tick===undefined)return now;
    // Three simulation ticks may legitimately be submitted in one RAF. Do not
    // rebase the third future event backwards ahead of the first two.
    const scheduled=this.clockBase===undefined?undefined:this.clockBase+tick/24;
    if(scheduled===undefined||scheduled<now-.12||scheduled>now+.25)this.resetClock(tick);
    return Math.max(now,this.clockBase!+tick/24);
  }
  /** Synchronous after unlock: action order cannot be reordered by decoding. */
  play(id:number,event:SoundEvent={id},tick?:number):void{
    if(!this.context)return;const ctx=this.context;
    if(event.stop){const when=this.time(tick);for(const voice of this.active)if(voice.id===id)this.stopVoice(voice,when);return;}
    const asset=this.data.sounds[id],buffer=this.buffers.get(id);if(!asset||!buffer)return;
    const region=soundRegion(asset,event);if(region.duration<=0||region.loops<=0)return;
    const when=this.time(tick);for(const voice of [...this.active])if(voice.end<=ctx.currentTime)this.cleanup(voice);
    if(event.noMultiple&&[...this.active].some(v=>v.id===id&&v.end>when))return;
    if(this.active.size>=32)return;
    const source=ctx.createBufferSource();source.buffer=buffer;source.loop=region.loops>1;source.loopStart=region.offset;source.loopEnd=region.offset+region.duration;
    const splitter=ctx.createChannelSplitter(2),merger=ctx.createChannelMerger(2),left=ctx.createGain(),right=ctx.createGain();source.connect(splitter);splitter.connect(left,0);splitter.connect(right,buffer.numberOfChannels===1?0:1);left.connect(merger,0,0);right.connect(merger,0,1);merger.connect(this.master!);
    const duration=region.duration*region.loops;
    for(const [gain,index] of [[left.gain,1],[right.gain,2]] as const){const points=envelopePoints(event,duration,index);gain.setValueAtTime(points[0][1],when);for(const [time,level] of points.slice(1))gain.linearRampToValueAtTime(level,when+time);}
    const voice:Voice={id,source,nodes:[source,splitter,merger,left,right],start:when,end:when+duration};this.active.add(voice);source.onended=()=>this.cleanup(voice);source.start(when,region.offset,duration);
  }
  private cleanup(voice:Voice){if(!this.active.delete(voice))return;for(const node of voice.nodes)node.disconnect();voice.source.onended=null;}
  private stopVoice(voice:Voice,when=this.context!.currentTime){voice.end=Math.min(voice.end,when);try{voice.source.stop(voice.end);}catch{}if(voice.end<=this.context!.currentTime)this.cleanup(voice);}
  stop(tick?:number){const when=tick===undefined?undefined:this.context?this.time(tick):undefined;for(const voice of [...this.active])this.stopVoice(voice,when);if(tick===undefined)this.clockBase=undefined;}
  /** Bounded read-only QA counters; no audio samples, identity or network data. */
  diagnostics(){return {prepared:this.bytes.size,decoded:this.buffers.size,active:this.active.size,enabled:this.enabled,sampleRate:this.context?.sampleRate??0};}
}
