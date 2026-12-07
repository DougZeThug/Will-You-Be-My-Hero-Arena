import { smoothTranslate, type LibraryBuilder } from './builder';

/** Play marker: lock a stepping foot where the authored step has just put it
 * down. `PlayMotionRig` plants it at the evaluated ankle, so the foot holds
 * its world position while the simulation carries the body on. */
export const STEP_PLANT = 'stepPlant';

/** Slide timeline, in clip frames: the drop, the held slide, the get-up.
 * `PlayMotionRig` stretches the hold so the get-up starts no earlier than the
 * end of the simulation's slide, and only once the head has passed the bar. */
export const SLIDE_FRAMES = { hold: 6, exit: 26, end: 44 };
/** Gait phase the slide's get-up hands back to: far foot in late stance
 * under the body, near leg swinging through. */
export const SLIDE_HAND_BACK_PHASE = 0.72;
/** Source units the hips run ahead of the simulated body in the slide (the
 * legs shoot through, the body catches up in the get-up), and how far the
 * head then trails the body. The body is the simulation's; this is pose. */
export const SLIDE_HIPS_AHEAD = 300;
export const SLIDE_HEAD_TRAIL = 130;
/** Jump air phase in clip frames; `PlayMotionRig` fits it to the airtime. */
export const JUMP_FRAMES = 60;
/** Clip frame of the heavy strike's full extension (its `active` phase). */
export const HEAVY_ACTIVE_FRAME = 20;
/** Knockdown length in clip frames; its last pose is the seated one. */
export const KNOCKDOWN_FRAMES = 46;

type Key3 = [number, number, number];
/** Constant rotation keys. */
const hold = (value: number, end: number): [number, number][] => [
  [0, value],
  [end, value],
];

/** Clips the Play running event needs beyond the Human Motion proofs.
 * Authored Arena motion, not captures. Both clips key every channel the
 * gaits key, so the gait underneath is hidden until they hand back to it;
 * `PlayMotionRig` re-phases that gait for the hand-back to the pose each clip
 * ends on (the jump on the near-foot contact, the slide in mid-stride).
 *
 * Legs: `foot_target_L` is the near leg (semantic `right`), `foot_target_R`
 * the far leg (semantic `left`). Offsets are source units from the bind
 * stance; negative x is behind, negative y is up.
 *
 * `slide`: a feet-first slide under a bar. The near leg shoots forward, the
 * far leg folds under it, the hips drop to the ground and the torso lays
 * back with the chin tucked, so head and chest pass below the bar. The
 * get-up rises over the folded far foot (locked where it is, so it does not
 * skate) while the near leg is drawn in and swings through into the run.
 *
 * `play.jump`: a hurdle stride. The near knee drives up and the far leg folds
 * behind by frame 6, both legs tuck in under the body to the apex with the
 * arms carried forward over them, then the legs open out and the arms sweep
 * back into opposition, and over the last frames the near foot reaches down
 * for the ground so the landing is the run's own contact. Every channel keeps
 * moving through the apex: no pose is held. The proof's `jump` (no leg
 * channels) is unchanged.
 */
