import type { DialogueTrigger } from './types';

const LINES: Record<DialogueTrigger, readonly string[]> = {
  welcome: [
    'Oh, it’s you. I was having a peaceful little nap.',
    'Welcome back. Try not to make this weird.',
    'Look who came to bother the jelly.'
  ],
  approach: [
    'You’re getting pretty close there.',
    'I see you. What’s the plan?',
    'That look says trouble. I respect the honesty.',
    'Easy. I’m cute, not an invitation.',
    'Get that cursor out of my face.',
    'Get your hands off me. I’m not a fan of germs.',
  ],
  grab: [
    'Hands to yourself. Or at least buy me dinner first.',
    'We’re doing this now? Okay, hold on.',
    'Put me down before I make this awkward.',
    'I had plans, you know. Jelly plans.'
  ],
  idle: [
    'Still here? I was trying to look mysterious.',
    'You can blink, by the way. I’ll wait.',
    'I’m not saying I miss the attention. But where’d you go?',
    'The silence is loud. Just saying.',
    'You’re staring like I owe you money.',
    'I could get used to doing absolutely nothing.',
    'Hello? Your favorite nuisance is right here.',
    'This is a very committed staring contest.'
  ],
  miss: [
    'That one was for the air, huh?',
    'Close. Emotionally, maybe.',
    'You nearly got me. And by nearly, I mean no.',
    'I’m right here. The confidence is impressive, though.',
    'Swing and a miss. I’ll pretend that was on purpose.',
    'Was that a warning shot? I’m terrified.'
  ],
  dodge: [
    'Too slow. I’m a very slippery situation.',
    'Nice try. You almost touched a feeling.',
    'Missed me by a whole jelly.',
    'You saw that, right? Clean getaway.',
    'I’m quicker than I look. And I look pretty quick.',
    'Nope. Catch me on a less athletic day.'
  ],
  hit: [
    'Ow. I was literally just standing here.',
    'Hey! We had a vibe going.',
    'Okay, rude. I’m remembering that.',
    'You could’ve just said you needed attention.',
    'That was uncalled for. Do it again and see what happens.',
    'I’m fine. My pride’s buffering.'
  ],
  heavyHit: [
    'Okay, that one actually hurt.',
    'Whoa. You came in with your whole mood.',
    'That was a lot. I’m gonna need a second.',
    'Okay, point made. You can unclench now.',
    'I saw my entire week flash before my eyes.'
  ],
  repeatedHit: [
    'Again? You’re getting clingy.',
    'Alright, I get it. You have hands.',
    'This is starting to feel personal.',
    'You good? Because I’m getting a little concerned.',
    'At this point, just admit you missed me.',
    'Okay, okay! I’ll stop being adorable. Maybe.'
  ],
  heavyImpact: [
    'Oof. The floor and I need to talk.',
    'That landing was deeply disrespectful.',
    'I’m okay. The ground started it.',
    'Wow. Gravity is so dramatic.',
    'Give me a sec. My jelly’s in the wrong order.'
  ],
  stretch: [
    'I’m not built for this kind of commitment.',
    'A little less enthusiasm, please!',
    'Okay, I’m stretchy. Not a slingshot.',
    'My limbs are filing a complaint.',
    'You know I have to live in this body, right?'
  ],
  heavyThrow: [
    'I said let go, not launch me!',
    'Well, that escalated into flight.',
    'I’m airborne and holding a grudge.',
    'Next time, give me a countdown!',
    'If I land on you, we’re even.'
  ],
  recover: [
    'I’m back. Miss me a little?',
    'All good. I bounce back; it’s kind of my thing.',
    'Okay, I’m over it. Mostly.',
    'See? Still cute. Still judging you.',
    'We’re cool. Don’t make it weird.'
  ],
  fakeKo: [
    '…',
    'Tell my fans I was iconic.',
    'I have become one with the floor.',
    'This is my dramatic exit. Please respect it.'
  ],
  fakeKoWake: [
    'Surprise. You really believed that?',
    'I’m up. You should’ve checked first.',
    'Gotcha. Your guard is terrible.',
    'That nap was fake. The attitude is real.',
    'Back already. Try to keep up.'
  ],
  counterPush: [
    'Personal space, please!',
    'My turn. Scoot.',
    'Hands off, bestie.',
    'I can push back, you know.',
    'That’s enough. Take a tiny step back.'
  ],
  reset: [
    'Fresh start. I’m still keeping score.',
    'Back to the rock. We never speak of that landing.',
    'Reset accepted. Grudge retained.',
    'All clean. Don’t get any ideas.'
  ]
};

export class DialogueManager {
  private readonly bubbleEl: HTMLElement;
  private readonly textEl: HTMLElement;
  private readonly lastIndex = new Map<DialogueTrigger, number>();
  private hideTimer: number | null = null;
  private lastShownAt = 0;
  private readonly minCooldownMs = 1900;

  constructor(bubbleEl: HTMLElement, textEl: HTMLElement) {
    this.bubbleEl = bubbleEl;
    this.textEl = textEl;
  }

  public trigger(kind: DialogueTrigger, force = false): boolean {
    const now = performance.now();
    if (!force && now - this.lastShownAt < this.minCooldownMs) {
      return false;
    }

    const pool = LINES[kind];
    if (!pool || pool.length === 0) return false;

    const prev = this.lastIndex.get(kind) ?? -1;
    let idx = Math.floor(Math.random() * pool.length);
    if (pool.length > 1 && idx === prev) {
      idx = (idx + 1) % pool.length;
    }
    this.lastIndex.set(kind, idx);

    this.textEl.textContent = pool[idx];
    this.bubbleEl.hidden = false;
    this.bubbleEl.classList.remove('bb-bubble-visible');
    void this.bubbleEl.offsetWidth;
    this.bubbleEl.classList.add('bb-bubble-visible');

    this.lastShownAt = now;
    if (this.hideTimer !== null) {
      window.clearTimeout(this.hideTimer);
    }
    this.hideTimer = window.setTimeout(() => {
      this.hide();
    }, 3100);

    return true;
  }

  public hide(): void {
    this.bubbleEl.classList.remove('bb-bubble-visible');
    if (this.hideTimer !== null) {
      window.clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    window.setTimeout(() => {
      if (!this.bubbleEl.classList.contains('bb-bubble-visible')) {
        this.bubbleEl.hidden = true;
      }
    }, 180);
  }

  public dispose(): void {
    if (this.hideTimer !== null) {
      window.clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  }
}
