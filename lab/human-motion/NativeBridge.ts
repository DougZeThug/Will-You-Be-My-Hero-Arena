import { dragonBones as db } from '../loongbones/vendor/dragonBones';

// The only place that reaches into the pinned DragonBones 5.5 internals
// (`_colorTransform`, `_setColor`). A slot's alpha has no public setter.

/** A slot's current alpha multiplier (0 when the slot is not registered). */
export function slotAlpha(slot: db.Slot | null | undefined): number {
  return slot?._colorTransform.alphaMultiplier ?? 0;
}

/** Replace a slot's colour transform with a copy at the given alpha. */
export function setSlotAlpha(slot: db.Slot, alpha: number) {
  const color = new db.ColorTransform();
  color.copyFrom(slot._colorTransform);
  color.alphaMultiplier = alpha;
  slot._setColor(color);
}
