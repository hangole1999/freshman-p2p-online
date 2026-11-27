import { playerName } from './player-identity.ts';
import {putText,putAttr,t,playerLabel} from './i18n.ts';
import type {Connection,ChatMessage} from './net/connection.ts';
export const composingKey=(event:{isComposing:boolean;keyCode:number},active:boolean)=>event.isComposing||active||event.keyCode===229;
/** Approved player names are data; only the historical-author suffix is UI copy. */
export const chatAuthorLabel=(name:string,current:boolean)=>playerLabel(name,current?undefined:'previousPlayer');
/** Room-local, plain-text chat. No innerHTML, persistence, nickname or URL previews. */
export class ChatView {
  readonly details:HTMLDetailsElement;
  private log:HTMLUListElement;
  private input:HTMLInputElement;
  private send:HTMLButtonElement;
  private note:HTMLElement;
  private badge:HTMLElement;
  private newer:HTMLButtonElement;
  private counter:HTMLElement;
  private connection?:Connection;
  private revision=-1;
  private composing=false;
  private unread=0;
  private lastId='';
  private hint='';
  private submitted?:{seq:number;text:string};
  private getConnection:()=>Connection|undefined;
  constructor(container:HTMLElement,getConnection:()=>Connection|undefined,releaseInput:()=>void,focusGame:()=>void,open=false){
    this.getConnection=getConnection;
    const prefix=container.id;this.hint=open?'Enter 전송 · Esc 준비로':'Enter 전송 · Esc 게임으로';
    this.details=document.createElement('details');this.details.className='chat-panel';this.details.open=open;
    const summary=document.createElement('summary');const heading=document.createElement('span');heading.dataset.i18n='chat';putText(heading,'채팅');summary.append(heading);this.badge=document.createElement('span');this.badge.className='chat-badge';this.badge.setAttribute('aria-live','polite');summary.append(this.badge);
    this.log=document.createElement('ul');this.log.className='chat-log';this.log.setAttribute('role','log');this.log.setAttribute('aria-live','polite');this.log.setAttribute('aria-relevant','additions');putAttr(this.log,'aria-label','방 대화');this.log.tabIndex=0;
    this.newer=document.createElement('button');this.newer.type='button';this.newer.className='chat-new';putText(this.newer,'새 메시지 ↓');this.newer.hidden=true;this.newer.addEventListener('click',()=>{this.log.scrollTop=this.log.scrollHeight;this.newer.hidden=true;});
    const form=document.createElement('form');form.className='chat-form';
    const label=document.createElement('label');label.htmlFor=prefix+'-input';label.className='sr-only';putText(label,'채팅 메시지');
    this.input=document.createElement('input');this.input.id=label.htmlFor;this.input.type='text';this.input.maxLength=160;this.input.autocomplete='off';putAttr(this.input,'placeholder','메시지 입력');this.input.setAttribute('aria-describedby',prefix+'-note '+prefix+'-count');
    this.send=document.createElement('button');this.send.type='submit';putText(this.send,'보내기');
    this.counter=document.createElement('span');this.counter.id=prefix+'-count';this.counter.className='chat-count';
    this.note=document.createElement('p');this.note.id=prefix+'-note';this.note.className='chat-note';this.note.setAttribute('role','status');
    form.append(label,this.input,this.send);this.details.append(summary,this.log,this.newer,form,this.counter,this.note);container.append(this.details);
    if(!open){const close=document.createElement('button');close.type='button';close.className='chat-close';close.textContent='×';close.dataset.i18nLabel='close';putAttr(close,'aria-label','닫기');close.addEventListener('click',()=>{this.details.open=false;this.input.blur();focusGame();});this.details.append(close);}
    this.input.addEventListener('focus',releaseInput);this.log.addEventListener('focus',releaseInput);summary.addEventListener('focus',releaseInput);summary.addEventListener('click',releaseInput);
    this.log.addEventListener('scroll',()=>{if(this.log.scrollHeight-this.log.scrollTop-this.log.clientHeight<24)this.newer.hidden=true;});
    this.input.addEventListener('input',()=>this.refreshComposer());
    this.input.addEventListener('compositionstart',()=>{this.composing=true;});this.input.addEventListener('compositionend',()=>{this.composing=false;this.refreshComposer();});
    this.input.addEventListener('keydown',e=>{
      if(e.key==='Enter'&&(composingKey(e,this.composing))){e.preventDefault();return;}
      if(e.key==='Escape'&&!e.isComposing&&!this.composing){e.preventDefault();e.stopPropagation();if(!open)this.details.open=false;focusGame();}
    });
    form.addEventListener('submit',e=>{e.preventDefault();const c=getConnection();if(this.composing||!c||!this.input.value.trim()||c.chatPending)return;
      const text=this.input.value,seq=c.sendChat(text);if(seq)this.submitted={seq,text};this.refreshComposer();
    });
    this.details.addEventListener('toggle',()=>{if(this.details.open){this.unread=0;putText(this.badge,'');this.log.scrollTop=this.log.scrollHeight;}else if(document.activeElement===this.input){this.input.blur();focusGame();}});
  }
  markRead(){this.unread=0;putText(this.badge,'');}
  focus(){this.details.open=true;this.input.focus({preventScroll:true});}
  private id(m:ChatMessage){return `${m.slot}:${m.generation}:${m.seq}`;}
  private refreshComposer(){const c=this.getConnection();this.details.dataset.state=!c?.canChat?'offline':c.chatError?'error':c.chatPending?'pending':'ready';this.input.disabled=!c?.canChat;this.send.disabled=!c?.canChat||!!c.chatPending||!this.input.value.trim();putText(this.counter,this.input.value.length+'/160');
    const note=!c?.canChat?((!c||c.phase==='opening')?'채팅 연결 중…':'채팅 연결이 종료됐습니다.'):c.chatError|| (c.chatPending?'전송 중…':this.hint);if(this.note.textContent!==note)putText(this.note,note);
  }
  update(){
    this.log.dataset.empty=t('noMessages');
    const c=this.getConnection();if(c!==this.connection){this.connection=c;this.revision=-1;this.log.replaceChildren();this.lastId='';this.unread=0;putText(this.badge,'');this.input.value='';this.submitted=undefined;this.newer.hidden=true;}
    if(!c){this.refreshComposer();return;}
    if(this.submitted&&c.chatMessages.some(m=>m.slot===c.slot&&m.seq===this.submitted!.seq&&c.isCurrentChatAuthor(m))){if(this.input.value===this.submitted.text)this.input.value='';this.submitted=undefined;}
    if(this.revision!==c.chatRevision){
      this.revision=c.chatRevision;const bottom=this.log.scrollHeight-this.log.scrollTop-this.log.clientHeight<24;
      const existing=new Set([...this.log.children].map(e=>(e as HTMLElement).dataset.message));
      const wanted=new Set(c.chatMessages.map(m=>this.id(m)));for(const row of [...this.log.children])if(!wanted.has((row as HTMLElement).dataset.message!))row.remove();
      for(const m of c.chatMessages){const id=this.id(m);if(existing.has(id))continue;const row=document.createElement('li');row.dataset.message=id;const author=document.createElement('b');author.textContent=chatAuthorLabel(m.displayName ?? playerName(String(m.slot+1)+'P',m.slot),c.isCurrentChatAuthor(m));const text=document.createElement('span');text.textContent=m.text;row.append(author,text);this.log.append(row);if(!this.details.open)this.unread++;}
      const id=c.chatMessages.length?this.id(c.chatMessages.at(-1)!):'';
      if(id!==this.lastId){if(bottom||!this.lastId)this.log.scrollTop=this.log.scrollHeight;else if(this.details.open)this.newer.hidden=false;this.lastId=id;}
      putText(this.badge,this.unread?String(Math.min(99,this.unread))+(this.unread>99?'+':''):'');
    }
    // Labels must also follow slot replacement even when no new message arrives.
    for(const [i,row] of [...this.log.children].entries()){const m=c.chatMessages[i];if(m){const label=chatAuthorLabel(m.displayName ?? playerName(String(m.slot+1)+'P',m.slot),c.isCurrentChatAuthor(m)),author=row.querySelector('b')!;if(author.textContent!==label)author.textContent=label;}}
    this.refreshComposer();
  }
}
