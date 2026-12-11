import {validateProfile} from './engine/characters/CharacterProfile';
import {CLIPS,SPORTS,type AssetManifest,type Family} from './model';
import {POSE_NAMES,FRAME_SCALE,paperFrame,paperSocket} from './paper';
import {resolvePersonality,personalityErrors} from './personality';
import puppetAssets from './puppet-assets.json';
import {puppetAssetErrors,type PuppetAsset} from './puppet-geometry';
import {registeredManifest} from './character-registry';
import {failures,isRecord,num,nums,text,type Check} from './validate';
export function manifest(cardId:string,asset:string,family:Family):AssetManifest {const custom=registeredManifest(cardId);if(custom)return structuredClone(custom);return {puppet:structuredClone((puppetAssets as unknown as Record<string,PuppetAsset>)[asset]),personality:resolvePersonality(undefined,cardId),version:1,renderMode:'paper-frames',cardId,cardImage:`/assets/${asset}/card.png`,family,sheet:`/assets/${asset}/sheet.png`,parts:{},frames:Object.fromEntries(POSE_NAMES.map(p=>[p,paperFrame(asset,p)])),frameScale:FRAME_SCALE,scale:1,groundAnchor:[0,0],facing:'right-three-quarter',clips:CLIPS,attachments:{release:Object.values(paperSocket(asset,'underarm-release')) as [number,number]},supportedEvents:SPORTS,props:['bag','football','pong-ball','basketball'],effectPalette:['#ffca23','#f05a24','#117d87'],signatureMove:asset==='dan'?'The quiet reset':'The lock-in',audioCues:{summon:'paper-snap',release:'whoosh',success:'crowd-hit',miss:'tap',victory:'fanfare'}};}
const ASSET_URL=/^(https:\/\/|\/assets\/|data:image\/(png|webp);base64,)/;
export function validateAsset(input:unknown):{asset?:AssetManifest;errors:string[]}{
 if(!isRecord(input))return{errors:['Paste a JSON character manifest object.']};
 const a=input as unknown as AssetManifest;
 const urls=[a.cardImage,a.sheet,...Object.values(a.frames??{}).map(f=>f?.url)];
 const errors=[
  ...(a.performance===undefined?[]:validateProfile(a.performance)),
  ...(a.puppet===undefined?[]:puppetAssetErrors(a.puppet)),
  ...(a.personality===undefined?[]:personalityErrors(a.personality)),
  ...failures([
   [a.version===1,'version must be 1.'],
   [text(a.cardId,Infinity),'cardId is required and must match a catalog card.'],
   [!!a.cardImage,'cardImage: provide the original collectible card image.'],
   [!!a.sheet,'sheet: provide the prepared transparent pose atlas.'],
   [a.renderMode==='paper-frames','renderMode must be paper-frames for this cutout renderer.'],
   [a.family==='human','This reviewed sequence supports human cutouts. Author pet or Secret pose/action mappings before importing another family.'],
   [a.facing==='right-three-quarter','facing must be right-three-quarter for the supported camera.'],
   [a.scale===1,'Normalize scale to 1. Use the reviewed frameScale to match the court.'],
   [num(a.frameScale,.1,2),'frameScale must be between 0.1 and 2.'],
   [nums(a.groundAnchor,2,0,0),'Set groundAnchor to [0, 0] and register the feet in each frame origin.'],
   ...CLIPS.map((clip):Check=>[Array.isArray(a.clips)&&a.clips.includes(clip),'Missing animation state: '+clip+'.']),
   ...POSE_NAMES.flatMap((pose):Check[]=>{const f=a.frames?.[pose];return [
    [!!f?.url,`frames.${pose}.url: attach the transparent full-body pose.`],
    [num(f?.width,Number.MIN_VALUE)&&num(f?.height,Number.MIN_VALUE),`frames.${pose}: provide positive source width and height.`],
    ...(['origin','hand'] as const).map((key):Check=>[nums(f?.[key],2),`frames.${pose}.${key}: map a finite [x, y] pixel coordinate.`]),
   ];}),
   [Array.isArray(a.supportedEvents)&&SPORTS.every(s=>a.supportedEvents.includes(s)),'Map all four supportedEvents before this competitor can enter every event.'],
   ...urls.map((url):Check=>[typeof url!=='string'||ASSET_URL.test(url),'Use HTTPS, /assets/, or embedded PNG/WebP for asset URL: '+url]),
  ]),
 ];
 return errors.length?{errors}:{asset:a,errors};
}
