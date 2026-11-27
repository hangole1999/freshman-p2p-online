import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EN } from '../src/i18n/en.ts';
import { SOURCE } from '../src/i18n/source-map.ts';
import { INFO_COPY } from '../src/info-copy.ts';

const locales=['en','ko','ja','zh-CN','zh-TW','es','pt-BR','fr','de','ru','uz','hi','id','vi','it','tr'];
const placeholders=text=>[...text.matchAll(/\{(\w+)\}/g)].map(match=>match[1]).sort();
test('all 16 interface packs retain every core key and interpolation placeholder', () => {
  for(const locale of locales) {
    const pack=JSON.parse(readFileSync(new URL('../public/locales/'+locale+'.json',import.meta.url),'utf8'));
    assert.equal(pack.locale,locale);
    assert.deepEqual(Object.keys(pack.messages).sort(),Object.keys(EN).sort());
    for(const [key,value] of Object.entries(EN)) {
      assert.equal(typeof pack.messages[key],'string');
      assert.deepEqual(placeholders(pack.messages[key]),placeholders(value),locale+':'+key);
    }
    assert.deepEqual(Object.keys(INFO_COPY[locale]).sort(),Object.keys(INFO_COPY.en).sort());
  }
  assert.ok(Object.values(SOURCE).every(key=>typeof EN[key]==='string'));
});
