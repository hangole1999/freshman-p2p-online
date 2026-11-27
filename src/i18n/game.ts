import {t} from '../i18n.ts';
export const gameTextKeys:Record<number,string>={
1195:'turtle',1196:'bird',1197:'porcupine',1198:'mole',1199:'bagworm',1200:'gray',1201:'wasp',1202:'red',1203:'blue',1204:'yellow',1205:'robot',1226:'stageSelect',1227:'keys',1228:'controls',1231:'settings',1232:'startGame',1235:'pressKey',1247:'moveLeft',1248:'moveRight',1249:'jump',1250:'title',1251:'down',1252:'left',1253:'right',1254:'up',1255:'confirm',1256:'reset',1257:'attack',1258:'keyNote',1259:'switch',1260:'special',1262:'keys',1270:'title',1271:'reset',1272:'sound',1274:'settings',1275:'scoreDisplay',1276:'hitEffects',1277:'on',1278:'on',1279:'on',1280:'off',1281:'off',1282:'off',1283:'quality',1284:'high',1285:'low',1286:'medium',1289:'simple',1292:'heavy',1293:'light',1295:'nonRobot',1296:'controls',1297:'title',1298:'defaultKeys',1299:'comboHelp',1300:'cancelHelp',1301:'shot',1302:'assistHelp',1303:'bossFinishHelp',1304:'guard',1306:'dashInvul',1307:'flipInvul',1308:'nonRobot',1309:'attack',1310:'special',1311:'switch',1312:'downX',1313:'dashX',1314:'rangeX',1315:'jumpX',1316:'tech1',1317:'tech2',1318:'airMove',1319:'dashMove',1320:'nonRobot',1321:'spCost',1322:'nonRobot',1323:'spCost',1324:'robotOnly',1325:'guardHelp',1326:'keyC',1327:'keyZ',1328:'keyX',1329:'keyC',1330:'finisher',1331:'finisherHow',1332:'attackSwitch',1333:'grayOnly',1334:'switchHelp',1335:'keyC',1336:'jump',1337:'wallOpposite',1338:'move',1339:'dash',1340:'backflip',1341:'wallJump',1342:'whenDown',1368:'score',1372:'score',1373:'maxCombo',1374:'soldiersDown',1377:'allClear',1380:'clearBonus',1385:'score',1387:'maxCombo',1388:'soldiersDown',1396:'title',1403:'red',1404:'blue',1405:'yellow',1406:'robot'};
const names:Record<string,string>={'カメドリル':'turtle','トリドリル':'bird','ハリセンボンドリル':'porcupine','モグラドリル':'mole','ミノムシドリル':'bagworm','グレー':'gray','ハチドリル':'wasp','レッド':'red','ブルー':'blue','イエロー':'yellow','○○ロボ':'robot','ロボ':'robot'};
const stages:Record<number,[number,string]>={1397:[1,'turtle'],1398:[2,'bird'],1399:[3,'porcupine'],1400:[4,'mole'],1401:[5,'bagworm'],1402:[7,'wasp'],1407:[6,'gray']};
export type Translator=(key:string,values?:Record<string,string|number>)=>string;
/** Presentation only: never rewrite AVM1 text variables, blocks, geometry or state. */
export function gameText(id:number,value:string,tr:Translator=t):string{
 if(gameTextKeys[id])return tr(gameTextKeys[id]);if(stages[id]){const [n,key]=stages[id];return tr('stage',{n})+'\n'+tr(key);}if(id===1290||id===1246)return '';
 const raw=value.replace(/\\r/g,'\n').replace(/\\n/g,'\n').trim(),normalized=raw.normalize('NFKC');
 if(raw==='敗北・・・')return tr('defeatResult');if(raw==='時間切れ・・・')return tr('timeUp');
 if(names[raw])return tr(names[raw]);
 if(raw==='戦闘員を倒しまくれ！')return tr('soldierMission');
 let m=/^(巨大)?(.+)を倒せ[！!]$/.exec(raw);if(m&&names[m[2]])return tr(m[1]?'defeatGiant':'defeat',{name:tr(names[m[2]])});
 m=/^第([一二三四五六七1-7])話\s*(クリア)?$/.exec(normalized);if(m){const n='一二三四五六七'.includes(m[1])?'一二三四五六七'.indexOf(m[1])+1:Number(m[1]);return tr(m[2]?'stageClear':'stage',{n});}
 m=/^vs(.+?)(?:\s*クリア)?$/.exec(normalized);if(m&&names[m[1]])return tr(normalized.endsWith('クリア')?'vsClear':'vs',normalized.endsWith('クリア')?{title:tr('vs',{name:tr(names[m[1]])})}:{name:tr(names[m[1]])});
 m=/^(.*?)\s*キーを素早く[２2]回でとどめだ[！!]$/.exec(raw);if(m)return tr('finishPrompt',{key:m[1].trim()});
 if(raw.startsWith('グレー使用法')){const key=/、\s*(.*?)\s*キーを押し/.exec(raw)?.[1]??'C';return tr('unlockGray',{key});}
 if(raw.startsWith('テンキー '))return tr('numpad')+' '+raw.slice(5);
 return raw;
}
