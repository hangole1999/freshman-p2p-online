import { localeHint, matchLocaleTag } from './locale-hint.ts';
import {EN} from './i18n/en.ts';
import {SOURCE} from './i18n/source-map.ts';
import {VERSION} from './version.ts';
export const languages=[['en','English'],['ko','한국어'],['ja','日本語'],['zh-CN','简体中文'],['zh-TW','繁體中文'],['es','Español'],['pt-BR','Português (Brasil)'],['fr','Français'],['de','Deutsch'],['ru','Русский'],['uz','O‘zbekcha'],['hi','हिन्दी'],['id','Bahasa Indonesia'],['vi','Tiếng Việt'],['it','Italiano'],['tr','Türkçe']] as const;
let locale='en',messages=EN,request=0;
export const currentLocale=()=>locale;
export function t(key:string,values:Record<string,string|number>={}):string{return (messages[key]??EN[key]??key).replace(/\{(\w+)\}/g,(_,k)=>String(values[k]??'{'+k+'}'));}
/** Player names are literal data; translate only a separate UI suffix. */
export const playerLabel=(name:string,suffix?:'me'|'previousPlayer')=>name+(suffix?' · '+t(suffix):'');
export function source(value:unknown):string{
 const raw=String(value??'');if(/^키 \d+$/.test(raw))return t('keyNumber',{n:raw.slice(2)});if(SOURCE[raw])return t(SOURCE[raw]);
 let match=/^(\d)P · 온라인 (\d)인$/.exec(raw);if(match)return t('playerOnline',{p:match[1],n:match[2]});
 match=/^(.+) · 온라인 ([1-3])인$/.exec(raw);if(match)return t('playerOnlineName',{name:match[1],n:match[2]});
 match=/^(\d)명으로 시작$/.exec(raw);if(match)return t('startPlayers',{n:match[1]});
 match=/^([\dP, ]+) 일시정지 · 모두 해제하면 계속됩니다\.$/.exec(raw);if(match)return t('pausedBy',{players:match[1]});
 match=/^친구 입력 대기 중 · (.*)$/.exec(raw);if(match)return t('inputWait',{players:match[1]});
 match=/^(\d)P 연결을 복구하는 중…$/.exec(raw);if(match)return t('recovering',{p:match[1]});
 match=/^(\d)인 (?:협동 )?연결됨$/.exec(raw);if(match)return t('netConnected',{n:match[1]});
 // Guest labels are literal; only the interface suffix is translated.
 match=/^(.+) · 나$/.exec(raw);if(match)return match[1]+' · '+t('me');
 match=/^(.+) · 이전 참가자$/.exec(raw);if(match)return match[1]+' · '+t('previousPlayer');
 if(/후레쉬맨/.test(raw))return t('brand')+' · '+t('controls');
 if(/연결|전송|참가자|시작 준비|직접/.test(raw)&&/[가-힣]/.test(raw))return t('netLost');
 return raw;
}
export function putText(element:Element,value:unknown):void{const raw=String(value??'');(element as HTMLElement).dataset.l10nRaw=raw;const text=source(raw);if(element.textContent!==text)element.textContent=text;}
export function putAttr(element:Element,name:string,value:string):void{const el=element as HTMLElement;const attrs=JSON.parse(el.dataset.l10nAttrs??'{}');attrs[name]=value;el.dataset.l10nAttrs=JSON.stringify(attrs);el.setAttribute(name,source(value));}
export function applyTranslations(root:ParentNode=document):void{
 for(const el of root.querySelectorAll<HTMLElement>('[data-i18n]'))el.textContent=t(el.dataset.i18n!);
 for(const el of root.querySelectorAll<HTMLElement>('[data-i18n-label]'))el.setAttribute('aria-label',t(el.dataset.i18nLabel!));
 for(const el of root.querySelectorAll<HTMLInputElement>('[data-i18n-placeholder]'))el.placeholder=t(el.dataset.i18nPlaceholder!);
 for(const el of root.querySelectorAll<HTMLElement>('[data-l10n-raw]')){const text=source(el.dataset.l10nRaw);if(el.textContent!==text)el.textContent=text;}
 for(const el of root.querySelectorAll<HTMLElement>('[data-l10n-attrs]'))for(const [key,value]of Object.entries(JSON.parse(el.dataset.l10nAttrs!)))el.setAttribute(key,source(value));
}
export async function setLocale(code:string,persist=true):Promise<boolean>{
 if(!languages.some(([c])=>c===code))return false;const own=++request;
 try{let next=EN;if(code!=='en'){const response=await fetch('/locales/'+code+'.json?v='+VERSION);if(!response.ok)throw Error('language');const pack=await response.json() as {locale:string;messages:Record<string,string>};if(pack.locale!==code||Object.keys(EN).some(k=>typeof pack.messages[k]!=='string'))throw Error('language');next=pack.messages;}
  if(own!==request)return false;locale=code;messages=next;if(typeof document!=='undefined'){document.documentElement.lang=code;applyTranslations();window.dispatchEvent(new Event('languagechange'));}if(persist)try{localStorage.setItem('freshman.language',code);}catch{}return true;
 }catch{return false;}
}
/** First supported browser language; English when none matches. */
export function browserLocale(tags:readonly string[]):string{for(const raw of tags){const match=matchLocaleTag(languages.map(([id])=>id),raw);if(match)return match;}return 'en';}
export async function initLocale():Promise<void>{let code:string|null=null;try{code=localStorage.getItem('freshman.language');}catch{}if(!languages.some(([id])=>id===code))code=localeHint(languages.map(([id])=>id))??browserLocale(typeof navigator==='undefined'?[]:navigator.languages?.length?navigator.languages:[navigator.language??'']);if(!await setLocale(code!,false))await setLocale('en',false);}
