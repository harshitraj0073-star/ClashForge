import type { CombatEventType } from "@clashforge/shared";
import { combatAudio } from "./combatAudio";

export { combatAudio };

/**
 * Backward-compatible wrapper around `combatAudio` so existing
 * `sfxStub.play(type)` and `sfxStub.muted` imports continue working.
 */
class SfxStub {
  public get muted(): boolean {
    return combatAudio.isMuted();
  }

  public set muted(value: boolean) {
    combatAudio.setMuted(value);
  }

  public play(type: CombatEventType): void {
    switch (type) {
      case "HIT":
        combatAudio.playHit("sword_shield");
        break;
      case "PARRY":
        combatAudio.playParry();
        break;
      case "GUARD_BREAK":
        combatAudio.playGuardBreak();
        break;
      case "BLOCKED":
        combatAudio.playBlock();
        break;
      case "KO":
        combatAudio.playKo();
        break;
      case "DODGE":
        combatAudio.playDodge();
        break;
      default:
        break;
    }
  }
}

export const sfxStub = new SfxStub();
