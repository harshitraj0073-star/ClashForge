import type { PlayerInput } from "@clashforge/shared";

export interface InputManagerOptions {
  target: HTMLElement | null;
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
  private seq = 0;
  private readonly target: HTMLElement | null;

  constructor(options: InputManagerOptions) {
    this.target = options.target;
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

    const input: PlayerInput = {
      seq: this.seq,
      moveX,
      moveZ,
      attackLight: this.pendingLight,
      attackHeavy: this.pendingHeavy,
      blockHeld: this.blockHeld || this.keys.has("Space"),
      dodge: this.pendingDodge,
    };

    // Consume one-shot edge triggers.
    this.pendingLight = false;
    this.pendingHeavy = false;
    this.pendingDodge = false;

    return input;
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (
      e.code === "Space" ||
      e.code === "ArrowUp" ||
      e.code === "ArrowDown" ||
      e.code === "ArrowLeft" ||
      e.code === "ArrowRight"
    ) {
      e.preventDefault();
    }

    if (e.code === "ShiftLeft" || e.code === "ShiftRight") {
      if (!e.repeat) this.pendingDodge = true;
    }
    if (e.code === "Space") {
      this.blockHeld = true;
    }
    if (e.code === "KeyJ" && !e.repeat) {
      this.pendingLight = true;
    }
    if (e.code === "KeyK" && !e.repeat) {
      this.pendingHeavy = true;
    }
    this.keys.add(e.code);
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    if (e.code === "Space") {
      this.blockHeld = false;
    }
    this.keys.delete(e.code);
  };

  private readonly onMouseDown = (e: MouseEvent): void => {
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
  }
}
