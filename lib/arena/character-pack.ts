import {type Card,type AssetManifest,SPORTS} from './model';
import {POSE_NAMES} from './paper';
import {validateAsset} from './assets';
import {int,isRecord,need,text} from './validate';

export const PACK_LIMIT=40*1024*1024;
export const PACK_FILES=['card.png','sheet.png',...POSE_NAMES.map(p=>p+'.png')];
export const packFiles=(pack:CharacterPack)=>pack.manifest?.puppet?[...PACK_FILES,'puppet.png']:PACK_FILES;
export interface CharacterPack {
 format:'wybmh-character';version:1;revision:string;card:Card;manifest:AssetManifest;
 files:Record<string,{data:string;sha256:string}>;
 provenance:{method:string;source:string;createdAt:string};
}
const PNG=/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;
export function validateCharacterPack(input:unknown):CharacterPack {
 need(isRecord(input)&&input.format==='wybmh-character'&&input.version===1,'Choose a finished .arena-character.json pack made by Codex. A card image alone is not a character pack.');
 const p=input as unknown as CharacterPack,c=p.card;
 need(isRecord(c)&&/^card-[a-z0-9][a-z0-9-]{2,70}$/.test(c.id)&&!['card-dan','card-doug'].includes(c.id),'The pack needs a unique character ID; original characters cannot be replaced.');
 need(/^[a-f0-9]{16}$/.test(p.revision),'The character pack revision is invalid.');
 for(const key of ['name','subtitle','signature','description','rarity','asset'] as const)need(text(c[key],key==='description'?1000:120),'The pack needs a valid '+key+'.');
 need(c.family==='human','This character-pack version supports people. Pet characters need their own animation family.');
 need(/^#[0-9a-f]{6}$/i.test(c.color)&&SPORTS.includes(c.specialty),'The character color or sport is invalid.');
 const traits=[c.accuracy,c.consistency,c.composure];
 need(traits.every(n=>int(n,25,95))&&traits.reduce((a,b)=>a+b,0)===200,'Character traits must total 200, with each trait between 25 and 95.');
 checkFiles(p);
 const result=validateAsset(p.manifest);need(!result.errors.length,result.errors.join(' '));
 checkArtwork(p);
 need(isRecord(p.provenance)&&['method','source','createdAt'].every(k=>typeof p.provenance[k as keyof CharacterPack['provenance']]==='string'),'The character pack is missing its creation record.');
 return p;
}
function checkFiles(p:CharacterPack){
 const files=packFiles(p);
 need(isRecord(p.files)&&Object.keys(p.files).length===files.length,'The pack must contain the card, pose sheet, six poses and its articulated atlas when registered.');
 let size=0;
 for(const name of files){const f=p.files[name];need(isRecord(f)&&typeof f.data==='string'&&PNG.test(f.data)&&/^([a-f0-9]{64})$/.test(f.sha256),'Missing or invalid PNG: '+name);size+=f.data.length;}
 need(size<=PACK_LIMIT,'This pack is too large. Codex should optimize it to under 40 MB.');
}
function checkArtwork(p:CharacterPack){
 const a=p.manifest,c=p.card,base=`/assets/characters/${c.id}/${p.revision}/`;
 need(!a.performance||a.performance.id===c.id,'The performance profile must belong to this character.');
 need(!a.performance?.rig,'Portable PNG packs use the native character rig; Spine exports need the separate licensed asset workflow.');
 need(a.cardId===c.id&&a.family===c.family&&a.cardImage===base+'card.png'&&a.sheet===base+'sheet.png','The pack artwork does not match its character ID.');
 need(!a.puppet||a.puppet.url===base+'puppet.png','The articulated atlas must belong to this character pack.');
 const frames=a.frames??{};
 need(Object.keys(frames).length===POSE_NAMES.length,'This pack version requires exactly six registered poses.');
 for(const pose of POSE_NAMES){
  const f=frames[pose];
  need(!!f&&f.url===base+pose+'.png'&&int(f.width,-Infinity,2048)&&int(f.height,-Infinity,2048),'Invalid pose image or dimensions: '+pose);
  for(const key of ['origin','hand'] as const)need(!(f[key][0]<0||f[key][0]>f.width||f[key][1]<0||f[key][1]>f.height),'The '+pose+' '+key+' marker is outside the drawing.');
 }
 const height=(frames.ready?.height??0)*(a.frameScale??0);
 need(height>=260&&height<=420,'The character must be sized to fit the arena.');
}
export function packImageMap(pack:CharacterPack){const base=`/assets/characters/${pack.card.id}/${pack.revision}/`;return Object.fromEntries(packFiles(pack).map(name=>[base+name,pack.files[name].data]));}
