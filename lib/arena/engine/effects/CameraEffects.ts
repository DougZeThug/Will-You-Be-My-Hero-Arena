import type * as Phaser from 'phaser';
import type {DirectedAction} from '../core/BattlePlan';
import type {Attempt} from '../../model';
import {surfacePoint} from '../../equipment-geometry';
import {impactTime,presentationShot} from '../events/cornhole/CornholePresentationTiming';
/** The one result per sport that earns a camera beat: its top-value contact.
 * Each contact name belongs to one sport, so this needs no sport switch. */
const BIG_CONTACTS:ReadonlySet<Attempt['contact']>=new Set(['hole','zone3','cup','make']);
/** Stateless camera emphasis (seek-safe): one quick punch-in toward the target
 * when a sport's top-value result lands (a bag dropping in the hole, a
 * bullseye, a cup, a bucket), plus the rare clutch shake. An ordinary landing
 * (on the board, an outer zone, a miss) keeps its ring, puff and score pulse
 * and leaves the camera alone. Presentation only. */
export function cameraEffects(camera:Phaser.Cameras.Scene2D.Camera,time:number,a:Attempt|undefined,d:DirectedAction|undefined,reduced:boolean){
 if(!a||reduced){camera.setZoom(1).setScroll(0,0);return;}
 // A bag punches when it drops in (contactAt), not when it first touches the
 // board on the way; the other sports' results land at their impact.
 const at=a.contact==='hole'?a.contactAt:impactTime(a,presentationShot(a,d?.shot));
 const strength=!BIG_CONTACTS.has(a.contact)||!(a.score>0)?0:a.contact==='hole'?1.3:.6;
 const pulse=(u:number)=>u<0||u>.6?0:Math.sin(Math.PI/2*Math.min(1,u/.07))*Math.exp(-u/.17);
 const punch=strength*pulse(time-at);
 const zoom=1+.05*punch;
 const u=time-a.contactAt,clutch=!!d&&d.context.importance>.78;
 const beat=clutch&&u>=0&&u<.2?Math.sin(u*120)*(1-u/.2):0;
 const q=surfacePoint(a.sport,a.actor,a.target),k=.45*(1-1/zoom);
 camera.setZoom(zoom).centerOn(640+(q.x-640)*k+beat*2.4,360+(q.y-360)*k+beat*1.1);
}