export function addPlayRunning(library: LibraryBuilder, id: string) {
  // Doug jumps big and loose; Dan stays compact.
  const lift = id === 'doug' ? 1.1 : 0.92;
  const { hold: h, exit: x, end } = SLIDE_FRAMES;
  library.athletic(
    'slide',
    end,
    {
      pelvis: [
        [0, 2],
        [h, -48],
        [x, -50],
        [x + 5, -16],
        [x + 10, 4],
        [end, 2],
      ],
      spine_lower: [
        [0, 0],
        [h, -12],
        [x, -13],
        [x + 5, 2],
        [end, 0],
      ],
      spine_mid: [
        [0, 2],
        [h, -9],
        [x, -10],
        [x + 5, 6],
        [end, 2],
      ],
      chest: [
        [0, 5],
        [h, -4],
        [x, -5],
        [x + 5, 14],
        [x + 10, 10],
        [end, 5],
      ],
      neck: [
        [0, 0],
        [h, 10],
        [x, 10],
        [x + 6, -4],
        [end, 0],
      ],
      head: [
        [0, -7],
        [h, 26],
        [x, 26],
        [x + 6, -10],
        [end, -7],
      ],
      // Near arm lies along the body with the hand on the thigh: the
      // shoulder is a forearm's length off the ground, so an arm trailing
      // behind would hang its hand below the ground line. Far arm reaches
      // low ahead.
      upper_arm_L: [
        [0, 20],
        [h, 16],
        [x, 12],
        [x + 6, 30],
        [end, 42],
      ],
      forearm_L: [
        [0, -70],
        [h, -44],
        [x, -48],
        [x + 6, -70],
        [end, -52],
      ],
      upper_arm_R: [
        [0, -20],
        [h, 6],
        [x, 2],
        [x + 6, -50],
        [end, -30],
      ],
      forearm_R: [
        [0, -70],
        [h, -30],
        [x, -34],
        [x + 6, -80],
        [end, -88],
      ],
      foot_L: [
        [0, 0],
        [h, -24],
        [x, -24],
        [end, -4],
      ],
      foot_R: [
        [0, 10],
        [h, 0],
        [end, 20],
      ],
      hand_L: hold(58, end),
    },
    [
      ['load', 0],
      ['contact', h / 60],
      ['recovery', x / 60],
    ],
    [
      { name: 'footRelease', foot: 'right', at: 0 },
      { name: 'footRelease', foot: 'left', at: 0 },
      // The get-up pushes off the folded far foot.
      { name: STEP_PLANT, foot: 'left', at: (x + 1) / 60 },
    ],
    { moveControl: 1, fade: 0.07 },
    [
      smoothTranslate(
        'pelvis',
        [
          [0, 9, 26],
          [h, 170, 426],
          [h + 6, SLIDE_HIPS_AHEAD, 432],
          [x, SLIDE_HIPS_AHEAD, 432],
          // The body catches the hips up at an even rate through the
          // get-up, so the hips keep moving forward as they rise.
          [x + 5, 232, 310],
          [x + 11, 122, 100],
          [end, 9, 30],
        ] as Key3[],
        end,
      ),
      smoothTranslate(
        'head',
        [
          [0, 0, 0],
          [end, 0, 0],
        ] as Key3[],
        end,
      ),
      // Near leg: kicked out ahead with the heel skimming the ground, then
      // lifted through to the run's contact reach.
      smoothTranslate(
        'foot_target_L',
        [
          [0, 150, -20],
          [h, 640, 30],
          [h + 6, 770, 44],
          [x, 774, 44],
          [x + 3, 740, 10],
          [x + 8, 428, -150],
          [x + 13, 238, -170],
          [end, 118, -120],
        ] as Key3[],
        end,
      ),
      // Far leg: folded under the near thigh; the lock holds it from the
      // get-up on, these keys only follow where the body leaves it.
      smoothTranslate(
        'foot_target_R',
        [
          [0, -120, -40],
          [h, 290, 0],
          [h + 6, 410, 0],
          [x, 412, 0],
          [x + 1, 408, 0],
          [end, -123, 0],
        ] as Key3[],
        end,
      ),
    ],
  );
  const air = JUMP_FRAMES,
    apex = air / 2,
    reach = air - 9;
  library.athletic(
    'play.jump',
    air,
    {
      pelvis: [
        [0, 4],
        [6, -2],
        [apex, 5],
        [reach, 0],
        [air, 3],
      ],
      spine_mid: [
        [0, 4],
        [8, 0],
        [apex, 7],
        [reach, 1],
        [air, 2],
      ],
      chest: [
        [0, 10],
        [8, 2],
        [apex, 13],
        [reach, 3],
        [air, 6],
      ],
      neck: [
        [0, -3],
        [apex, -5],
        [air, -2],
      ],
      head: [
        [0, -6],
        [8, -2],
        [apex, -9],
        [reach, -3],
        [air, -7],
      ],
      // Arms carry the jump: the far arm drives up with the near knee, both
      // come forward over the tuck at the apex, then sweep out and back into
      // the run's opposition for the landing. No key is held.
      upper_arm_L: [
        [0, 10],
        [6, 44 * lift],
        [18, 8],
        [apex, -36],
        [44, -4],
        [reach, 24],
        [air, 42],
      ],
      forearm_L: [
        [0, -70],
        [6, -50],
        [apex, -98],
        [44, -68],
        [air, -52],
      ],
      upper_arm_R: [
        [0, -30],
        [6, -78 * lift],
        [20, -94 * lift],
        [apex, -72],
        [44, -28],
        [reach, -12],
        [air, -30],
      ],
      forearm_R: [
        [0, -80],
        [6, -96],
        [apex, -68],
        [44, -84],
        [air, -88],
      ],
      foot_L: [
        [0, 10],
        [6, 4],
        [apex, 12],
        [reach, -6],
        [air, -4],
      ],
      foot_R: [
        [0, 20],
        [8, 26],
        [apex, 34],
        [reach, 22],
        [air, 20],
      ],
      hand_L: hold(58, air),
    },
    [['airborne', 0]],
    [],
    { moveControl: 1, technique: 'jump', fade: 0.1 },
    [
      smoothTranslate(
        'pelvis',
        [
          [0, 9, 26],
          [air, 9, 26],
        ] as Key3[],
        air,
      ),
      smoothTranslate(
        'head',
        [
          [0, 0, 0],
          [air, 0, 0],
        ] as Key3[],
        air,
      ),
      // Near leg: the knee drives up, the foot is pulled in under the body
      // at the apex, then the leg extends out and down to the landing.
      smoothTranslate(
        'foot_target_L',
        [
          [0, 170, -70],
          [6, 330, -230 * lift],
          [16, 390, -292 * lift],
          [apex, 318, -345 * lift],
          [43, 392, -275 * lift],
          [reach, 400, -215 * lift],
          [air - 4, 330, -95],
          [air, 232, 0],
        ] as Key3[],
        air,
      ),
      // Far leg: folds behind, tucks up under the hips at the apex, then
      // opens behind again for the landing stride.
      smoothTranslate(
        'foot_target_R',
        [
          [0, -215, -20],
          [6, -235, -190 * lift],
          [14, -222, -268 * lift],
          [apex, -140, -335 * lift],
          [43, -200, -285 * lift],
          [reach, -232, -228 * lift],
          [air, -252, -50],
        ] as Key3[],
        air,
      ),
    ],
  );
}

