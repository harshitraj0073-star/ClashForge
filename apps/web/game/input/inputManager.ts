import type { PlayerInput } from "@clashforge/shared";
import {
  DEFAULT_SETTINGS,
  matchesKeybind,
} from "@/lib/settingsStore";
import type { KeybindSettings } from "@/lib/settingsStore";

export interface InputManagerOptions {
  target: HTMLElement | null;
  getKeybinds?: () => KeybindSettings;
  isPaused?: () => boolean;
}

/**
 * Captures desktop keyboard/mouse intent into shared device-independent PlayerInput structs.
 * Cleanly attaches/detaches listeners and releases held keys on window blur.
 */
export class InputManager {
  private readonly keys = new Set<string>();
  private blockHeld = false;
  private pendingLight = false;
  private pendingHeavy = false;
  private pendingDodge = false;
  private pendingSkill = false;
  private seq = 0;
  private readonly target: HTMLElement | null;
  private readonly getKeybinds: () => KeybindSettings;
  private readonly isPaused: () => boolean;

  constructor(options: InputManagerOptions) {
    this.target = options.target;
    this.getKeybinds = options.getKeybinds ?? (() => DEFAULT_SETTINGS.keybinds);
    this.isPaused = options.isPaused ?? (() => false);
  }

  public attach(): void {
    window.addEventListener("keydown", this.onKeyDown, { passive: false });
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.onBlur);
    document.addEventListener("visibilitychange", this.onVisibilityChange);
    if (this.target) {
      this.target.addEventListener("mousedown", this.onMouseDown);
      this.target.addEventListener("contextmenu", this.onContextMenu);
    }
  }

  public detach(): void {
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.onBlur);
    document.removeEventListener("visibilitychange", this.onVisibilityChange);
    if (this.target) {
      this.target.removeEventListener("mousedown", this.onMouseDown);
      this.target.removeEventListener("contextmenu", this.onContextMenu);
    }
    this.resetInputs();
  }

  public dispose(): void {
    this.detach();
  }

  public sample(): PlayerInput {
    this.seq += 1;
    if (this.isPaused()) {
      this.resetInputs();
      return {
        seq: this.seq,
        moveX: 0,
        moveZ: 0,
        attackLight: false,
        attackHeavy: false,
        blockHeld: false,
        dodge: false,
        skill: false,
      };
    }

    let moveX = 0;
    let moveZ = 0;
    if (this.keys.has("KeyA") || this.keys.has("ArrowLeft")) moveX -= 1;
    if (this.keys.has("KeyD") || this.keys.has("ArrowRight")) moveX += 1;
    if (this.keys.has("KeyW") || this.keys.has("ArrowUp")) moveZ -= 1;
    if (this.keys.has("KeyS") || this.keys.has("ArrowDown")) moveZ += 1;

    const len = Math.hypot(moveX, moveZ);
    if (len > 1) {
      moveX /= len;
      moveZ /= len;
    }

    const binds = this.getKeybinds();
    const blockDown =
      this.blockHeld ||
      Array.from(this.keys).some((code) => matchesKeybind(code, binds.block));

    const input: PlayerInput = {
      seq: this.seq,
      moveX,
      moveZ,
      attackLight: this.pendingLight,
      attackHeavy: this.pendingHeavy,
      blockHeld: blockDown,
      dodge: this.pendingDodge,
      skill: this.pendingSkill,
    };

    // Consume one-shot edge triggers.
    this.pendingLight = false;
    this.pendingHeavy = false;
    this.pendingDodge = false;
    this.pendingSkill = false;

    return input;
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (this.isPaused()) return;
    const binds = this.getKeybinds();

    if (
      e.code === "Space" ||
      matchesKeybind(e.code, binds.block) ||
      e.code === "ArrowUp" ||
      e.code === "ArrowDown" ||
      e.code === "ArrowLeft" ||
      e.code === "ArrowRight"
    ) {
      e.preventDefault();
    }

    if (matchesKeybind(e.code, binds.dodge)) {
      if (!e.repeat) this.pendingDodge = true;
    }
    if (matchesKeybind(e.code, binds.block)) {
      this.blockHeld = true;
    }
    if (matchesKeybind(e.code, binds.light) && !e.repeat) {
      this.pendingLight = true;
    }
    if (matchesKeybind(e.code, binds.heavy) && !e.repeat) {
      this.pendingHeavy = true;
    }
    if (matchesKeybind(e.code, binds.skill) && !e.repeat) {
      this.pendingSkill = true;
    }
    this.keys.add(e.code);
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    const binds = this.getKeybinds();
    if (matchesKeybind(e.code, binds.block)) {
      this.blockHeld = false;
    }
    this.keys.delete(e.code);
  };

  private readonly onMouseDown = (e: MouseEvent): void => {
    if (this.isPaused()) return;
    if (e.button === 0) {
      this.pendingLight = true;
    } else if (e.button === 2) {
      e.preventDefault();
      this.pendingHeavy = true;
    }
  };

  private readonly onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private readonly onBlur = (): void => {
    this.resetInputs();
  };

  private readonly onVisibilityChange = (): void => {
    if (document.hidden) {
      this.resetInputs();
    }
  };

  private resetInputs(): void {
    this.keys.clear();
    this.blockHeld = false;
    this.pendingLight = false;
    this.pendingHeavy = false;
    this.pendingDodge = false;
    this.pendingSkill = false;
  }
}
