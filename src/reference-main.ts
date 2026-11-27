import {shareRoomInvite} from './share-invite.ts';
import { playerName, selfPlayerName } from './player-identity.ts';
import {installSelectControls} from './vendor/ui-controls/custom-select.mjs';
import {bindTouchControls} from './touch-controls.ts';
import {mountMobileView} from './mobile-view.ts';
import {putText,putAttr,t,playerLabel,applyTranslations,currentLocale,initLocale,setLocale,languages} from './i18n.ts';
import {ChatView} from './chat-ui.ts';
import {mountInfo} from './info.ts';
import {VERSION} from './version.ts';
import {Runtime,type Settings} from './reference/runtime.ts';
import {InputSources,shortcut,controlKeys,keyLabel} from './input.ts';
import {CoopRuntime} from './reference/coop.ts';
import {Renderer} from './reference/render.ts';
import {AudioBank} from './reference/audio.ts';
import {Connection} from './net/connection.ts';
import type {GameData} from './reference/types.ts';
installSelectControls({theme:'freshman'});
// Initialize the interface language before loading game data.
await initLocale();
const language=document.querySelector<HTMLSelectElement>('#language')!;
for(const [code,label]of languages){const option=document.createElement('option');option.value=code;option.textContent=label;language.append(option);}
// Keep the chooser focused while loading; only the latest failed choice may reset its value.
let languageChange=0;
language.value=currentLocale();language.addEventListener('change',async()=>{const own=++languageChange,code=language.value;if(!await setLocale(code)&&own===languageChange)language.value=currentLocale();});
const canvas=document.querySelector<HTMLCanvasElement>('#original-game')!;
const status=document.querySelector<HTMLElement>('#port-status')!;
const start=document.querySelector<HTMLButtonElement>('#start')!;
const lobby=document.querySelector<HTMLElement>('#lobby')!;
const onlineMenu=document.querySelector<HTMLDialogElement>('#online-menu')!;
const helpMenu=document.querySelector<HTMLDialogElement>('#help-menu')!;
const roomEntry=document.querySelector<HTMLElement>('#room-entry')!;
function showOnline(){inputs.clear();connection?.clearButtons();audio?.setVolume(0);last=0;acc=0;if(!connection){roomEntry.hidden=false;lobby.hidden=true;}if(!onlineMenu.open)onlineMenu.showModal();}
function closeMenus(){info.close();onlineMenu.close();helpMenu.close();}

