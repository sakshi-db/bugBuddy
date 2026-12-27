import type { AngerStage, DialogueTrigger, SoundCategory } from './types';

export interface AiReactionCallbacks {
  onDodge: (awayDirX: number, awayDirY: number) => void;
  onCounterPush: (towardX: number, towardY: number) => void;
  onFakeKoStart: () => void;
  onFakeKoWake: () => void;
  onMissLaugh: () => void;
  onDialogue: (trigger: DialogueTrigger, force?: boolean) => void;
  onSound: (category: SoundCategory) => void;
}

export class BugBuddyAI {
  private dodgeCooldown = 2.6;
  private counterCooldown = 6.5;
  private koCooldown = 11.0;
  private missCooldown = 1.6;
  private approachCooldown = 0;
  private recentDodgeWindow = 0;
  private nearBuddy = false;

  private isFakeKo = false;
  private fakeKoTimer = 0;
  private hitsInBurst = 0;
  private burstDecayTimer = 0;

  constructor(private readonly callbacks: AiReactionCallbacks) {}

  public isPlayingDead(): boolean {
    return this.isFakeKo;
  }

  public getBurstHits(): number {
    return this.hitsInBurst;
  }

  public reset(): void {
    this.isFakeKo = false;
    this.fakeKoTimer = 0;
    this.hitsInBurst = 0;
    this.dodgeCooldown = 2.6;
    this.counterCooldown = 6.5;
    this.koCooldown = 11.0;
    this.missCooldown = 1.6;
    this.approachCooldown = 0;
    this.recentDodgeWindow = 0;
    this.nearBuddy = false;
    this.burstDecayTimer = 0;
  }

  public update(dt: number): void {
    this.dodgeCooldown = Math.max(0, this.dodgeCooldown - dt);
    this.counterCooldown = Math.max(0, this.counterCooldown - dt);
    this.koCooldown = Math.max(0, this.koCooldown - dt);
    this.missCooldown = Math.max(0, this.missCooldown - dt);
    this.approachCooldown = Math.max(0, this.approachCooldown - dt);
    this.recentDodgeWindow = Math.max(0, this.recentDodgeWindow - dt);

    if (this.burstDecayTimer > 0) {
      this.burstDecayTimer -= dt;
      if (this.burstDecayTimer <= 0) {
        this.hitsInBurst = Math.max(0, this.hitsInBurst - 1);
        if (this.hitsInBurst > 0) this.burstDecayTimer = 2.2;
      }
    }

    if (this.isFakeKo) {
      this.fakeKoTimer -= dt;
      if (this.fakeKoTimer <= 0) {
        this.isFakeKo = false;
        this.callbacks.onFakeKoWake();
      }
    }
  }

  public onPointerApproach(
    distToBuddy: number,
    pointerSpeed: number,
    cursorX: number,
    cursorY: number,
    buddyX: number,
    buddyY: number,
    isGrabbed: boolean,
    angerStage: AngerStage
  ): void {
    if (distToBuddy > 2.5) this.nearBuddy = false;
    if (isGrabbed || this.isFakeKo) return;

    if (distToBuddy < 1.9 && !this.nearBuddy) {
      this.nearBuddy = true;
      if (this.approachCooldown <= 0) {
        this.approachCooldown = 6.5;
        this.callbacks.onDialogue('approach');
      }
    }

    // Occasionally dodge when cursor lunges quickly toward BugBuddy.
    const approachingFast = pointerSpeed > 7.5 && distToBuddy < 1.9 && distToBuddy > 0.65;
    if (approachingFast && this.dodgeCooldown <= 0) {
      const baseChance =
        angerStage === 'furious' ? 0.34 :
        angerStage === 'angry' ? 0.28 :
        0.22;
      const chance = Math.min(0.5, baseChance + Math.max(0, this.hitsInBurst - 1) * 0.035);

      if (Math.random() < chance) {
        this.dodgeCooldown = 4.2 + Math.random() * 2.8;
        this.recentDodgeWindow = 2.0;

        const awayX = buddyX >= cursorX ? 1 : -1;
        const awayY = buddyY >= cursorY ? 0.65 : 0.4;
        this.callbacks.onDodge(awayX, awayY);
        this.callbacks.onSound('dodge');
        this.callbacks.onDialogue('dodge', true);
        return;
      }
    }

    // Occasionally try to swat/push the cursor away when angry/furious!
    if (
      (angerStage === 'angry' || angerStage === 'furious') &&
      distToBuddy < 1.65 &&
      this.counterCooldown <= 0
    ) {
      const baseChance = angerStage === 'furious' ? 0.24 : 0.14;
      const chance = Math.min(0.42, baseChance + Math.max(0, this.hitsInBurst - 1) * 0.04);
      if (Math.random() < chance) {
        this.counterCooldown = 7.0 + Math.random() * 4.5;
        this.callbacks.onCounterPush(cursorX, cursorY);
        this.callbacks.onSound('angry');
        this.callbacks.onDialogue('counterPush', true);
      }
    }
  }

  public onMissedClick(distToBuddy: number): void {
    if (this.isFakeKo || this.missCooldown > 0) return;

    // Laugh at missed clicks near BugBuddy or right after a dodge!
    if (distToBuddy < 2.8 || this.recentDodgeWindow > 0) {
      this.missCooldown = 2.2;
      this.callbacks.onMissLaugh();
      this.callbacks.onSound('laugh');
      this.callbacks.onDialogue('miss', true);
    }
  }

  public onBuddyHit(anger: number, forceTrigger = false): {
    isRepeated: boolean;
    startedFakeKo: boolean;
    wokeFromFakeKo: boolean;
  } {
    this.hitsInBurst += 1;
    this.burstDecayTimer = 2.4;

    if (this.isFakeKo) {
      // Hitting while playing dead wakes it up immediately!
      this.isFakeKo = false;
      this.callbacks.onFakeKoWake();
      return { isRepeated: true, startedFakeKo: false, wokeFromFakeKo: true };
    }

    // Occasional fake knockout after repeated abuse!
    if (
      (anger > 0.42 || this.hitsInBurst >= 4 || forceTrigger) &&
      this.koCooldown <= 0 &&
      Math.random() <
        Math.min(0.38, 0.17 + Math.max(0, this.hitsInBurst - 3) * 0.045 + Math.max(0, anger - 0.5) * 0.2)
    ) {
      this.isFakeKo = true;
      this.fakeKoTimer = 1.9 + Math.random() * 0.9;
      this.koCooldown = 14.0;
      this.callbacks.onFakeKoStart();
      return { isRepeated: this.hitsInBurst >= 3, startedFakeKo: true, wokeFromFakeKo: false };
    }

    return {
      isRepeated: this.hitsInBurst >= 3,
      startedFakeKo: false,
      wokeFromFakeKo: false
    };
  }
}
