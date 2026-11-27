import test from 'node:test';
import assert from 'node:assert/strict';
import {localeHint, matchLocaleTag} from '../src/locale-hint.ts';
const codes=["en", "ko", "ja", "zh-CN", "zh-TW", "es", "pt-BR", "fr", "de"];
test('recognizes supported URL languages and preserves Chinese scripts and locale aliases',()=>{
 for(const code of codes)assert.equal(localeHint(codes,'?lang='+encodeURIComponent(code)),code);
 for(const [tag,want] of [['zh-TW','zh-TW'],['zh-Hant-CN','zh-TW'],['zh-Hans-HK','zh-CN'],['pt-BR','pt-BR'],['ja-JP','ja'],['es-419','es'],['EN_us','en']])assert.equal(matchLocaleTag(codes,tag),want);
});
test('ignores ambiguous or unsupported URL hints instead of changing fallback language',()=>{
 for(const query of ['?lang=ja&lang=fr','?lang=&lang=ja','?lang=','?lang=zh-invalid-','?lang=zhh','?lang=%3Cscript%3E','?lang=xx-YY','?ui_locales=ja','?language=ja'])assert.equal(localeHint(codes,query),null);
});
test('reading a hint leaves invitation URL bytes untouched',()=>{
 const url=new URL('https://example.test/?lang=ja-JP&room=SYNTHETIC#invite');
 const before=url.href;assert.equal(localeHint(codes,url.search),'ja');assert.equal(url.href,before);
});
