import * as THREE from 'three';
import { BugBuddyAI } from './ai';
import { BugBuddyCharacter } from './character';
import { DialogueManager } from './dialogue';
import { BugBuddyPhysics } from './physics';
import { BugBuddyScene } from './scene';
import { SoundEngine } from './sound';
import type { GrabTarget, HostToWebviewMessage } from './types';

interface VsCodeApi {
  postMessage(msg: unknown): void;
  getState(): Partial<PersistedState> | undefined;
  setState(state: PersistedState): void;
}

interface PersistedState {
  soundEnabled: boolean;
  volume: number;
  hintDismissed: boolean;
}

declare function acquireVsCodeApi(): VsCodeApi;

async function bootstrap(): Promise<void> {
  const rootEl = document.getElementById('app');
  const canvas = document.getElementById('scene-canvas') as HTMLCanvasElement | null;
  const angerDot = document.getElementById('anger-dot');
  const soundBtn = document.getElementById('sound-toggle') as HTMLButtonElement | null;
  const volumeSlider = document.getElementById('volume-slider') as HTMLInputElement | null;
  const inspectBtn = document.getElementById('inspect-btn') as HTMLButtonElement | null;
  const resetBtn = document.getElementById('reset-btn') as HTMLButtonElement | null;
  const bubbleEl = document.getElementById('speech-bubble');
  const speechTextEl = document.getElementById('speech-text');
  const hintEl = document.getElementById('hint-pill');
  const fallbackEl = document.getElementById('fallback-msg');

  if (!rootEl || !canvas || !soundBtn || !volumeSlider || !inspectBtn || !resetBtn || !bubbleEl || !speechTextEl || !hintEl) {
    return;
  }

  const vscode = typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : null;
  const saved = vscode?.getState();
  const state: PersistedState = {
    soundEnabled: saved?.soundEnabled ?? true,
    volume: saved?.volume ?? 0.75,
    hintDismissed: saved?.hintDismissed ?? false
  };

  if (state.hintDismissed) {
    hintEl.classList.add('bb-hint-hidden');
  }

  const audioBaseUrl = rootEl.dataset.audioBase ?? '';
  const sound = new SoundEngine(audioBaseUrl, state.soundEnabled, state.volume);
  soundBtn.setAttribute('aria-pressed', String(state.soundEnabled));
  volumeSlider.value = String(Math.round(state.volume * 100));

  let sceneMgr: BugBuddyScene;
  try {
    sceneMgr = new BugBuddyScene(canvas);
  } catch {
    if (fallbackEl) fallbackEl.hidden = false;
    return;
  }

  const character = new BugBuddyCharacter();
  const restPos = sceneMgr.getBuddyRestPosition();
  character.root.position.copy(restPos);
  sceneMgr.scene.add(character.root);

  const dialogue = new DialogueManager(bubbleEl, speechTextEl);
  let physics: BugBuddyPhysics;

  const ai = new BugBuddyAI({
    onDodge: (awayX, awayY) => {
      physics.performDodge(awayX, awayY);
    },
    onCounterPush: (cx, cy) => {
      physics.performCounterPush(cx, cy);
      sceneMgr.addCameraShake(0.08);
    },
    onFakeKoStart: () => {
      physics.startFakeKo();
      dialogue.trigger('fakeKo', true);
      sound.play('dizzy', 0.9);
    },
    onFakeKoWake: () => {
      physics.wakeFromFakeKo();
      sound.play('laugh');
      dialogue.trigger('fakeKoWake', true);
    },
    onMissLaugh: () => {
      physics.laughAtMiss();
    },
    onDialogue: (trigger, force) => {
      dialogue.trigger(trigger, force);
    },
    onSound: (cat) => {
      sound.play(cat);
    }
  });

  physics = await BugBuddyPhysics.create(
    character,
    sceneMgr.getBounds(),
    sceneMgr.getRockInfo(),
    restPos,
    {
      onBounce: (impactStrength, isHeavy) => {
        if (isHeavy) {
          sound.play('impact', Math.min(1.1, impactStrength / 12));
          sound.play('dizzy', 0.65);
          sceneMgr.addCameraShake(Math.min(0.22, impactStrength / 60));
          dialogue.trigger('heavyImpact');
        } else {
          sound.play('squash', Math.min(0.9, impactStrength / 9));
        }
      },
      onHeavyThrow: () => {
        sound.play('throw', 0.95);
        dialogue.trigger('heavyThrow', true);
      },
      onStretch: () => {
        sound.play('stretch', 0.85);
        dialogue.trigger('stretch');
      }
    }
  );

  // Reusable pointer & projection objects.
  const raycaster = new THREE.Raycaster();
  const hitNormalMatrix = new THREE.Matrix3();
  const pointerNdc = new THREE.Vector2();
  const playPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  const pointerWorld = new THREE.Vector3();
  const prevPointerWorld = new THREE.Vector3();
  const buddyPos = new THREE.Vector3();
  const projected = new THREE.Vector3();

  let isGrabbing = false;
  let isOrbiting = false;
  let inspectMode = false;
  let activePointerId: number | null = null;
  let downClientX = 0;
  let downClientY = 0;
  let lastOrbitX = 0;
  let lastOrbitY = 0;
  let downTime = 0;
  let lastMoveTime = performance.now();
  let movedBeyondTap = false;
  let pendingHitPoint = new THREE.Vector3();
  let pendingHitNormal: THREE.Vector3 | null = null;
  let pendingHitTarget: GrabTarget = 'torso';
  let lastInteractionAt = performance.now();
  let nextIdleQuipAt = performance.now() + 8500 + Math.random() * 5500;
  let recoverCheckTimer = 0;
  let wasAngry = false;

  const dismissHint = (): void => {
    if (!state.hintDismissed) {
      state.hintDismissed = true;
      hintEl.classList.add('bb-hint-hidden');
      vscode?.setState(state);
    }
  };

  const clientToWorld = (clientX: number, clientY: number, out: THREE.Vector3): boolean => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointerNdc, sceneMgr.camera);
    return raycaster.ray.intersectPlane(playPlane, out) !== null;
  };

  const raycastCharacter = (
    clientX: number,
    clientY: number
  ): { target: GrabTarget; point: THREE.Vector3; normal: THREE.Vector3 | null } | null => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointerNdc, sceneMgr.camera);
    character.root.updateMatrixWorld(true);
    const hits = raycaster.intersectObjects(character.getInteractableMeshes(), false);
    if (hits.length === 0) return null;
    const hit = hits[0];
    const target = (hit.object.userData.grabTarget as GrabTarget | undefined) ?? 'torso';
    const normal = hit.face
      ? hit.face.normal
          .clone()
          .applyMatrix3(hitNormalMatrix.getNormalMatrix(hit.object.matrixWorld))
          .normalize()
      : null;
    return { target, point: hit.point, normal };
  };

  const onContextMenu = (ev: MouseEvent): void => {
    ev.preventDefault();
  };

  const onPointerDown = (ev: PointerEvent): void => {
    // Ensure audio assets preload cleanly on first user gesture.
    void sound.preload();
    lastInteractionAt = performance.now();

    // Right-click drag or Inspect Mode always orbits the camera smoothly.
    if (ev.button === 2 || ev.button === 1 || (ev.button === 0 && (inspectMode || ev.altKey))) {
      isOrbiting = true;
      activePointerId = ev.pointerId;
      lastOrbitX = ev.clientX;
      lastOrbitY = ev.clientY;
      canvas.setPointerCapture(ev.pointerId);
      canvas.style.cursor = 'grabbing';
      dismissHint();
      return;
    }

    if (ev.button !== 0) return;

    const hit = raycastCharacter(ev.clientX, ev.clientY);
    if (!hit) {
      // Quick click on empty background near BugBuddy = missed attack!
      if (clientToWorld(ev.clientX, ev.clientY, pointerWorld)) {
        physics.getPosition(buddyPos);
        const dist = pointerWorld.distanceTo(buddyPos);
        ai.onMissedClick(dist);
      }
      return;
    }

    dismissHint();
    if (!clientToWorld(ev.clientX, ev.clientY, pointerWorld)) return;

    isGrabbing = true;
    activePointerId = ev.pointerId;
    downClientX = ev.clientX;
    downClientY = ev.clientY;
    downTime = performance.now();
    lastMoveTime = downTime;
    movedBeyondTap = false;
    pendingHitPoint.copy(hit.point);
    pendingHitNormal = hit.normal;
    pendingHitTarget = hit.target;

    canvas.setPointerCapture(ev.pointerId);
    canvas.style.cursor = 'grabbing';

    physics.startGrab(hit.target, hit.point, pointerWorld);
    sound.play('squash', 0.55);
  };

  const onPointerMove = (ev: PointerEvent): void => {
    const now = performance.now();
    const moveDt = Math.max(0.004, Math.min(0.05, (now - lastMoveTime) / 1000));
    lastMoveTime = now;

    if (isOrbiting && ev.pointerId === activePointerId) {
      sceneMgr.orbitBy(ev.clientX - lastOrbitX, ev.clientY - lastOrbitY);
      lastOrbitX = ev.clientX;
      lastOrbitY = ev.clientY;
      return;
    }

    if (clientToWorld(ev.clientX, ev.clientY, pointerWorld)) {
      physics.getPosition(buddyPos);
      character.setLookTarget(
        (pointerWorld.x - buddyPos.x) * 0.45,
        (pointerWorld.y - buddyPos.y) * 0.45
      );

      if (!isGrabbing) {
        const ptrSpeed = pointerWorld.distanceTo(prevPointerWorld) / moveDt;
        const distToBuddy = pointerWorld.distanceTo(buddyPos);
        ai.onPointerApproach(
          distToBuddy,
          ptrSpeed,
          pointerWorld.x,
          pointerWorld.y,
          buddyPos.x,
          buddyPos.y,
          false,
          character.getAngerStage()
        );
      }
      prevPointerWorld.copy(pointerWorld);
    }

    if (!isGrabbing || ev.pointerId !== activePointerId) {
      if (inspectMode) {
        canvas.style.cursor = 'move';
      } else {
        canvas.style.cursor = raycastCharacter(ev.clientX, ev.clientY) ? 'grab' : 'default';
      }
      return;
    }

    lastInteractionAt = now;
    const distPx = Math.hypot(ev.clientX - downClientX, ev.clientY - downClientY);
    if (distPx > 7) movedBeyondTap = true;

    if (clientToWorld(ev.clientX, ev.clientY, pointerWorld)) {
      physics.moveGrab(pointerWorld, moveDt);
    }
  };

  const onPointerUpOrCancel = (ev: PointerEvent): void => {
    if (ev.pointerId !== activePointerId) return;

    if (isOrbiting) {
      isOrbiting = false;
      activePointerId = null;
      if (canvas.hasPointerCapture(ev.pointerId)) canvas.releasePointerCapture(ev.pointerId);
      canvas.style.cursor = inspectMode ? 'move' : 'default';
      return;
    }

    if (!isGrabbing) return;
    isGrabbing = false;
    activePointerId = null;
    if (canvas.hasPointerCapture(ev.pointerId)) canvas.releasePointerCapture(ev.pointerId);
    canvas.style.cursor = raycastCharacter(ev.clientX, ev.clientY) ? 'grab' : 'default';

    const elapsedMs = performance.now() - downTime;
    const { wasStretched, wasThrown } = physics.endGrab();

    // Quick click/tap without dragging = punch / strike!
    if (!movedBeyondTap && elapsedMs < 260) {
      const dx = (ev.clientX - downClientX) * 0.05;
      const dy = (downClientY - ev.clientY) * 0.05;
      const zone = physics.applyHitReaction(
        pendingHitTarget,
        pendingHitPoint,
        dx,
        dy,
        pendingHitNormal
      );
      const { isRepeated, startedFakeKo, wokeFromFakeKo } = ai.onBuddyHit(character.getAnger());

      sound.play('punch', zone === 'head' ? 1.05 : 0.92);
      if (Math.random() < 0.65 || isRepeated) {
        sound.play('hurt', 0.85);
      }
      sceneMgr.addCameraShake(zone === 'head' ? 0.12 : 0.075);

      if (!startedFakeKo && !wokeFromFakeKo) {
        if (character.getAngerStage() === 'furious') {
          dialogue.trigger('repeatedHit');
        } else if (isRepeated) {
          dialogue.trigger('repeatedHit');
        } else if (zone === 'head') {
          dialogue.trigger('heavyHit');
        } else {
          dialogue.trigger('hit');
        }
      }
    } else if (wasStretched && !wasThrown) {
      sound.play('squash', 0.7);
    } else if (movedBeyondTap && !wasThrown) {
      dialogue.trigger('grab');
    }

    lastInteractionAt = performance.now();
  };

  canvas.addEventListener('contextmenu', onContextMenu);
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUpOrCancel);
  canvas.addEventListener('pointercancel', onPointerUpOrCancel);

  const onSoundToggle = (): void => {
    void sound.preload();
    const next = !sound.isEnabled();
    sound.setEnabled(next);
    state.soundEnabled = next;
    soundBtn.setAttribute('aria-pressed', String(next));
    vscode?.setState(state);
    if (next) sound.play('dodge', 0.55);
  };

  const onVolumeChange = (): void => {
    void sound.preload();
    const vol = Number(volumeSlider.value) / 100;
    sound.setVolume(vol);
    state.volume = vol;
    if (vol > 0 && !sound.isEnabled()) {
      sound.setEnabled(true);
      state.soundEnabled = true;
      soundBtn.setAttribute('aria-pressed', 'true');
    }
    vscode?.setState(state);
  };

  const onInspectToggle = (): void => {
    inspectMode = !inspectMode;
    inspectBtn.setAttribute('aria-pressed', String(inspectMode));
    canvas.style.cursor = inspectMode ? 'move' : 'default';
    if (!inspectMode && sceneMgr.isOrbited()) {
      sceneMgr.resetCameraOrbit();
    }
  };

  const doReset = (): void => {
    if (activePointerId !== null && canvas.hasPointerCapture(activePointerId)) {
      canvas.releasePointerCapture(activePointerId);
    }
    isGrabbing = false;
    isOrbiting = false;
    activePointerId = null;
    movedBeyondTap = false;
    pendingHitNormal = null;
    recoverCheckTimer = 0;
    wasAngry = false;

    dismissHint();
    ai.reset();
    sceneMgr.resetCameraOrbit();
    sceneMgr.clearCameraShake();
    inspectMode = false;
    inspectBtn.setAttribute('aria-pressed', 'false');
    physics.resetToRock(sceneMgr.getBuddyRestPosition());
    sound.play('dodge', 0.7);
    dialogue.trigger('reset', true);
    const now = performance.now();
    lastInteractionAt = now;
    nextIdleQuipAt = now + 8500 + Math.random() * 5500;
  };

  soundBtn.addEventListener('click', onSoundToggle);
  volumeSlider.addEventListener('input', onVolumeChange);
  inspectBtn.addEventListener('click', onInspectToggle);
  resetBtn.addEventListener('click', doReset);

  const onHostMessage = (event: MessageEvent<HostToWebviewMessage>): void => {
    if (event.data?.type === 'reset') doReset();
  };
  window.addEventListener('message', onHostMessage);

  const handleResize = (): void => {
    const w = rootEl.clientWidth;
    const h = rootEl.clientHeight;
    if (w <= 0 || h <= 0) return;
    sceneMgr.resize(w, h);
    physics.updateEnvironmentBounds(sceneMgr.getBounds(), sceneMgr.getRockInfo());
  };

  const resizeObserver = new ResizeObserver(() => handleResize());
  resizeObserver.observe(rootEl);

  const updateSpeechBubbleAnchor = (): void => {
    if (bubbleEl.hidden) return;
    const w = rootEl.clientWidth;
    const h = rootEl.clientHeight;
    if (w <= 0 || h <= 0) return;

    physics.getPosition(buddyPos);
    projected.set(buddyPos.x, buddyPos.y + 1.08, buddyPos.z);
    projected.project(sceneMgr.camera);

    const screenX = (projected.x * 0.5 + 0.5) * w;
    const screenY = (-projected.y * 0.5 + 0.5) * h;

    const halfBubbleW = Math.min(122, (w - 24) * 0.5);
    const clampedX = THREE.MathUtils.clamp(screenX, halfBubbleW + 12, w - halfBubbleW - 12);
    const clampedY = THREE.MathUtils.clamp(screenY, 86, h - 18);

    bubbleEl.style.left = `${clampedX.toFixed(1)}px`;
    bubbleEl.style.top = `${clampedY.toFixed(1)}px`;
  };

  const welcomeTimer = window.setTimeout(() => {
    character.setExpression('smug');
    dialogue.trigger('welcome', true);
  }, 800);

  let rafId = 0;
  let lastFrameTime = performance.now();

  const animate = (now: number): void => {
    rafId = window.requestAnimationFrame(animate);
    const dt = Math.min((now - lastFrameTime) / 1000, 0.05);
    lastFrameTime = now;

    ai.update(dt);
    physics.step(dt);
    physics.getPosition(buddyPos);
    sceneMgr.update(dt, buddyPos);

    if (angerDot) {
      const hex = character.getCurrentColorHex();
      angerDot.style.backgroundColor = hex;
      angerDot.style.boxShadow = `0 0 8px ${hex}99`;
    }

    // Track recovery line after calming down from anger.
    const anger = character.getAnger();
    if (anger > 0.5) wasAngry = true;
    if (wasAngry && anger < 0.14) {
      recoverCheckTimer += dt;
      if (recoverCheckTimer > 0.4) {
        wasAngry = false;
        recoverCheckTimer = 0;
        character.setExpression('evilGrin', 1.8);
        dialogue.trigger('recover', true);
      }
    }

    updateSpeechBubbleAnchor();
    sceneMgr.render();

    if (!isGrabbing && !ai.isPlayingDead() && now - lastInteractionAt > 7800 && now > nextIdleQuipAt) {
      nextIdleQuipAt = now + 10500 + Math.random() * 8000;
      character.setExpression(Math.random() < 0.5 ? 'smug' : 'evilGrin', 2.4);
      dialogue.trigger('idle');
    }
  };

  rafId = window.requestAnimationFrame(animate);
  vscode?.postMessage({ type: 'ready' });

  const cleanup = (): void => {
    window.cancelAnimationFrame(rafId);
    window.clearTimeout(welcomeTimer);
    resizeObserver.disconnect();
    canvas.removeEventListener('contextmenu', onContextMenu);
    canvas.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointerup', onPointerUpOrCancel);
    canvas.removeEventListener('pointercancel', onPointerUpOrCancel);
    soundBtn.removeEventListener('click', onSoundToggle);
    volumeSlider.removeEventListener('input', onVolumeChange);
    inspectBtn.removeEventListener('click', onInspectToggle);
    resetBtn.removeEventListener('click', doReset);
    window.removeEventListener('message', onHostMessage);
    dialogue.dispose();
    sound.dispose();
    physics.dispose();
    sceneMgr.dispose();
  };

  window.addEventListener('pagehide', cleanup, { once: true });
}

void bootstrap();
