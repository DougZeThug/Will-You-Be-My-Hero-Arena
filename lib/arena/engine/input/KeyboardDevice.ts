import { VirtualDevice } from './InputDevice';
import {
  KEYBOARD_AIM_KEYS,
  KEYBOARD_MOVE_KEYS,
  layoutOf,
  type Bindings,
} from './InputBindings';
import type { Intent } from './InputActions';
export class KeyboardDevice extends VirtualDevice {
  private down = new Set<string>();
  private cleanup: () => void;
  constructor(
    id: string,
    bindings: Bindings,
    player: number,
    scope: HTMLElement,
  ) {
    super(id, 'keyboard');
    const move = KEYBOARD_MOVE_KEYS[layoutOf(player)],
      aim = KEYBOARD_AIM_KEYS[layoutOf(player)];
    const allowed = new Set([...move, ...aim, ...Object.values(bindings.keys)]);
    const key = (e: KeyboardEvent, pressed: boolean) => {
      if (
        pressed &&
        (!scope.contains(document.activeElement) ||
          /INPUT|SELECT|TEXTAREA/.test((e.target as HTMLElement)?.tagName))
      )
        return;
      if (!allowed.has(e.code)) return;
      // Auto-repeat of a key this device already took: keep it from scrolling the
      // page, but leave state alone so a held direction is not re-recorded as a
      // tap.
      if (pressed && e.repeat) {
        if (this.down.has(e.code)) e.preventDefault();
        return;
      }
      // Only a release of a key this device took is kept from the page, so a
      // focused page button still receives the Space or Enter it was pressed
      // with.
      if (!pressed && !this.down.has(e.code)) return;
      e.preventDefault();
      if (pressed) this.down.add(e.code);
      else this.down.delete(e.code);
      for (const [intent, code] of Object.entries(bindings.keys))
        if (code === e.code) this.set(intent as Intent, pressed ? 1 : 0);
      // Only the group whose key changed is set again: re-setting a held
      // direction would record it as a fresh tap and replay it for one poll
      // after it is released.
      for (const [intent, keys] of [
        ['move', move],
        ['aim', aim],
      ] as const)
        if ((keys as readonly string[]).includes(e.code))
          this.set(intent, {
            x: Number(this.down.has(keys[3])) - Number(this.down.has(keys[2])),
            y: Number(this.down.has(keys[1])) - Number(this.down.has(keys[0])),
          });
    };
    const down = (e: KeyboardEvent) => key(e, true),
      up = (e: KeyboardEvent) => key(e, false),
      blur = () => this.clear();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    this.cleanup = () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }
  override clear() {
    super.clear();
    this.down?.clear();
  }
  override destroy() {
    this.cleanup();
    super.destroy();
  }
}
