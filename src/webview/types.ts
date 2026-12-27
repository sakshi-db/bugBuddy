export type HostToWebviewMessage =
  | { type: 'reset' };

export type WebviewToHostMessage =
  | { type: 'ready' };

export type BuddyExpression =
  | 'smug'
  | 'evilGrin'
  | 'angry'
  | 'furious'
  | 'shocked'
  | 'pain'
  | 'dizzy'
  | 'laughing'
  | 'tongueOut'
  | 'knockedOut';

export type AngerStage =
  | 'normal'
  | 'annoyed'
  | 'angry'
  | 'furious';

export type GrabTarget =
  | 'torso'
  | 'leftArm'
  | 'rightArm'
  | 'leftLeg'
  | 'rightLeg';

export type HitZone =
  | 'head'
  | 'belly'
  | 'leftSide'
  | 'rightSide'
  | 'leftArm'
  | 'rightArm'
  | 'leftLeg'
  | 'rightLeg';

export type DialogueTrigger =
  | 'welcome'
  | 'approach'
  | 'grab'
  | 'idle'
  | 'miss'
  | 'dodge'
  | 'hit'
  | 'heavyHit'
  | 'repeatedHit'
  | 'heavyImpact'
  | 'stretch'
  | 'heavyThrow'
  | 'recover'
  | 'fakeKo'
  | 'fakeKoWake'
  | 'counterPush'
  | 'reset';

export type SoundCategory =
  | 'punch'
  | 'impact'
  | 'hurt'
  | 'stretch'
  | 'squash'
  | 'throw'
  | 'angry'
  | 'laugh'
  | 'dodge'
  | 'dizzy';

export interface ViewportBounds {
  left: number;
  right: number;
  bottom: number;
  top: number;
  width: number;
  height: number;
}
