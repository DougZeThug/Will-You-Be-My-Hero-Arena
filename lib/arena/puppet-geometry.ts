import {type PuppetPose,type CharacterChoreography,type Choreography} from './puppet-motion';
import {softReachDrop} from './engine/performance/KneeReach';
import {clamp01,smoothstep} from './math';
import {atlasRect,failures,int,isRecord,num,nums,optional,text,type Check} from './validate';
export const PUPPET_PARTS=['head','torso','upperL','upperR','foreL','foreR','thighL','thighR','shinL','shinR','footL','footR'] as const;
export type PuppetPart=typeof PUPPET_PARTS[number];
export interface PuppetPiece {rect:[number,number,number,number];pivot:[number,number];span?:number}
export interface SkinPiece {rect:[number,number,number,number];anchor?:[number,number];size?:[number,number];root?:[number,number];joint?:[number,number];end?:[number,number];width?:number;start?:number}
export interface JoinedSkin {rect:[number,number,number,number];hip:[number,number];scale:number;neck:[number,number];arms:{root:[number,number];elbow:[number,number];palm:[number,number]}[];posture?:{width:number;torsoHeight:number;shoulderDrop:number;hipLift:number}}
export interface PuppetAsset {version:1|2;url:string;width:number;height:number;keyColor?:[number,number,number];pieces:Record<PuppetPart,PuppetPiece>;arm:[number,number];leg:[number,number];headSize:[number,number];torsoSize:[number,number];footSize:[number,number];choreography?:CharacterChoreography;skin?:Record<'head'|'torso'|'armL'|'armR'|'legL'|'legR',SkinPiece>;joined?:JoinedSkin}
export interface JointPoint{x:number;y:number}
const rad=Math.PI/180;
const STANCE_BEND=3;
/** Calibrate the rest silhouette without moving its image-space bind markers.
 * The collar stays centered; the shoulder line slopes down toward each arm. */
export function joinedBodyPoint(skin:JoinedSkin,x:number,y:number):JointPoint{
 const p=skin.posture;if(!p)return{x,y};
 const shoulderWidth=Math.abs(skin.arms[x<0?0:1].root[0]-skin.hip[0])*skin.scale;
 const lateral=Math.min(1,Math.abs(x)/shoulderWidth),height=clamp01(-y/65);
 const slope=lateral*lateral*(3-2*lateral)*height*height*(3-2*height);
 return{x:x*p.width,y:y*p.torsoHeight+p.shoulderDrop*slope};
}
// Keep an elbow inside both bone reaches: the lens where the shoulder and palm
// disks overlap. Elbows already inside are untouched; projection onto a convex
// set is continuous, so a correction never pops the elbow between frames.
function intoLens(p:JointPoint,a:JointPoint,ra:number,b:JointPoint,rb:number):JointPoint{
 const inside=(q:JointPoint,c:JointPoint,r:number)=>Math.hypot(q.x-c.x,q.y-c.y)<=r+1e-9,onto=(c:JointPoint,r:number)=>{const d=Math.max(1e-9,Math.hypot(p.x-c.x,p.y-c.y));return{x:c.x+(p.x-c.x)/d*r,y:c.y+(p.y-c.y)/d*r};};
 const inA=inside(p,a,ra),inB=inside(p,b,rb);
 if(inA&&inB)return p;
 if(!inA){const q=onto(a,ra);if(inside(q,b,rb))return q;}
 if(!inB){const q=onto(b,rb);if(inside(q,a,ra))return q;}
 const d=Math.max(1e-9,Math.hypot(b.x-a.x,b.y-a.y)),ux=(b.x-a.x)/d,uy=(b.y-a.y)/d,along=(ra*ra-rb*rb+d*d)/(2*d),h=Math.sqrt(Math.max(0,ra*ra-along*along));
 const m={x:a.x+ux*along,y:a.y+uy*along},c1={x:m.x-uy*h,y:m.y+ux*h},c2={x:m.x+uy*h,y:m.y-ux*h};
 return Math.hypot(p.x-c1.x,p.y-c1.y)<=Math.hypot(p.x-c2.x,p.y-c2.y)?c1:c2;
}
export function rotatePoint(p:JointPoint,angle:number):JointPoint{const a=angle*rad;return{x:p.x*Math.cos(a)-p.y*Math.sin(a),y:p.x*Math.sin(a)+p.y*Math.cos(a)};}
export function solveLimb(root:JointPoint,target:JointPoint,l1:number,l2:number,bend:number){
 const dx=target.x-root.x,dy=target.y-root.y,raw=Math.hypot(dx,dy),d=Math.max(Math.abs(l1-l2)+.0001,Math.min(l1+l2-.0001,raw)),ux=raw>0?dx/raw:0,uy=raw>0?dy/raw:1;
 const along=(l1*l1-l2*l2+d*d)/(2*d),cross=Math.sqrt(Math.max(0,l1*l1-along*along))*bend;
 return {root,joint:{x:root.x+ux*along-uy*cross,y:root.y+uy*along+ux*cross},end:{x:root.x+ux*d,y:root.y+uy*d},reachable:Math.abs(d-raw)<.001};
}
/** Share of a frontal knee bend drawn as sideways knee travel. A real knee
 * flexes toward the camera in a front view: the thigh and shin foreshorten
 * and the knee tracks slightly out over the toes. Drawing the whole bend
 * sideways bowed every crouch, stride and landing into a squat. */
