import {t} from './i18n.ts';
/** Presentation only. No viewport lock or forced orientation; page zoom stays available. */
export function mountMobileView(releaseInput:()=>void){
 const button=document.querySelector<HTMLButtonElement>('#expand-game')!;
 let expanded=false,scrollY=0;
 const label=()=>{button.setAttribute('aria-label',t(expanded?'exitView':'expandGame'));button.setAttribute('aria-pressed',String(expanded));};
 const toggle=(next:boolean)=>{releaseInput();expanded=next;if(next)scrollY=window.scrollY;document.body.classList.toggle('game-expanded',next);label();if(!next)window.scrollTo(0,scrollY);};
 button.addEventListener('click',()=>toggle(!expanded));window.addEventListener('languagechange',label);
 window.addEventListener('keydown',e=>{if(!e.defaultPrevented&&!(e.target as HTMLElement)?.closest('[role=combobox],[role=listbox],[role=option]')&&e.key==='Escape'&&expanded&&!document.querySelector('dialog[open]')&&!(e.target instanceof HTMLInputElement)){e.preventDefault();toggle(false);}});
 const viewport=()=>{const v=window.visualViewport;document.documentElement.style.setProperty('--visible-height',(v?.height??innerHeight)+'px');document.documentElement.style.setProperty('--keyboard-inset',Math.max(0,innerHeight-(v?.height??innerHeight)-(v?.offsetTop??0))+'px');};
 const focus=()=>document.body.classList.toggle('chat-typing',!!document.activeElement?.closest('#match-chat input'));
 document.addEventListener('focusin',focus);document.addEventListener('focusout',()=>queueMicrotask(focus));
 window.addEventListener('resize',()=>{releaseInput();viewport();});window.visualViewport?.addEventListener('resize',viewport);window.visualViewport?.addEventListener('scroll',viewport);viewport();label();
}