/** A closed fist throughout a Play combat clip, as the proof's strikes and
 * guard show (the default hand surface is the relaxed palm). */
function fists(library: LibraryBuilder, id: string, end: number) {
  const native = library.native.find((c) => c.name === 'v2_' + id);
  if (native)
    native.slot = ['grip', 'open', 'relaxed'].map((name) => ({
      name,
      colorFrame: [{ duration: end, value: { aM: name === 'grip' ? 100 : 0 } }],
    }));
}

/** Hit reactions for Play fighting. The simulation owns the knockback travel
 * (an impulse that decays over about half a second); these clips pose the
 * body inside it. The front foot stays locked through the impact while the
 * body is driven back over it, the back foot steps back and is locked where
 * it lands, then the front foot is drawn back under the body. The Lab proof's
 * `hit` (a small torso and head tilt on skidding feet) is unchanged.
 * Authored Arena motion, not a capture.
 *
 * Feet: `foot_target_L` is the back (near) foot, semantic `right`;
 * `foot_target_R` is the front foot, semantic `left`. Offsets are source
 * units from the guard stance; negative x is behind, negative y is up.
 */
export function addPlayFighting(library: LibraryBuilder, id: string) {
  // Doug is loose and whips further; Dan stays tight and regathers sooner.
  const loose = id === 'doug' ? 1.12 : 0.9;
  for (const heavy of [false, true]) {
    const end = heavy ? 44 : 30,
      // Frames: back foot down, front foot up, front foot down.
      back = heavy ? 7 : 5,
      lift = back + 1,
      front = heavy ? 14 : 10,
      k = heavy ? 1 : 0.45,
      // Arm and head follow-through, by character.
      a = k * loose;
    library.athletic(
      heavy ? 'combat.heavyHit.play' : 'combat.hit.play',
      end,
      {
        pelvis: [
          [0, 0],
          [3, -4 * k],
          [7, -6 * k],
          [end * 0.45, -2 * k],
          [end, 0],
        ],
        spine_lower: [
          [0, 0],
          [4, -3 * k],
          [9, -4 * k],
          [end * 0.6, 0],
          [end, 0],
        ],
        spine_mid: [
          [0, 0],
          [3, -5 * k],
          [8, -5 * k],
          [end * 0.55, 1 * k],
          [end, 0],
        ],
        // The chest is driven back first; the head lags it, then whips past.
        chest: heavy
          ? [
              [0, 2],
              [2, -12],
              [5, -22],
              [9, -20],
              [18, -7],
              [28, 3],
              [end, 2],
            ]
          : [
              [0, 2],
              [2, -9],
              [4, -14],
              [8, -11],
              [15, -2],
              [22, 3],
              [end, 2],
            ],
        neck: [
          [0, -1.5],
          [3, 3 * a],
          [8, -7 * a],
          [end * 0.5, -2],
          [end, -1.5],
        ],
        head: heavy
          ? [
              [0, -1.5],
              [2, 6],
              [5, 2],
              [9, -16 * loose],
              [13, -14 * loose],
              [22, -3],
              [31, 2],
              [end, -1.5],
            ]
          : [
              [0, -1.5],
              [2, 3],
              [4, 0],
              [7, -9 * loose],
              [10, -8 * loose],
              [17, -1],
              [23, 1],
              [end, -1.5],
            ],
        // The guard is knocked open: the arms trail the torso, then regather.
        upper_arm_L: [
          [0, -50],
          [3, -50 - 24 * a],
          [9, -50 + 22 * a],
          [end * 0.6, -50 - 6 * k],
          [end, -50],
        ],
        forearm_L: [
          [0, -110],
          [4, -110 + 46 * a],
          [11, -110 + 20 * a],
          [end * 0.62, -110 - 8 * k],
          [end, -110],
        ],
        upper_arm_R: [
          [0, -32],
          [4, -32 - 20 * a],
          [10, -32 + 20 * a],
          [end * 0.62, -32 - 5 * k],
          [end, -32],
        ],
        forearm_R: [
          [0, -92],
          [5, -92 + 40 * a],
          [12, -92 + 12 * a],
          [end * 0.64, -92 - 8 * k],
          [end, -92],
        ],
        hand_L: [
          [0, 58],
          [end, 58],
        ],
      },
      [
        ['impact', 0],
        ['recovery', front / 60],
      ],
      [
        { name: 'footRelease', foot: 'right', at: 0 },
        { name: 'footPlant', foot: 'left', at: 0 },
        { name: STEP_PLANT, foot: 'right', at: back / 60 },
        { name: 'footRelease', foot: 'left', at: lift / 60 },
        { name: STEP_PLANT, foot: 'left', at: front / 60 },
      ],
      {
        layer: 'reaction',
        priority: 10,
        fade: 0.05,
        moveControl: 0.25,
        technique: 'impact',
      },
      [
        // Driven back over the feet, sinking only briefly: the height comes
        // back with the front foot's replant, so the reaction reads as a
        // stagger and not as a squat.
        smoothTranslate(
          'pelvis',
          [
            [0, 0, 16],
            [4, -18 * k, 16 + 22 * k],
            [9, -26 * k, 16 + 24 * k],
            [front + 4, -8 * k, 16 + 8 * k],
            [end * 0.8, 0, 16 + 2 * k],
            [end, 0, 16],
          ],
          end,
        ),
        // Back foot: picked up high and put down well behind, whatever it
        // was doing when the blow landed (a foot caught mid-step is carried
        // from where it is into the same step back).
        smoothTranslate(
          'foot_target_L',
          [
            [0, 0, 0],
            [Math.round(back / 2), -70 * k, -74 * k],
            [back - 1, -132 * k, 0],
            [back, -132 * k, 0],
            [end, -40 * k, 0],
          ],
          end,
        ),
        // Front foot: holds through the impact, then is lifted and replanted
        // under the body.
        smoothTranslate(
          'foot_target_R',
          [
            [0, 0, 0],
            [lift, 78 * k, 0],
            [Math.round((lift + front) / 2), 22 * k, -52 * k],
            [front - 1, -38 * k, 0],
            [front, -38 * k, 0],
            [end, 0, 0],
          ],
          end,
        ),
      ],
    );
  }
  // The heavy strike (heavy, finisher, power strike, uppercut, grapple): a
  // visibly bigger blow than the proof's jab. The weight goes back and the
  // striking arm is cocked behind the shoulder, the front foot steps into the
  // punch as the hips and chest drive through, the arm overshoots past full
  // extension and the body is carried over the front foot, then the foot is
  // drawn back under the guard. `PlayMotionRig` fits the wind-up so that the
  // `active` phase (full extension) lands on the simulation's hit step, and
  // the recovery so that the clip ends with the simulation's.
  {
    const end = 60,
      wind = 12,
      hit = HEAVY_ACTIVE_FRAME;
    library.athletic(
      'play.heavy',
      end,
      {
        pelvis: [
          [0, 0],
          [wind, -5],
          [hit - 2, 5],
          [hit + 4, 7],
          [40, 1],
          [end, 0],
        ],
        spine_lower: [
          [0, 0],
          [wind, -3],
          [hit, 3],
          [hit + 5, 4],
          [46, 0],
          [end, 0],
        ],
        spine_mid: [
          [0, 0],
          [wind, -5],
          [hit, 5],
          [hit + 5, 6],
          [44, 0],
          [end, 0],
        ],
        chest: [
          [0, 2],
          [wind, -11 * loose],
          [hit - 3, -2],
          [hit, 12],
          [hit + 5, 16 * loose],
          [38, 6],
          [end, 2],
        ],
        // The head stays on the target while the torso coils and drives.
        neck: [
          [0, -1.5],
          [wind, 5],
          [hit, -6],
          [hit + 5, -8],
          [end, -1.5],
        ],
        head: [
          [0, -1.5],
          [wind, 3],
          [hit, -4],
          [end, -1.5],
        ],
        upper_arm_L: [
          [0, -50],
          [wind, 18 * loose],
          [hit - 3, -30],
          [hit, -104],
          [hit + 4, -116],
          [hit + 10, -96],
          [42, -62],
          [end, -50],
        ],
        forearm_L: [
          [0, -110],
          [wind, -128],
          [hit - 3, -90],
          [hit, -8],
          [hit + 5, -14],
          [hit + 11, -50],
          [44, -108],
          [end, -110],
        ],
        // The guard hand reaches out as a counterweight, then snaps back to
        // the chin as the blow goes through.
        upper_arm_R: [
          [0, -32],
          [wind, -60],
          [hit, -6],
          [hit + 6, 0],
          [42, -26],
          [end, -32],
        ],
        forearm_R: [
          [0, -92],
          [wind, -66],
          [hit, -108],
          [hit + 6, -112],
          [44, -94],
          [end, -92],
        ],
        hand_L: [
          [0, 58],
          [end, 58],
        ],
      },
      [
        ['startup', 0],
        ['active', hit / 60],
        ['recovery', (hit + 5) / 60],
      ],
      [
        { name: 'footPlant', foot: 'right', at: 0 },
        { name: 'footPlant', foot: 'left', at: 0 },
        { name: 'footRelease', foot: 'left', at: wind / 60 },
        { name: STEP_PLANT, foot: 'left', at: (hit - 1) / 60 },
        { name: 'footRelease', foot: 'left', at: 38 / 60 },
        { name: STEP_PLANT, foot: 'left', at: 48 / 60 },
      ],
      { technique: 'strike', moveControl: 0, fade: 0.06 },
      [
        smoothTranslate(
          'pelvis',
          [
            [0, 0, 16],
            [wind, -26, 30],
            [hit - 3, -8, 26],
            [hit, 14, 14],
            [hit + 5, 22, 18],
            [40, 8, 18],
            [end, 0, 16],
          ],
          end,
        ),
        smoothTranslate(
          'foot_target_L',
          [
            [0, 0, 0],
            [end, 0, 0],
          ],
          end,
        ),
        smoothTranslate(
          'foot_target_R',
          [
            [0, 0, 0],
            [wind, 0, 0],
            [hit - 4, 20, -34],
            [hit - 1, 48, 0],
            [38, 48, 0],
            [43, 24, -28],
            [48, 0, 0],
            [end, 0, 0],
          ],
          end,
        ),
      ],
    );
    fists(library, 'play.heavy', end);
  }
  // A blow caught on the guard: the arms give and the body rocks back over
  // feet that stay planted (no foot markers), then the guard closes again.
  // Short and small: a blocked hit is not a camera beat.
  {
    const end = 18;
    library.athletic(
      'play.blockRecoil',
      end,
      {
        pelvis: [
          [0, 0],
          [4, -2],
          [end, 0],
        ],
        chest: [
          [0, 2],
          [3, -5],
          [8, -3],
          [end, 2],
        ],
        head: [
          [0, -1.5],
          [4, 2.5],
          [end, -1.5],
        ],
        upper_arm_L: [
          [0, -64],
          [3, -64 - 13 * loose],
          [9, -68],
          [end, -64],
        ],
        forearm_L: [
          [0, -106],
          [3, -106 - 17 * loose],
          [10, -110],
          [end, -106],
        ],
        upper_arm_R: [
          [0, -55],
          [4, -55 - 12 * loose],
          [10, -52],
          [end, -55],
        ],
        forearm_R: [
          [0, -104],
          [4, -116],
          [end, -104],
        ],
        hand_L: [
          [0, 58],
          [end, 58],
        ],
      },
      [
        ['impact', 0],
        ['recovery', 8 / 60],
      ],
      [],
      {
        layer: 'reaction',
        priority: 10,
        fade: 0.04,
        moveControl: 0.25,
        technique: 'impact',
      },
      [
        smoothTranslate(
          'pelvis',
          [
            [0, 0, 16],
            [4, -14, 22],
            [10, -6, 19],
            [end, 0, 16],
          ],
          end,
        ),
      ],
    );
    fists(library, 'play.blockRecoil', end);
  }
  // The knockout: driven back off the front foot, down onto the seat behind
  // the back foot (which stays planted, knee up), the front leg kicked out
  // with its heel on the ground, the near hand catching the ground behind and
  // the head rocking back and then slumping. The clip ends on the seated
  // pose; `PlayMotionRig` holds it there (a knocked-out fighter stays down).
  {
    const end = KNOCKDOWN_FRAMES,
      seat = 20;
    library.athletic(
      'play.knockdown',
      end,
      {
        pelvis: [
          [0, 0],
          [4, -8],
          [12, -30],
          [seat, -36],
          [seat + 8, -24],
          [end, -26],
        ],
        spine_lower: [
          [0, 0],
          [5, -5],
          [14, -10],
          [seat + 6, -6],
          [end, -7],
        ],
        spine_mid: [
          [0, 0],
          [4, -6],
          [14, -10],
          [seat + 6, -5],
          [end, -6],
        ],
        chest: [
          [0, 2],
          [3, -14],
          [8, -22],
          [16, -16],
          [seat + 6, -4],
          [end, -6],
        ],
        neck: [
          [0, -1.5],
          [4, 4],
          [10, -8 * loose],
          [seat, 2],
          [seat + 12, 8],
          [end, 6],
        ],
        head: [
          [0, -1.5],
          [3, 6],
          [8, -18 * loose],
          [16, -14 * loose],
          [seat + 4, 6],
          [seat + 14, 20],
          [end, 16],
        ],
        // Near arm: flung up by the blow, then down behind to prop the body.
        upper_arm_L: [
          [0, -50],
          [5, -50 - 40 * loose],
          [12, -20],
          [18, 60],
          [seat + 4, 78],
          [end, 74],
        ],
        forearm_L: [
          [0, -110],
          [5, -60],
          [12, -30],
          [18, -14],
          [end, -36],
        ],
        // Far arm: flung, then dropped across the lap.
        upper_arm_R: [
          [0, -32],
          [6, -32 - 48 * loose],
          [14, -40],
          [seat + 2, 10],
          [seat + 10, 22],
          [end, 18],
        ],
        forearm_R: [
          [0, -92],
          [6, -50],
          [14, -40],
          [seat + 4, -60],
          [end, -56],
        ],
        foot_L: [
          [0, 0],
          [end, 0],
        ],
        // Front foot: toes up once the leg is out.
        foot_R: [
          [0, 0],
          [8, 0],
          [18, -28],
          [end, -24],
        ],
        hand_L: [
          [0, 58],
          [end, 58],
        ],
      },
      [
        ['impact', 0],
        ['recovery', seat / 60],
      ],
      [
        { name: 'footPlant', foot: 'right', at: 0 },
        { name: 'footPlant', foot: 'left', at: 0 },
        { name: 'footRelease', foot: 'left', at: 6 / 60 },
        { name: STEP_PLANT, foot: 'left', at: (seat - 1) / 60 },
      ],
      {
        layer: 'reaction',
        priority: 20,
        fade: 0.05,
        moveControl: 0,
        technique: 'impact',
      },
      [
        smoothTranslate(
          'pelvis',
          [
            [0, 0, 16],
            [4, -40, 40],
            [10, -150, 190],
            [16, -235, 430],
            [seat, -250, 446],
            [seat + 6, -255, 430],
            [end, -255, 436],
          ],
          end,
        ),
        smoothTranslate(
          'foot_target_L',
          [
            [0, 0, 0],
            [end, 0, 0],
          ],
          end,
        ),
        smoothTranslate(
          'foot_target_R',
          [
            [0, 0, 0],
            [6, 10, 0],
            [10, 60, -50],
            [16, 150, -20],
            [seat - 1, 170, 0],
            [end, 170, 0],
          ],
          end,
        ),
      ],
    );
  }
}
