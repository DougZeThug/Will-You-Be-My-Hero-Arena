# The match shell

## Summary

The match shell is everything around a Play event while a match is loading, running or finished: the toolbar above the stage, the three *overlays* on it, the *score strip*, the *sign* and the *nameplates* over it, the *caption* below it, one control panel per person, and the result at the end. It is the same for all three Play events. What happens *inside* a match belongs to the event documents: [the cornhole throw](cornhole.md), [Clubhouse Dash](clubhouse-dash.md) and [Backyard Brawl](backyard-brawl.md).

This document owns:
- loading, and the errors that stop a match from opening
- pausing, by hand and automatically, and the **PAUSED** overlay
- Play's sound switch
- what the score strip, caption, sign, nameplates and control panels show
- the result, **Play again**, **Choose another event** and **Back to setup**
- what Reduced motion does to a match that is running

A Play match is *practice*. The caption says **Practice / no club points** from the first frame to the last.

## The simple case

On [Play setup](play-setup.md) the player presses **Start Cornhole**. The setup is replaced by the match. At the top is a toolbar:
- **DIRECT PLAY / PRACTICE** over the event's name in capitals
- **Pause game**, **Sound on** and **Back to setup** on the right

The stage is covered by **Opening the cards…** for a moment. Then the cover lifts, the characters walk on, and the stage takes keyboard focus.

**What is on screen.**
- **The nameplates**, in the top corners of the stage, show each player's name and score. The *score strip* holds a tile per player with the same figures and a line such as "Stamina 100 · keyboard", but the production page clips it out of sight, so only screen readers get it.
- **The caption**, under the stage, shows the event's latest message on the left and "3s · Practice / no club points" on the right.
- **The control panels.** Under the caption, each person has a control panel with a one-line hint and the on-screen controls.

Escape pauses. The stage dims under **PAUSED** and **Resume when you’re ready.**, with a **Resume game** button. When the match is over, the caption's seconds stop and the control panels are replaced by the result: "Doug wins", or **Draw** when there is no single winner, with **Play again** and **Choose another event**.

## The interaction, event by event

The action narrated here is a Play match, from **Start {event}** to its result.

```mermaid
stateDiagram-v2
    [*] --> loading : Start {event} (bindings saved, new seed)
    loading --> error : a file or rig fails, or a card has no connected rig
    loading --> entrances : stage ready (stage takes focus)
    entrances --> running : 1.45 s (Cornhole) or 1.5 s
    running --> paused : Pause game, pause key, window or tab left, controller lost, graphics lost
    paused --> running : Resume game, pause key
    running --> running : Reduced motion toggled (applied at once)
    running --> finished : the event is over (result shown, clock stops)
    finished --> loading : Play again (same setup, new seed)
    error --> [*] : Back to setup
    finished --> [*] : Choose another event, Back to setup
```

Pausing during the entrances works the same way, and resuming continues them. **Back to setup**, a main tab or the logo leave from any state.

### Starting

The action starts when setup accepts **Start {event}** ([Play setup](play-setup.md)). At that instant:
- **Captured:**
  - the event
  - each slot's card, device and bindings
  - the Dash's course controls
  - any imported asset mapping for each card
  - the current **Reduced motion** setting, which the match goes on following if it changes
- **Written:** the bindings of each keyboard layout or controller in use, to `wybmh-input-bindings-v2`. Nothing else is written, then or later.
- **Chosen:** a fresh random seed, so no two matches play out alike.
- **Shown:**
  - **The toolbar**, with **Pause game** disabled until the match is ready, and **Sound on**. Play's sound is off at the start of every match. Pressing **Sound on** while the match is still loading works: the match starts with sound on and the button reads **Mute**.
  - **The cover.** The stage is covered by **Opening the cards…**.
  - **The caption** reads "Loading the arena" and "0s · Practice / no club points".
  - **The score strip** is empty.
  - **The control panels** already show, with their action buttons disabled until the match is ready. Until the match reports its players, each is labelled with its slot's internal name, such as **player-1**, and shows keyboard move keys whatever the device.

While covered, the page fetches and checks the character rigs, then loads the court, the equipment and each card's art ([the stage](../foundations/stage.md#loading-and-rebuilding)).

### Backing out at once