let rt!:Runtime,renderer!:Renderer,audio!:AudioBank,running=false,last=0,acc=0,mode:'solo'|'local'|'online'='solo',connection:Connection|undefined,stalled=0,operation=0;
let touchControls:ReturnType<typeof bindTouchControls>|undefined;
let soloSettings:Settings={},referenceSound:number|undefined,dirty=true,renderedTick=-1,draws=0;
const held=new Set<number>();const teamHeld=[new Set<number>(),new Set<number>(),new Set<number>()];
const codes:Record<string,number>={ArrowLeft:37,ArrowRight:39,ArrowUp:38,ArrowDown:40,KeyZ:90,KeyX:88,KeyC:67,Enter:13,Space:32};
const playerCodes:Record<string,[number,number]>={};
for(const [slot,list] of [['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','KeyZ','KeyX','KeyC'],['KeyA','KeyD','KeyW','KeyS','KeyF','KeyG','KeyH'],['KeyJ','KeyL','KeyI','KeyK','KeyN','KeyM','Comma']].entries())list.forEach((key,i)=>playerCodes[key]=[slot,1<<i]);
const inputs=new InputSources((slot,code,down)=>{dirty=true;if(mode==='solo'){if(down)held.add(code);else held.delete(code);rt?.key(code,down);}else{if(down)teamHeld[slot].add(code);else teamHeld[slot].delete(code);if(mode==='online')connection?.setButtons(toButtons(teamHeld[slot]));}});
// Credits remain usable if game data or audio fails to load.
let releaseForInfo=()=>{touchControls?.clear();inputs.clear();connection?.clearButtons();};
const pauseForMenu=()=>{releaseForInfo();if(mode==='online')connection?.setPaused(true);audio?.setVolume(0);last=0;acc=0;};
const info=mountInfo(pauseForMenu);
document.querySelector('#help')!.addEventListener('click',()=>{pauseForMenu();helpMenu.showModal();});
document.querySelector('#close-help')!.addEventListener('click',()=>{helpMenu.close();canvas.focus({preventScroll:true});});
document.addEventListener('close',()=>{last=0;acc=0;audio?.setVolume(document.querySelector('dialog[open]')||connection?.paused?0:1);},true);
const toButtons=(set:Set<number>)=>[...[...set]].reduce((a,b)=>a|b,0);
function fail(e:unknown){running=false;putText(status,t('loadError'));status.dataset.error='true';audio?.stop();console.error(e);}
function bind(next:Runtime){touchControls?.clear();inputs.clear();rt=next;referenceSound=undefined;dirty=true;renderedTick=-1;draws=0;audio.resetClock(rt.tick);rt.connectAudio((id,event,tick)=>audio.play(id,event,tick),tick=>audio.stop(tick));renderer=new Renderer(canvas,rt);renderer.showBoxes=(document.querySelector('#hitboxes') as HTMLInputElement).checked;running=true;held.clear();teamHeld.forEach(s=>s.clear());acc=0;last=0;stalled=0;delete status.dataset.error;delete canvas.dataset.networkError;}
try{
  const response=await fetch('/reference/game.json?v='+VERSION);if(!response.ok)throw Error('Game data HTTP '+response.status);
  const data=await response.json() as GameData;audio=new AudioBank(data);await audio.preload();bind(new Runtime(data));rt.boot();rt.root.set('soundf',1);renderer.draw();
  putText(status,'방향키와 Z/X/C로 조작');for(const button of document.querySelectorAll<HTMLButtonElement>('.game-bar button,#expand-game,#help,#host,#join-form button,[data-code]'))button.disabled=false;
  const begin=async(entry:'solo'|'local'|'title'='solo')=>{const request=++operation;try{
    if(mode==='solo'&&rt.root.frame>=3)soloSettings=rt.settings();
    closeMenus();inputs.clear();running=false;connection?.dispose();connection=undefined;document.querySelector<HTMLElement>('#match-chat')!.hidden=true;lobby.hidden=true;roomEntry.hidden=false;document.body.dataset.play='solo';document.body.dataset.paused='false';document.querySelector<HTMLElement>('#online-panel')!.hidden=true;audio.setVolume(1);
    await audio.unlock();if(request!==operation)return;audio.stop();mode=entry==='local'?'local':'solo';
    syncChat();const next=entry==='local'?new CoopRuntime(data):new Runtime(data);
    if(entry==='title'){next.boot();next.applySettings(soloSettings);}else if(entry==='solo')next.start(1,1,soloSettings);
    bind(next);canvas.focus({preventScroll:true});putText(status,entry==='local'?'한 기기 · 3인 플레이':entry==='title'?'방향키로 선택 · 공격 키로 시작':'방향키 이동 · Z 공격 · X 필살 · C 원호');
  }catch(e){if(request===operation)fail(e);}};
  start.addEventListener('click',()=>void begin());document.querySelector('#local')!.addEventListener('click',()=>void begin('local'));
  document.querySelector('#title')!.addEventListener('click',()=>void begin('title'));
  const chatViews=[new ChatView(document.querySelector<HTMLElement>('#lobby-chat')!,()=>connection,()=>{inputs.clear();connection?.clearButtons();},()=>{const ready=document.querySelector<HTMLButtonElement>('#ready-room')!;(ready.disabled?document.querySelector<HTMLButtonElement>('#close-online')!:ready).focus();},true),new ChatView(document.querySelector<HTMLElement>('#match-chat')!,()=>connection,()=>{inputs.clear();connection?.clearButtons();},()=>canvas.focus({preventScroll:true}))];
  const syncChat=()=>{for(const view of chatViews)view.update();document.querySelector<HTMLElement>('#match-chat')!.hidden=!connection?.session;};
  const networkChanged=()=>{
    syncChat();
    if(!connection)return;const c=connection,details=c.diagnostics();canvas.dataset.network=JSON.stringify(details);
    lobby.hidden=!!c.session&&!c.error;roomEntry.hidden=true;putText(document.querySelector('#room-code')!,c.room);
    putText(document.querySelector('#lobby-status')!,c.error||c.status);document.querySelector<HTMLElement>('#lobby-status')!.dataset.error=String(!!c.error);
    const list=document.querySelector('#room-players')!;
    list.replaceChildren(...[0,1,2].map(slot=>{const li=document.createElement('li');const name=document.createElement('span'),state=document.createElement('span');name.className='player-name';state.className='player-state';name.textContent=playerLabel(playerName(String(slot+1)+'P',slot),slot===c.slot?'me':undefined);putText(state,!c.members.includes(slot)?'빈자리':c.connected[slot]?c.ready[slot]?'준비 완료':'준비 전':'연결 중');li.append(name,state);li.dataset.ready=String(c.ready[slot]);li.dataset.occupied=String(c.members.includes(slot));li.dataset.self=String(slot===c.slot);return li;}));
    const ready=document.querySelector<HTMLButtonElement>('#ready-room')!,go=document.querySelector<HTMLButtonElement>('#start-room')!;
    const allConnected=c.members.every(s=>c.connected[s]);ready.disabled=!c.canReady||!allConnected;ready.setAttribute('aria-pressed',String(c.ready[c.slot]));putText(ready,!allConnected?'연결 대기':c.ready[c.slot]?'준비 취소':'준비');putText(document.querySelector('.lobby-note')!,allConnected?'접속한 사람만 준비하면 시작합니다. 빈자리는 기다리지 않습니다.':'친구들의 연결을 기다리고 있습니다.');go.hidden=c.slot!==0;go.disabled=!c.canStart;putText(go,c.members.length+'명으로 시작');
    document.querySelector<HTMLElement>('#online-panel')!.hidden=!c.session||!!c.error;
    const pause=document.querySelector<HTMLButtonElement>('#pause-room')!;putText(pause,c.ownPaused?'계속하기':'일시정지');pause.setAttribute('aria-pressed',String(c.ownPaused));pause.hidden=!c.ownPaused;
    putText(document.querySelector('#connection-details')!,t('connectionStats',{mode:t(details.relaySlots.length?'relay':'direct'),delay:details.inputDelayMs,rtt:Object.values(details.rttMs).join(' / ')||t('measuring')})+(c.hash?t('checkpoint',{tick:c.hashTick}):'')+(c.signalAvailable?'':t('noSignal')));
    if(c.error){document.body.dataset.play='solo';if(!onlineMenu.open)onlineMenu.showModal();running=false;audio.stop();putText(status,c.error);status.dataset.error='true';canvas.dataset.networkError=c.errorCode;return;}
    if(c.session&&rt!==c.session.rt){mode='online';chatViews[1].markRead();closeMenus();document.body.dataset.play='online';bind(c.session.rt);canvas.focus({preventScroll:true});}
    document.body.dataset.paused=String(c.paused);audio.setVolume(c.paused||document.querySelector('dialog[open]')?0:1);
    if(c.session){putText(document.querySelector('#player-badge')!,`${playerName(String(c.slot+1)+'P',c.slot)} · 온라인 ${c.participants.length}인`);if(details.recoveringSlots.length){putText(status,c.status);return;}const role=c.session.rt.merged?c.participants.length===1?'로봇 이동·공격·가드':c.slot===0?(c.participants.length===2?'로봇 이동·점프 + 빈자리 역할':'로봇 이동·점프'):c.slot===1?'로봇 공격·필살':'로봇 가드·결정타':'방향키 / ZXC';putText(status,c.paused?c.pausedSlots.map(s=>s+1+'P').join(', ')+' 일시정지 · 모두 해제하면 계속됩니다.':c.session.rt.merged?role:'Enter 채팅 · 방향키 이동 · Z 공격 · X 필살 · C 결정타');}
  };
  const openRoom=async(room?:string)=>{const request=++operation;if(mode==='solo')soloSettings=rt.settings();inputs.clear();running=false;connection?.dispose();connection=undefined;await audio.unlock();if(request!==operation)return;audio.stop();document.body.dataset.play='lobby';roomEntry.hidden=true;lobby.hidden=false;putText(document.querySelector('#lobby-status')!,'연결 중…');putText(document.querySelector('#room-code')!,'');document.querySelector('#room-players')!.replaceChildren();for(const id of ['#ready-room','#start-room'])document.querySelector<HTMLButtonElement>(id)!.disabled=true;document.querySelector<HTMLElement>('#start-room')!.hidden=true;putText(document.querySelector('#ready-room')!,'준비');if(!onlineMenu.open)onlineMenu.showModal();connection=new Connection(networkChanged,data,{},document.querySelector<HTMLSelectElement>('#transport')!.value==='relay');connection.setHidden(document.hidden);try{await connection.open(room);}catch(e){if(request===operation)putText(document.querySelector('#lobby-status')!,String(e));}};
  document.querySelector('#online')!.addEventListener('click',showOnline);
  document.querySelector('#close-online')!.addEventListener('click',()=>{if(connection)void begin('title');else onlineMenu.close();});
  onlineMenu.addEventListener('cancel',e=>{e.preventDefault();if(connection)void begin('title');else onlineMenu.close();});
  document.querySelector('#host')!.addEventListener('click',()=>void openRoom().catch(fail));
  document.querySelector('#join-form')!.addEventListener('submit',e=>{e.preventDefault();const room=(document.querySelector('#room') as HTMLInputElement).value.trim().toUpperCase();void openRoom(room).catch(fail);});
  document.querySelector('#cancel-room')!.addEventListener('click',()=>void begin('title'));
  document.querySelector('#ready-room')!.addEventListener('click',()=>connection?.setReady(!connection.ready[connection.slot]));
  document.querySelector('#start-room')!.addEventListener('click',()=>connection?.requestStart());
  document.querySelector('#pause-room')!.addEventListener('click',()=>{clearInput();connection?.setPaused(!connection.ownPaused);if(!connection?.ownPaused)canvas.focus({preventScroll:true});});
  document.querySelector('#leave-room')!.addEventListener('click',()=>void begin('title'));
  // Invites include the game, room code and player count.
  const inviteText=()=>connection?t('inviteMessage',{code:connection.room,n:connection.members.length}):'';
  const copyInvite=()=>{if(connection)void navigator.clipboard.writeText(inviteText()+'\n'+location.origin+'/#room='+connection.room).then(()=>{putText(document.querySelector('#lobby-status')!,'초대 링크를 복사했습니다.');}).catch(()=>{putText(document.querySelector('#lobby-status')!,'방 코드를 직접 전달해주세요.');});};
  document.querySelector('#copy-room')!.addEventListener('click',copyInvite);
  // Native sharing switches apps; the room keeps the seat during its reconnect grace.
  const sendRoom=document.querySelector<HTMLButtonElement>('#send-room')!;sendRoom.hidden=typeof navigator.share!=='function';
  sendRoom.addEventListener('click',()=>{const room=connection;if(!room)return;void shareRoomInvite(typeof navigator.share==='function'?data=>navigator.share(data):undefined,{title:document.title,text:inviteText(),url:location.origin+'/#room='+room.room},()=>{if(connection===room&&room.alive)putText(document.querySelector('#lobby-status')!,'공유창을 열지 못했습니다. 초대 복사를 이용해주세요.');});});
  const invited=/^#room=([A-Fa-f0-9]{8})$/.exec(location.hash);if(invited){(document.querySelector('#room') as HTMLInputElement).value=invited[1].toUpperCase();showOnline();}
  document.querySelector('#sound')!.addEventListener('change',e=>{audio.enabled=(e.target as HTMLInputElement).checked;if(mode==='solo')rt.root.set('soundf',audio.enabled?1:0);if(audio.enabled)void audio.unlock().catch(fail);canvas.focus({preventScroll:true});});
  document.querySelector('#hitboxes')!.addEventListener('change',e=>{renderer.showBoxes=(e.target as HTMLInputElement).checked;canvas.focus({preventScroll:true});});
  canvas.addEventListener('pointermove',e=>{const b=canvas.getBoundingClientRect();rt.mouse=[(e.clientX-b.left)*600/b.width,(e.clientY-b.top)*330/b.height];});
  const mouseAt=(e:PointerEvent)=>{const b=canvas.getBoundingClientRect();rt.mouse=[(e.clientX-b.left)*600/b.width,(e.clientY-b.top)*330/b.height];};
  let pressedButton:ReturnType<Renderer['buttonAt']>;
  canvas.addEventListener('pointercancel',()=>{pressedButton=undefined;});
  canvas.addEventListener('pointerleave',()=>{pressedButton=undefined;});
  canvas.addEventListener('pointerdown',e=>{if(mode!=='solo')return;mouseAt(e);canvas.focus({preventScroll:true});void audio.unlock().catch(fail);pressedButton=renderer.buttonAt(...rt.mouse);for(const c of rt.executionClips())for(const event of c.events)if(event.on.includes('mouseDown'))rt.queue.push({c,b:event.b});rt.flush();dirty=true;});
  canvas.addEventListener('pointerup',e=>{if(mode!=='solo')return;mouseAt(e);const button=renderer.buttonAt(...rt.mouse);if(button&&button===pressedButton)rt.release(button);pressedButton=undefined;for(const c of rt.executionClips())for(const event of c.events)if(event.on.includes('mouseUp'))rt.queue.push({c,b:event.b});rt.flush();dirty=true;canvas.focus({preventScroll:true});});

  const editable=(target:EventTarget|null)=>target instanceof HTMLElement&&!!target.closest('input,textarea,select,button,[role=combobox],[role=listbox],[role=option],[contenteditable="true"],[role="dialog"],dialog,summary,[role="log"]');
  window.addEventListener('keydown',e=>{
    if(e.key==='Enter'&&!e.isComposing&&!shortcut(e)&&!editable(e.target)&&mode==='online'&&connection?.session&&!document.querySelector('dialog[open]')){e.preventDefault();inputs.clear();chatViews[1].focus();return;}
    if(e.defaultPrevented||shortcut(e)||editable(e.target)||connection&&!connection.session||mode==='online'&&connection?.paused)return;
    if(mode!=='solo'){
      const mapped=playerCodes[e.code];if(!mapped)return;
      const [slot,bit]=mapped;if(mode==='online'&&slot!==0)return;e.preventDefault();
      inputs.set('key:'+e.code,mode==='online'?connection?.slot??0:slot,bit,true);return;
    }
    // Tab (moving focus) and function keys (reload, devtools) stay with the browser; other keys may be remapped in KEY CONFIG.
    if(e.key==='Tab'||/^F\d{1,2}$/.test(e.key))return;
    const code=codes[e.code]||e.keyCode;if(!code)return;e.preventDefault();void audio.unlock().catch(fail);
    try{inputs.set('key:'+e.code,0,code,true);}catch(error){fail(error);}
  });
  window.addEventListener('keyup',e=>{try{inputs.set('key:'+e.code,0,0,false);}catch(error){fail(error);}});
  const clearInput=()=>{try{touchControls?.clear();inputs.clear();connection?.clearButtons();}catch(error){fail(error);}pressedButton=undefined;last=0;acc=0;};
  releaseForInfo=clearInput;
  document.addEventListener('focusin',e=>{if(editable(e.target))clearInput();});
  window.addEventListener('blur',clearInput);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)clearInput();connection?.setHidden(document.hidden);});
  touchControls=bindTouchControls(document.querySelector<HTMLElement>('.touch')!,()=>running&&!(connection&&!connection.session)&&!(mode==='online'&&connection?.paused),()=>{const active=document.activeElement;if(active instanceof HTMLInputElement)active.blur();canvas.focus({preventScroll:true});void audio.unlock().catch(fail);},(source,index,down)=>{
    try{inputs.set(source,mode==='online'?connection?.slot??0:0,mode==='solo'?Number(rt.root.get(controlKeys[index])):1<<index,down);}catch(error){fail(error);}
  });
  mountMobileView(clearInput);
  let controlSignature='';
  const touchButtons=[...document.querySelectorAll<HTMLButtonElement>('[data-code]')];
  function updateControls(){
    const keys=controlKeys.map((key,index)=>mode==='solo'?Number(rt.root.get(key)):[37,39,38,40,90,88,67][index]);
    const encoded=JSON.stringify(keys),signature=mode+encoded;canvas.dataset.controls=encoded;
    if(signature===controlSignature)return;controlSignature=signature;
    putText(document.querySelector('#movement-keys')!,`${keyLabel(keys[0])} ${keyLabel(keys[1])} / ${keyLabel(keys[2])}`);
    for(const [selector,index] of [['#attack-key',4],['#special-key',5],['#assist-key',6]] as const)putText(document.querySelector(selector)!,keyLabel(keys[index]));
    for(const button of touchButtons){const index=[37,39,38,40,90,88,67].indexOf(Number(button.dataset.code)),label=keyLabel(keys[index]);putText(button,label);if(index>=4)button.dataset.actionLabel=t(index===6?(mode==='solo'?'touchAssist':'touchFinish'):index===4?'touchAttack':'touchSpecial');putAttr(button,'aria-label',t(index===6&&mode!=='solo'?'finisher':['left','right','jump','down','attack','special','assist'][index])+' ('+label+')');}
    canvas.setAttribute('aria-label',`${t('brand')}. ${t('move')}: ${keyLabel(keys[0])} / ${keyLabel(keys[1])}. ${t('jump')}: ${keyLabel(keys[2])}. ${t('attack')}: ${keyLabel(keys[4])}. ${t('special')}: ${keyLabel(keys[5])}. ${t(mode==='solo'?'assist':'finisher')}: ${keyLabel(keys[6])}.`);
  }
  function frame(now:number){
    if(running&&!document.querySelector('dialog[open]')){
      if(mode==='solo'){
        const value=Number(rt.root.get('soundf'));
        if(value!==referenceSound){referenceSound=value;audio.enabled=value===1;(document.querySelector('#sound') as HTMLInputElement).checked=audio.enabled;}
      }
      if(!last)last=now;acc+=Math.min(100,now-last);last=now;acc=Math.min(acc,3*1000/24);
      try{
        let n=0;
        while(acc>=1000/24&&n++<3){
          if(mode==='online'&&connection){
            if(connection.paused){acc=0;stalled=0;break;}
            if(!connection.advance(toButtons(teamHeld[connection.slot]))){
              if(!stalled)stalled=now;
              if(now-stalled>1000&&!connection.error)putText(status,'친구 입력 대기 중 · '+connection.waiting.map(s=>s+1+'P').join(', '));
              break;
            }
            stalled=0;
          }else if(rt instanceof CoopRuntime)rt.stepTeam(teamHeld.map(toButtons));else rt.step();
          acc-=1000/24;
        }
        if(dirty||renderedTick!==rt.tick){renderer.draw();renderedTick=rt.tick;dirty=false;draws++;}
        if(document.body.dataset.scene!==String(rt.root.frame))document.body.dataset.scene=String(rt.root.frame);
        updateControls();
        const actors=rt.all().filter(c=>c.name==='a'||/^p[23]_a$/.test(c.name)),sound=audio.diagnostics();
        Object.assign(canvas.dataset,{
          tick:String(rt.tick),draws:String(draws),buttons:JSON.stringify(teamHeld.map(toButtons)),source:data.source.sha256,actors:String(actors.length),
          positions:actors.map(c=>`${c.name}:${c.m[4].toFixed(1)},${c.m[5].toFixed(1)}`).join(';'),
          phase:String(rt.root.get('playmode')),hp:String(rt.root.get('HP')),frame:String(rt.root.frame),
          errors:String(rt.errors.length),mode,heroFrame:String(rt.root.get('s0')?.get('a')?.frame??0),
          hash:connection?.hash??'',network:JSON.stringify(connection?.diagnostics()??{}),audioReady:String(sound.decoded),audioActive:String(sound.active)
        });
        if(mode==='local'&&rt instanceof CoopRuntime&&rt.merged)putText(status,'공유 로봇 · 1P 이동/점프 · 2P 공격/필살 · 3P 가드/결정타');
      }catch(e){fail(e);}
    }
    requestAnimationFrame(frame);
  }
  window.addEventListener('languagechange',()=>{dirty=true;controlSignature='';networkChanged();for(const view of chatViews)view.update();});
  applyTranslations();
  requestAnimationFrame(frame);
}catch(e){fail(e);}
