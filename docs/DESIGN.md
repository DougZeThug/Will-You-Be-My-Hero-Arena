# Printed backyard sports

This look also governs 3D-authored characters: they must read as the same printed
illustration ([`art3d/README.md`](../art3d/README.md#look)). "Flat" and "paper" below
describe the appearance, not the production method.

The latest user direction replaces the earlier blacklight clubhouse with the supplied sports-card style across the figures, court and interface. The visual language is adult-proportioned illustrated people as physical paper cutouts: black ink, cream outlines, halftone print, orange and mustard yellow, and small teal accents.

Dan retains his tousled brown hair, stubble, pizza tee, black shorts and sandals. Doug retains his ginger beard, backwards blue/red cap, white sunglasses, pizza tee, speckled overshirt and sneakers. Their exact original collectible cards remain the selection artwork. The revised review pair is these two people.

The court is an illustrated backyard diorama with a timber fence, crowd, orange sky and overhead display. Wood-print boards, cream cut edges and ink-outlined props carry the same material language. Impact headings, black rules, tilted card pairs and yellow/orange action areas extend it into the UI. A quieter paper background keeps text readable.

The world uses an orthographic oblique projection with a lane-depth scale: the back lane shrinks characters and equipment together (cornhole 0.70, as in `docs/review/cornhole-side-v3/README.md`; basketball, football and beer pong 0.78, `equipmentDepthScale`). Dan and Doug stay equal in height, so the back player is smaller only by perspective, never larger. The cornhole performance rig applies that depth inside the rig; every other rig, including any installed pack that falls back to the plain rig in cornhole, is scaled by `CharacterController`, so no back-lane figure is drawn full-size beside its board. The mobile camera follows the recorded throw to its target, while scores remain above the play area. Flat figures stay in the illustration plane.

A first fresh critic reviewed the running redesign against the references and requested a smaller hanging sign, stronger character presence, more illustrated board surfaces, local ink wear, and less busy asphalt/crowd detail. Those refinements were implemented. A second fresh critic found recognizable likenesses, successful paper silhouettes, cohesive scene/UI materials, and no obvious anatomy, clipping or UI overlap defects. Their remaining suggestions—rear-lane scale reduction and less board foreshortening—were aesthetic alternatives at that time; rear-lane scale reduction has since been adopted (see the lane-depth paragraph above). These are independent review opinions, not user approval.

Motion uses six authored held drawings per person, synchronized with recorded releases. It deliberately preserves likeness and the flat printed silhouette. It still needs the user's review before extending the roster or investing in denser frame-by-frame animation.