export const FRONT_KNEE_SPLAY=.3;
/** Share of an outward frontal elbow bend drawn sideways (see puppetJoints). */
export const FRONT_ELBOW_WING=.55;
/** Two-bone frontal leg. Hip and ankle are exactly those of `solveLimb`; the
 * knee keeps its height along the leg and FRONT_KNEE_SPLAY of its sideways
 * offset (`bend` picks the outward side). */
export function frontLeg(root:JointPoint,target:JointPoint,l1:number,l2:number,bend:number){
 const full=solveLimb(root,target,l1,l2,bend),d=Math.hypot(full.end.x-root.x,full.end.y-root.y);
 if(d<1e-6)return full;
 const along=(l1*l1-l2*l2+d*d)/(2*d),line={x:root.x+(full.end.x-root.x)*along/d,y:root.y+(full.end.y-root.y)*along/d};
 return{...full,joint:{x:line.x+(full.joint.x-line.x)*FRONT_KNEE_SPLAY,y:line.y+(full.joint.y-line.y)*FRONT_KNEE_SPLAY}};
}
export function puppetJoints(p:PuppetPose,asset:Pick<PuppetAsset,'arm'|'leg'|'version'|'joined'>){
 const reach=asset.leg[0]+asset.leg[1]-.1;
 const floorLimit=(footX:number,footY:number,offset:number)=>footY-Math.sqrt(Math.max(0,reach*reach-(footX-p.hipX-offset)**2))-6;
 // Fit the pelvis to planted ankles instead of letting a tall pose lift a sole.
 const lift=asset.joined?.posture?.hipLift??0;
 // Soft knee reach: lower the pelvis smoothly as a planted leg nears full
 // extension instead of letting the two-bone knee snap straight (a pop). The
 // crouch floor leaves room for real anticipation dips and landings.
 // A slight athletic knee bend keeps rest out of the saturated reach zone, so
 // breathing and stand-tall beats still move the hips.
 const raw={x:p.hipX,y:Math.min(-140-lift,p.hipY-lift)+STANCE_BEND},legLength=asset.leg[0]+asset.leg[1];
 const soften=softReachDrop([{hip:{x:raw.x-23,y:raw.y+6},ankle:{x:p.footLX,y:p.footLY},length:legLength},{hip:{x:raw.x+23,y:raw.y+6},ankle:{x:p.footRX,y:p.footRY},length:legLength}]);
 const hip={x:raw.x,y:Math.max(raw.y+soften,floorLimit(p.footLX,p.footLY,-23),floorLimit(p.footRX,p.footRY,23))},body=(x:number,y:number)=>{const local=asset.joined?joinedBodyPoint(asset.joined,x,y):{x,y},q=rotatePoint({x:local.x*p.turn,y:local.y},p.body);return{x:hip.x+q.x,y:hip.y+q.y};};
 const shoulderY=asset.version===2?-100:-88;
 const registered=(point:[number,number])=>body((point[0]-asset.joined!.hip[0])*asset.joined!.scale,(point[1]-asset.joined!.hip[1])*asset.joined!.scale);
 const shoulderL=asset.joined?registered(asset.joined.arms[0].root):body(-39,shoulderY+p.shrug),shoulderR=asset.joined?registered(asset.joined.arms[1].root):body(39,shoulderY+p.shrug),neck=asset.joined?registered(asset.joined.neck):body(0,-106),hipL={x:hip.x-23,y:hip.y+6},hipR={x:hip.x+23,y:hip.y+6};
 // Project the elbow toward the relaxed/downward pole. A frontal paper figure
 // needs foreshortening when the hand crosses its shoulder: forcing two rigid
 // screen-space bone lengths there produced singular flips and reversed arms.
 const arm=(root:JointPoint,target:JointPoint,side:number)=>{
  if(asset.version===1)return solveLimb(root,target,...asset.arm,-side);
  const dx=target.x-root.x,dy=target.y-root.y,d=Math.hypot(dx,dy),reach=asset.arm[0]+asset.arm[1],scale=Math.min(1,reach/Math.max(.001,d));
  const end={x:root.x+dx*scale,y:root.y+dy*scale},r=Math.min(1,d/reach);
  if(asset.joined){
   // Rotate the elbow plane through depth as the wrist rises. Its projected
   // bend passes smoothly through straight, without reversing either bone or
   // letting the elbow coincide with the palm at a pole-vector singularity.
   const span=Math.max(Math.abs(asset.arm[0]-asset.arm[1])+.001,Math.min(reach-.001,d)),along=(asset.arm[0]**2-asset.arm[1]**2+span**2)/(2*span),height=Math.sqrt(Math.max(0,asset.arm[0]**2-along**2)),lift=clamp01(-dy/45),raised=smoothstep(lift),bend=Math.tanh(dx/25)*(1-raised)+side*raised,ux=dx/Math.max(.001,d),uy=dy/Math.max(.001,d);
   // An elbow bending outward mostly travels back, away from the camera: draw
   // FRONT_ELBOW_WING of it sideways and foreshorten the rest. The full
   // sideways bend read as chicken wings whenever a hand came in front of
   // the body.
   const wing=bend*side<0?FRONT_ELBOW_WING:1;
   const joint={x:root.x+ux*along-uy*height*bend*wing,y:root.y+uy*along+ux*height*bend*wing};
   joint.x=root.x+side*Math.max(-5,side*(joint.x-root.x));
   const foreX=joint.x-end.x,foreY=joint.y-end.y,limit=Math.sqrt(Math.max(0,asset.arm[1]**2-foreX**2));
   if(Math.abs(foreX)<=asset.arm[1]&&Math.abs(foreY)>limit)joint.y=end.y+Math.sign(foreY)*limit;
   if(Math.abs(foreX)>asset.arm[1]){joint.x=end.x+Math.sign(foreX)*asset.arm[1];joint.y=end.y;}
   // The clamps above bound only the forearm; the upper arm must stay bounded too.
   return{root,end,joint:intoLens(joint,root,asset.arm[0],end,asset.arm[1]),reachable:d<=reach+.001};
  }
  // A virtual depth component accounts for foreshortening; only x/y render.
  // The pole points down and slightly out, keeping elbows below raised hands.
  const z=65*(1-r)+30*Math.sin(r*Math.PI),length=Math.max(.001,Math.hypot(end.x-root.x,end.y-root.y,z)),ux=(end.x-root.x)/length,uy=(end.y-root.y)/length,uz=z/length;
  const raised=clamp01(-dy/65),lift=smoothstep(raised);
  const poleX=asset.joined?side*(.65+.35*lift):side*.65,poleY=asset.joined?1-.90*lift:1;
  const dot=poleX*ux+poleY*uy,px=poleX-dot*ux,py=poleY-dot*uy,pz=-dot*uz,pole=Math.max(.001,Math.hypot(px,py,pz));
  const along=(asset.arm[0]**2-asset.arm[1]**2+length**2)/(2*length),cross=Math.sqrt(Math.max(0,asset.arm[0]**2-along**2));
  const joint={x:root.x+ux*along+px/pole*cross,y:root.y+uy*along+py/pole*cross};
  return {root,end,joint,reachable:d<=reach+.001};
 };
 return {hip,neck,shoulderL,shoulderR,leftArm:arm(shoulderL,{x:p.handLX,y:p.handLY},-1),rightArm:arm(shoulderR,{x:p.handRX,y:p.handRY},1),leftLeg:frontLeg(hipL,{x:p.footLX,y:p.footLY},...asset.leg,1),rightLeg:frontLeg(hipR,{x:p.footRX,y:p.footRY},...asset.leg,-1)};
}
const CHANNELS=['idle','entrance','success','miss','windup'];
const EASE=/^(none|sine\.(in|out|inOut)|power[1-4]\.(in|out|inOut))$/;
const SKIN_PARTS=['head','torso','armL','armR','legL','legR'] as const;
type Pair=[number,number];
export function puppetAssetErrors(input:unknown):string[]{
 if(!isRecord(input))return ['puppet must be an articulated asset object.'];
 const p=input as unknown as PuppetAsset;
 return [
  ...failures([
   [[1,2].includes(p.version)&&typeof p.url==='string'&&p.url.startsWith('/assets/'),'puppet needs a supported version and an /assets/ atlas URL.'],
   [int(p.width,1,4096)&&int(p.height,1,4096),'puppet atlas dimensions must be integers from 1–4096.'],
   ...(['arm','leg','headSize','torsoSize','footSize'] as const).map((key):Check=>[nums(p[key],2,10,220),'Invalid puppet.'+key+'.']),
   [optional(p.keyColor,(k)=>JSON.stringify(k)==='[255,0,255]'),'Use a magenta [255,0,255] puppet key or a transparent PNG.'],
   ...PUPPET_PARTS.flatMap((part):Check[]=>{const piece=p.pieces?.[part];return [
    [!!piece&&atlasRect(piece.rect,p.width,p.height),'Invalid puppet rectangle: '+part],
    [!!piece&&nums(piece.pivot,2,0,1),'Invalid puppet pivot: '+part],
    [optional(piece?.span,(s)=>num(s,.3,1)),'Invalid puppet joint span: '+part],
   ];}),
  ]),
  ...(p.version===2?SKIN_PARTS.flatMap((part)=>skinErrors(p,part)):[]),
  ...(p.choreography===undefined?[]:choreographyErrors(p.choreography)),
  ...(p.joined===undefined?[]:joinedErrors(p)),
 ];
}
function skinErrors(p:PuppetAsset,part:typeof SKIN_PARTS[number]):string[]{
 const s=p.skin?.[part];
 if(!s||!atlasRect(s.rect,p.width,p.height))return ['Invalid continuous skin rectangle: '+part];
 if(part==='head'||part==='torso')return failures([[nums(s.anchor,2,.05,.95)&&nums(s.size,2,10,220),'Invalid skin anchor/size: '+part]]);
 const {root,joint,end}=s;
 const limb=nums(root,2,0,1)&&nums(joint,2,0,1)&&nums(end,2,0,1)&&joint[1]-root[1]>=.12&&end[1]-joint[1]>=.12&&end[1]<=.96&&num(s.width,10,100);
 return failures([[limb,'Invalid continuous limb registration: '+part],[optional(s.start,(v)=>num(v,0,.4)),'Invalid skin overlap: '+part]]);
}
function choreographyErrors(choreography:unknown):string[]{
 if(!isRecord(choreography))return ['Invalid character choreography.'];
 return Object.entries(choreography).flatMap(([channel,clip])=>clipErrors(channel,clip as Choreography|undefined));
}
function clipErrors(channel:string,clip:Choreography|undefined):string[]{
 const keys=clip?.keys;
 if(!CHANNELS.includes(channel)||!text(clip?.label,160)||!Array.isArray(keys)||keys.length<2||keys.length>24)return ['Invalid choreography clip: '+channel];
 return [
  ...failures([[keys[0]?.at===0&&keys.at(-1)?.at===1,channel+' must span normalized time 0–1.']]),
  ...keys.flatMap((key,i)=>keyErrors(channel,key,keys[i-1])),
 ];
}
function keyErrors(channel:string,key:Choreography['keys'][number]|undefined,previous:{at:number}|undefined):string[]{
 if(!key||!num(key.at,0,1)||(previous&&key.at<=previous.at)||!isRecord(key.pose))return ['Invalid choreography key: '+channel];
 return failures([
  [optional(key.ease,(e)=>EASE.test(e)),'Unsupported choreography easing: '+channel],
  ...Object.entries(key.pose).map(([name,value]):Check=>{const range=POSE_BOUNDS[name];return [!!range&&num(value,range[0],range[1]),'Out-of-bounds choreography joint: '+name];}),
 ]);
}
function joinedErrors(p:PuppetAsset):string[]{
 const j=p.joined,r=j?.rect,rect=num(p.width)&&num(p.height)&&atlasRect(r,p.width,p.height);
 const point=(v:unknown):v is Pair=>rect&&Array.isArray(v)&&v.length===2&&num(v[0],0,r[2])&&num(v[1],0,r[3]);
 const posture=j?.posture===undefined?[]:failures([[postureOk(j.posture),'Invalid joined rest posture.']]);
 if(!j||p.version!==2||!point(j.hip)||!point(j.neck)||!num(j.scale,.05,1)||!Array.isArray(j.arms)||j.arms.length!==2)return ['Invalid joined shoulder surface registration.',...posture];
 const length=(a:Pair,b:Pair)=>Math.hypot(a[0]-b[0],a[1]-b[1])*j.scale;
 const arms=j.arms.flatMap((arm,i):string[]=>{
  if(!arm||![arm.root,arm.elbow,arm.palm].every(point))return ['Invalid joined arm landmarks.'];
  const wrongSide=i===0?arm.root[0]>=j.hip[0]:arm.root[0]<=j.hip[0];
  return failures([[!wrongSide&&[length(arm.root,arm.elbow),length(arm.elbow,arm.palm)].every((v)=>v>=25&&v<=120),'Invalid joined arm proportions or side.']]);
 });
 return [...arms,...posture];
}
const postureOk=(v:JoinedSkin['posture'])=>!!v&&num(v.width,.7,1.2)&&num(v.torsoHeight,.75,1.2)&&num(v.shoulderDrop,0,25)&&num(v.hipLift,0,25);
const POSE_BOUNDS:Record<string,[number,number]>={hipX:[-40,40],hipY:[-215,-135],body:[-25,25],head:[-25,25],shrug:[-12,12],handLX:[-200,200],handLY:[-400,-70],handRX:[-200,200],handRY:[-400,-70],wristL:[-100,100],wristR:[-100,100],palmL:[.5,1],palmR:[.5,1],footLX:[-80,20],footLY:[-70,-22],footRX:[-20,80],footRY:[-70,-22],footL:[-25,25],footR:[-25,25],turn:[.65,1.1]};

