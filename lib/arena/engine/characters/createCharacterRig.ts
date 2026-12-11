import type * as Phaser from 'phaser';
import {PaperCharacterRig} from './PaperCharacterRig';
import {FrameCharacterRig} from './FrameCharacterRig';
import type {LoadedCharacter} from '../scenes/CharacterAssetLoader';
import type {PuppetRig} from './CharacterRig';
export function createCharacterRig(scene:Phaser.Scene,c:LoadedCharacter):PuppetRig{return c.puppet?.joined?new PaperCharacterRig(scene,c.puppet,c.key):new FrameCharacterRig(scene,c.asset,c.key);}