**Back to setup** during **Opening the cards…** abandons the load and returns to Play setup with every choice as it was. The only trace is the bindings written by **Start**. Leaving by a main tab or the logo also abandons it, but setup then comes back with its defaults ([the app shell](../foundations/app-shell.md#views)).

If the match cannot open, the cover is replaced by the error overlay, with the reason. There is no retry button: the player presses **Back to setup**, changes what is needed, and presses **Start** again. The messages are:
- **No connected rig.** "Error: {full card name} needs a connected character rig for direct play. Its existing poses remain available in Watch." It appears for an installed card whose pack has no connected rig.
- **A file fails to load.** "Could not load {asset}. Return to setup and retry." for an art or equipment file, where {asset} is the asset's internal name, such as "arena-background", not a file name.
- **A rig file is missing or altered.** "Error: Cannot load performance asset {file}" or "Error: Performance asset hash mismatch: {file}". The Dash and the Brawl say "side rig asset" instead.

The "Error:" prefix is part of the message as shown.

### Committing

A Play match is committed from the moment **Start {event}** is pressed ([the glossary](../glossary.md#state)): the bindings are written and the seed is fixed. Nothing about the match itself is at stake until its clock starts, when the stage is ready:
- **The cover lifts** and the stage takes keyboard focus ([stage focus](../foundations/input-model.md#starting)).
- **Pause game** becomes available.
- **The entrances.** *Game time* starts at 0 and the characters play their entrances: 1.45 s in cornhole ("Cards to court"), and 1.5 s in the Dash ("Take your mark") and the Brawl ("Step into the ring").

From here, leaving throws away a match in progress. In the tables below, "before committing" means while **Opening the cards…** is showing, and "while committed" means from the entrances to the result.

### While the match runs

- **The caption** shows the event's latest message and the whole seconds of game time. It refreshes about 13 times a second. The counter stops while paused, in the Brawl during [hit-stop](backyard-brawl.md), and for good at the result.
- **The score strip and the nameplates** follow scores, stamina and health as they change.
- **Pausing by hand.** **Pause game** pauses. So does any player's pause key or a controller's Menu or Options button ([pause and input](../foundations/input-model.md#pause-and-input)). When paused:
  - The stage dims under **PAUSED** and **Resume when you’re ready.**, with a **Resume game** button.
  - The toolbar button also reads **Resume game**, and the sign's phase reads **PAUSED · PRACTICE**.
  - A hidden polite live region announces "Paused. Resume when you’re ready." to screen readers.
  - Either **Resume game** button resumes and puts keyboard focus back on the stage, and so does the pause key again.
  - AI players never pause and cannot resume ([AI players](../cross-cutting/ai-players.md)).
- **Automatic pauses.** The match pauses by itself, with its own notice instead of **Resume when you’re ready.**:
  - **Paused while the window was inactive.** when the window loses focus or the browser tab is hidden
  - **Controller disconnected. Reconnect it, then resume.** when a controller player's pad is not connected
  - **Graphics were interrupted. Resume when the stage is back.** when the browser loses the stage's WebGL context. When the context returns, the notice changes to **Graphics are back. Resume when ready.**

  Each is announced as "Paused. {notice}". Coming back to the window, or the graphics coming back, does not resume; a player must press **Resume game** or a pause key. A later automatic pause replaces the notice. None of these pause a match that has finished.
- **Pausing clears input.** Held keys, buffers and on-screen toggles are let go, and the on-screen buttons are redrawn. Controllers must return to [neutral](../foundations/input-model.md#neutral). Each event reacts too; cornhole, for example, discards a charge ([the cornhole throw](cornhole.md#cancel-and-interrupt)).
- **Sound on** turns Play's sound on, and the button then reads **Mute** ([sound](../cross-cutting/sound.md)). The button always matches what is heard. Pressing it returns keyboard focus to the stage.
- **Clicking the stage** gives it keyboard focus, so a keyboard player who clicked elsewhere on the page can click back into the game.
- **Reduced motion**, toggled in Arena settings, applies to the running match at once: impact effects, camera punches and shakes, and squash and stretch follow the new setting. Nothing restarts and no score is lost.

### The result

The event decides when the match is over:
- **Cornhole:** every bag has been thrown.
- **The Dash:** every runner is home, or 6 s have passed since the first finisher, or 40 s since the match opened.
- **The Brawl:** a knockout, or 60 s of fighting after **Fight**, which is 61.5 s on the caption's clock.

At that step:
- **The caption's seconds stop** at the finish time and stay there while the result shows.
- **The sign's phase** reads **FINISHED · PRACTICE** in cornhole and **FINAL · PRACTICE** in the Dash and the Brawl.
- **The stage stamps the result**, as Watch does: an orange banner under the sign reading "DOUG WINS" with the character's short name, or "DRAW", over a smaller **PRACTICE**. A win also throws Watch's short paper confetti from behind the banner. With Reduced motion the banner appears without the stamp-in or the confetti. In cornhole and the Brawl the winners celebrate now. In the Dash nobody celebrates at the end: each runner celebrated as they crossed the line.
- **The result** replaces the control panels. It reads "{name} wins" for a single winner, using the character's short name, for example "Dan wins". Anything else reads **Draw**: a cornhole tie, a Dash dead heat or a Dash nobody finished in time, a Brawl level on health at the time limit, or a double knockout.
- **Play again** starts a new match with exactly the same setup and a new seed. It goes back through **Opening the cards…** with sound off. It does not write the bindings again.
- **Choose another event** and **Back to setup** both return to Play setup with every choice kept, including the event. Despite its name, **Choose another event** changes nothing by itself.

Nothing about the match is kept anywhere.

## The parts of the screen

| Part | Where | What it shows |
|---|---|---|
| Toolbar | Above the stage | **DIRECT PLAY / PRACTICE** and the event's name; **Pause game** or **Resume game**; **Sound on** or **Mute**; **Back to setup** |
| Stage | The full width of the page, 16:9 | The event, scaled to fit ([the stage](../foundations/stage.md)) |
| Sign and nameplates | Drawn inside the stage | A hanging sign with the event's title and phase, and a nameplate per player in the top corners |
| Score strip | A 1-pixel box at the stage's top left, so only screen readers get it | One tile per player |
| Overlays | Over the whole stage, dimming it | **Opening the cards…**, the error, or **PAUSED** |
| **Release timing** meter | Drawn at the bottom left of the stage as **RELEASE TIMING**, cornhole only, while charging. The page's own copy, labelled **Release in the teal window**, is clipped like the score strip | See [the cornhole throw](cornhole.md) |
| Caption | Under the stage | The event's message, and "Ns · Practice / no club points" |
| Control panels | Under the caption, one per person | Name, move keys, a hint, and the [on-screen controls](touch-controls.md) |
| Result | In place of the control panels | "{name} wins" or **Draw**, **Play again**, **Choose another event** |

**Score strip tiles.** Only screen readers get these; sighted players see the same figures on the nameplates.

| Event | Score | Bar | Small line |
|---|---|---|---|
| Cornhole | "{n} PTS" | Stamina | "Stamina {n} · {device}" |
| Clubhouse Dash | "{n}%" of the course | Stamina | "Stamina {n} · {device}" |
| Backyard Brawl | "{n} HP" | Health | "Energy {n} · {device}" |

- **The device** is the family of whatever that player last used: "keyboard" for either layout, "xbox", "playstation", "generic", "touch", or "AI".
- **The active player's tile** carries a yellow underline, clipped out of sight with the strip. Only cornhole has an active player.
- **At 720 px wide and below** the small line is removed, so screen readers no longer get the stamina, energy or device.

**The sign and nameplates.**
- **The sign** reads **CORNHOLE**, **CLUBHOUSE DASH** or **BACKYARD BRAWL** over the phase. Cornhole names the turn's phase, for example **AIMING · PRACTICE** or **FINISHED · PRACTICE**. The Dash and the Brawl read **READY · PRACTICE** before the start, plain **PRACTICE** while playing and **FINAL · PRACTICE** at the end. Every event reads **PAUSED · PRACTICE** while paused.
- **The nameplates.** Players 1 and 3 are on the left, players 2 and 4 on the right. Each plate shows the first name and a big number: cornhole points, Dash percent or Brawl health. Under it are either bag pips (cornhole), a stamina bar (Dash) or a health bar (Brawl), and a status line: the turn's phase or **WAITING** in cornhole, **STAMINA {N}** in the Dash and **ENERGY {N}** in the Brawl. With three or four players the plates are smaller and have no pips or bars.
- **Fading.** A plate or the sign fades to about a third of its strength while a bag passes it and eases back as the bag moves away, so they never cover the play and never switch off.

**Control panels.** There is one for each player who is not an AI player, in slot order. Each label reads the player's name, their move keys and the event's hint:
- **Move keys:** "W A S D move", "T F G H move", "Left stick move" or "Move pad move", following the device family.
- **Cornhole:** "Aim, hold charge, then release in the teal window. On screen: tap charge, then release."
- **Clubhouse Dash:** "Sprint, jump hurdles, slide under bars. On-screen sprint toggles."
- **Backyard Brawl:** "Move into range, attack, guard or dodge. Chain light, light, heavy."

## Modifiers

| Modifier | Set at the start | Changed while committed |
| --- | --- | --- |
| Input device | Every person gets a control panel, whatever their device; AI players get none. Keyboard players need stage focus: the stage takes it when ready, when it is clicked, and again after **Pause game**, **Resume game**, **Sound on** or **Mute**. A controller the browser has not revealed yet counts as disconnected, so the match opens paused with **Controller disconnected. Reconnect it, then resume.** In an all-AI match nobody has a pause key, so only the toolbar button pauses by hand. | Devices are fixed for the match. Using the on-screen controls changes the tile's device to "touch" until the player's own device is used again ([the input model](../foundations/input-model.md)). |
| Event and action combinations | The event sets the score text, the bar's meaning, the caption's messages, the hint, the length of the entrances and how the match ends. Only cornhole has an active player and the **Release timing** meter. Held actions and chords belong to the event documents. | Not applicable: the event is fixed until **Back to setup**. |
| Contest kind | Always practice. The caption reads **Practice / no club points** and the sign's phase ends in **PRACTICE**. | Not applicable: practice cannot become anything else. |
| Character card | Tiles, plates, control panels and the result use the character's short name, such as "Doug". A card without a connected rig stops the match opening. Imported asset mappings for a card are passed into the match ([asset mapping](../collection/asset-mapping.md)). | Not applicable: cards are fixed until **Back to setup**. |
| Presentation settings | **Reduced motion** is read at **Start**. With it on, camera punches and shakes are skipped, impact effects are not drawn, and squash and stretch is off. **Lower graphics quality** has no effect. The **clean spectator view** hides the tabs, so Play cannot be reached while it is on. Play's sound starts off. | Toggling **Reduced motion** applies to the running match at once, with no restart: see [settings change underneath](#cancel-and-interrupt). The sound switch applies from the next sound. |
| Screen size and orientation | The stage is the full width of the page column at 16:9, so it has no letterbox. At 720 px wide and below, the toolbar wraps, the tiles shrink and lose their small line, the caption stacks and the result wraps. | Resizing or rotating rescales at once. Nothing pauses. |
| Saved state | The match reads nothing from this browser's save except the imported asset mappings that setup passes in. A corrupt save, or a character library that will not open, does not stop Play; the match starts without mappings. | No effect. Another tab writing the save, **Reset demo** and a policy change leave the match alone. |

## Cancel and interrupt

| Event | Before committing | While committed |
| --- | --- | --- |
| Escape or click outside | Escape does nothing: the stage does not have focus until the match is ready. There is nothing to dismiss. | **Escape** is keyboard 1's pause key. With a keyboard 1 player and stage focus it pauses, and pressed again it resumes. The **PAUSED** overlay is not a dialog; a click on it does nothing. A click elsewhere on the page moves focus off the stage, so key presses stop counting. Clicking the stage brings focus back ([stage focus](../foundations/input-model.md#starting)), and so do Tab, **Pause game** then **Resume game**, or the sound button. |
| Pause or resume | **Pause game** is disabled, and pause keys do nothing, until the stage is ready. | Pauses and resumes as described above. Game time stops, input is cleared, and the event reacts. Once the result shows, **Pause game** is disabled and the pause keys do nothing, so **PAUSED** is never drawn over the result. |
| Repeated or rapid input | **Back to setup** acts on the first click. **Sound on** can be toggled as often as the player likes; the match opens with whatever the button last showed. | The pause key toggles once per press; key repeat is ignored. **Pause game** acts on the state it last showed, which refreshes about every 75 ms, so a very fast double-click pauses once instead of pausing and resuming. |
| A panel opens on top | Loading carries on behind the dialog. | The match does not pause. Focus moves into the dialog, so keyboard players stop responding while controllers, touch and AI players carry on. Closing the dialog does not give focus back to the stage ([the app shell](../foundations/app-shell.md#resolving)). |
| Navigating away | A main tab, the logo or **Replay** from History abandons the load; the agent tool is refused while Play is open. Returning to Play shows setup with its defaults. **Back to setup** keeps the setup choices. | The same, with no warning. The match, its scores and its sound are gone. **Back to setup** and **Choose another event** keep the setup choices; every other way out loses them. |
| Forced finish | Not applicable: nothing runs while loading. | The event ends the match: the last bag, the Dash's limits, a knockout or the Brawl's limit. The result appears at once. Play has no skip. |
| Focus leaves the game | Losing window focus or hiding the tab while loading pauses the match before it is shown. It opens under **PAUSED** with **Paused while the window was inactive.** | Losing window focus or hiding the tab pauses with that notice until the result. After the result it does nothing. Moving focus elsewhere on the page only stops keyboard input, and clicking the stage brings it back. **Sound on** and **Mute** hand focus back to the stage. A page button focused with Tab, such as **Pause game**, works with Space as well as Enter during a keyboard match ([the input model](../foundations/input-model.md#edge-cases)). |
| Reload, close, or back/forward cache | The load is abandoned. The page reopens on the Watch lobby. Only the bindings remain. | The same; nothing about the match is kept. |
| Settings or saved data change underneath | Toggling **Reduced motion** is picked up by the match when it is built, or at once if it already exists. The scoring policy, **Reset demo** and another tab's write have no effect. | Toggling **Reduced motion** applies to the running match at once: effects, camera shake and squash change, and nothing else does. Scores, the clock, a pause, the sound and the on-screen toggles are all kept. Other changes have no effect. |
| Graphics or storage failure | A failed file or rig shows the error overlay; **Back to setup** is the only way on. Saving the bindings at **Start** fails silently if storage is refused. | A lost WebGL context pauses the match with **Graphics were interrupted. Resume when the stage is back.** When the context returns, the notice becomes **Graphics are back. Resume when ready.** and **Resume game** carries on from the same moment ([the stage](../foundations/stage.md#graphics-context-loss-and-the-error-box)). A match writes no storage. |
| Input device changes | A controller not yet revealed to the page makes the match open paused, as above. | A controller disconnecting pauses with **Controller disconnected. Reconnect it, then resume.** Resuming while it is still disconnected pauses again at once. After reconnecting, it must return to neutral. On-screen input merges at any time and the tile shows "touch". |

After an interrupt the player stays in the match unless they navigated away or reloaded. A pause never loses a score.

> Technical note: `LiveStage.tsx` builds the game once per match. Reduced motion and the sound switch reach the running game directly instead of rebuilding it, which is why toggling either keeps the match, and why a **Sound on** press made while loading is carried into the match.

## Interactions with other systems

**Points and the ledger.** No interaction. The match never reads or writes points, and the caption says **Practice / no club points** throughout ([contests and recordings](../foundations/contests-and-recordings.md#kinds-of-play)).

**Saved data and recovery.** Only the bindings are written, when **Start {event}** is pressed; **Play again** does not write them. Nothing about a match can be recovered once it closes ([this browser's save](../foundations/saved-data.md), [controls and remapping](controls-and-remapping.md)).

**Watch and Play separation.** The match has its own stage, clock, pause and sound switch. **Pause game** has nothing to do with Watch's **Pause playback**. A Watch recording stays loaded and paused on the Watch tab while a match runs.

**Devices and players.** One to four players in Cornhole and the Dash, including a solo match; the Brawl takes exactly two. Every person's pause input works during anyone's turn. Each tile names the device family the player last used ([the input model](../foundations/input-model.md)).

**Sound.** Play's own switch is in the toolbar, and is off at the start of every match. Its label always matches what is heard, including a press made while **Opening the cards…** shows. The footer's **Sound on/off** reflects Watch, not this switch ([sound](../cross-cutting/sound.md)).

**Reduced motion and graphics quality.** Reduced motion is read at **Start** and, when changed, applied to the running match without restarting it. Lower graphics quality is ignored ([the stage](../foundations/stage.md#reduced-motion-and-lower-graphics-quality)).

**Accessibility.**
- **The stage** is labelled "Playable arena. Focus here for keyboard controls." It shows a darker teal outline when focused from the keyboard, about 4:1 against the page. Clicking it focuses it.
- **The caption** is a polite live region, so each event message is announced. **The error overlay** is an alert.
- **Pauses are announced.** A hidden polite live region reads "Paused. {notice}", for example "Paused. Paused while the window was inactive." or, for a pause by hand, "Paused. Resume when you’re ready."
- **Each tile's bar** is labelled "{name} stamina" or "{name} health".

See [accessibility](../cross-cutting/accessibility.md).

**Installed characters.** An installed card plays like a built-in one if its pack has a connected rig. Otherwise the match fails with the rig error above ([Install character](../collection/install-character.md)).

**Multiple tabs.** Each browser tab runs its own match. Leaving a tab hides it, which pauses its match unless it has finished. For each keyboard layout or controller, the last **Start** in any tab decides its saved bindings.

**Agent tools.** `configure_arena_event` is refused while the Play tab is open, with "Leave Play before configuring a Watch contest.", so the match carries on unchanged. `read_arena` reads only Watch ([agent tools](../cross-cutting/agent-tools.md)).

## Edge cases

- **After the result** the match is still live underneath, but the caption's seconds stay at the finish time and nothing can pause it: **Pause game** is disabled, and the pause keys, switching windows, a controller disconnecting and a graphics loss all leave the result on screen. No event accepts moves any more, but **Celebrate** (**Taunt** in the Brawl) still plays.
- **One name for each event (changed).** The in-canvas sign used to say **RUNNING** and **FIGHTING**; it now says **CLUBHOUSE DASH** and **BACKYARD BRAWL**, as the toolbar does.
- **The caption and the result.** In the Brawl both read "{name} wins" or **Draw**. In the Dash the caption reads **Finish — race complete**, "Dead heat — race complete" or **Time limit**, while the result reads "{name} wins" or **Draw**.
- **Short and full names.** The result uses the character's short name ("Doug wins"). The rig error uses the full card name ("Doug Weidensaul").
- **Telling people from AI.** The tile's "· AI" is clipped with the score strip, so only the missing control panel shows which players are AI.
- **Touch players at the end.** The result replaces the control panels, so on-screen players lose their buttons, including **Celebrate**, when the match ends.
- **Before the match reports** its players, each control panel is labelled with a slot name such as **player-1**, and a controller player's panel reads "W A S D move".
- **The sound button is always enabled**, even while loading or after an error, and a press while loading carries into the match. **Pause game** and the control panels' action buttons are disabled until the match is ready, and stay disabled after an error. **Pause game** is disabled again once the result shows.

## Open questions and verification

- Read from `LiveStage.tsx`, `PlayableArena.tsx`, `LiveArenaGame.ts`, `ArenaSession.ts`, `LiveArenaScene.ts`, `ArenaHud.ts`, the three events' `view()` and `app/live-arena.css`. `scripts/production-smoke.mjs` confirms on the production page that **Start** opens a match whose caption counts seconds with no overlay, that **Pause game** turns into **Resume game**, and that the Arena save is not written. Everything else is unconfirmed there.
- **Fixed: Reduced motion no longer restarts the match** (B-07). It reaches the running scene directly (`LiveArenaGame.setReducedMotion`), so scores, the pause and the sound are kept.
- **Fixed: the sound button matches the sound** (B-08), including a press made while loading and after a Reduced motion change.
- **Fixed: focus** (B-06). At `3b4ec62` the scripted pass saw clicking the stage leave focus on the page body, because the drawing library cancels the default action of a mouse press on its canvas. The stage now focuses itself on pointer down, and **Sound on** and **Mute** return focus to the stage. Browsers that do not focus a clicked button, such as Safari, have not been tried.
- **Fixed: graphics loss** (B-14). A lost WebGL context pauses the match with its own notice, as described above. This is read from the code; it has not been tried on the page.
- **Fixed: the finished match** (B-30). The caption's seconds stop at the finish, and nothing pauses a finished match any more, so **PAUSED** is never drawn over the result.
- **Fixed: wording** (B-36). The result reads **Draw** instead of **Session complete**, the Dash hint names hurdles, pauses are announced, and the focus ring is darker.
- **The back/forward cache.** Whether a match survives it, and whether it comes back paused, is untested.
- **The score strip and the page's meter are not visible.** `app/arena-interface.css`, imported last by `app/layout.tsx`, clips `.live-score-strip` and `.shot-meter` to a 1-pixel box, with the comment "the shared Phaser HUD is the sole visual score". The verification pass's screenshots show no strip over the stage.

Verified against Will-You-Be-My-Hero-Arena commit `364e3c1`
