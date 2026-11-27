import {currentLocale} from './i18n.ts';
import {INFO_COPY,type InfoKey} from './info-copy.ts';

export const ORIGINAL_GAME_TITLE='無個性戦隊○○レンジャー';
export function infoText(key:InfoKey):string{
 const pack=INFO_COPY[currentLocale() as keyof typeof INFO_COPY]??INFO_COPY.en;
 return pack[key];
}
export function applyInfo(root:ParentNode=document):void{
 for(const node of root.querySelectorAll<HTMLElement>('[data-info]'))node.textContent=infoText(node.dataset.info as InfoKey);
 for(const node of root.querySelectorAll<HTMLElement>('[data-info-label]'))node.setAttribute('aria-label',infoText(node.dataset.infoLabel as InfoKey));
 for(const node of root.querySelectorAll<HTMLAnchorElement>('[data-info-page]')){
  const hash=node.hash;
  node.href='/about.html?lang='+encodeURIComponent(currentLocale())+hash;
 }
}

/** Native modal enhancement; the real /about.html links remain usable without JS. */
export function mountInfo(onOpen:()=>void=()=>{}):{close:()=>void}{
 const dialog=document.querySelector<HTMLDialogElement>('#about-menu');
 applyInfo();
 window.addEventListener('languagechange',()=>applyInfo());
 if(!dialog)return {close:()=>{}};
 let opener:HTMLElement|null=null;
 const close=()=>{if(dialog.open)dialog.close();};
 for(const link of document.querySelectorAll<HTMLAnchorElement>('[data-open-info]')){
  link.setAttribute('aria-haspopup','dialog');link.setAttribute('aria-controls',dialog.id);
  link.addEventListener('click',event=>{
   if(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
   event.preventDefault();opener=link;onOpen();
   const otherOpen=document.querySelector('dialog[open]');
   dialog.dataset.nested=String(!!otherOpen);
   if(!dialog.open)dialog.showModal();
   const heading=dialog.querySelector<HTMLElement>(link.dataset.openInfo==='rights'?'#about-rights-heading':'#about-heading');
   dialog.scrollTop=0;
   if(link.dataset.openInfo==='rights'&&heading){
    const header=dialog.querySelector<HTMLElement>('.dialog-heading');
    dialog.scrollTop+=heading.getBoundingClientRect().top-dialog.getBoundingClientRect().top-(header?.getBoundingClientRect().height??0)-16;
   }
   heading?.focus({preventScroll:true});
  });
 }
 dialog.querySelector('[data-info-close]')?.addEventListener('click',close);
 dialog.addEventListener('close',()=>{
  const target=opener;opener=null;dialog.scrollTop=0;
  if(target?.isConnected&&!target.closest('dialog:not([open])'))target.focus({preventScroll:true});
 });
 return {close};
}
