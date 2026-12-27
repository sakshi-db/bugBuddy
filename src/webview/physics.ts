import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import {
  BugBuddyCharacter,
  computeDeformedSocket,
  lerpMidpoint
} from './character';
import type { FloatingRock } from './scene';
import type { GrabTarget, HitZone, ViewportBounds } from './types';

interface LimbSpringState {
  target: 'leftArm' | 'rightArm' | 'leftLeg' | 'rightLeg' | 'leftAntenna' | 'rightAntenna';
  socketBase: THREE.Vector3;
  restOffset: THREE.Vector3;
  worldPos: THREE.Vector3;
  worldVel: THREE.Vector3;
  stiffness: number;
  damping: number;
  gravity: number;
  restLength: number;
  maxStretch: number;
  elbowBias: THREE.Vector3;
}

export interface PhysicsCallbacks {
  onBounce: (impactStrength: number, isHeavy: boolean) => void;
  onHeavyThrow: () => void;
  onStretch: () => void;
}

interface CollisionImpact {
  strength: number;
  localPoint: THREE.Vector3 | null;
  localNormal: THREE.Vector3;
}

// Reusable scratch objects.
const _torsoPos = new THREE.Vector3();
const _torsoQuat = new THREE.Quaternion();
const _invQuat = new THREE.Quaternion();
const _torsoVel = new THREE.Vector3();
const _desiredTip = new THREE.Vector3();
const _socketWorld = new THREE.Vector3();
const _socketLocal = new THREE.Vector3();
const _tipLocal = new THREE.Vector3();
const _midLocal = new THREE.Vector3();
const _pullWorld = new THREE.Vector3();
const _pullLocal = new THREE.Vector3();
const _anchorLocal = new THREE.Vector3();
const _force = new THREE.Vector3();
const _uprightTarget = new THREE.Vector3(0, 1, 0);
const _bodyUp = new THREE.Vector3();
const _torqueAxis = new THREE.Vector3();
const _bodyForward = new THREE.Vector3();
const _contactColliderPosition = new THREE.Vector3();
const _contactColliderRotation = new THREE.Quaternion();
const _contactPoint = new THREE.Vector3();
const _contactNormal = new THREE.Vector3();

export class BugBuddyPhysics {
  private world!: RAPIER.World;
  private eventQueue!: RAPIER.EventQueue;
  private body!: RAPIER.RigidBody;
  private bodyCollider!: RAPIER.Collider;
  private boundaryBodies: RAPIER.RigidBody[] = [];
  private rockBody!: RAPIER.RigidBody;

  private readonly character: BugBuddyCharacter;
  private readonly callbacks: PhysicsCallbacks;
  private bounds: ViewportBounds;
  private rock: FloatingRock;

  private readonly limbs: LimbSpringState[] = [];
  private readonly handledContactPairs = new Set<number>();

  private activeGrab: GrabTarget | null = null;
  private readonly grabTargetWorld = new THREE.Vector3();
  private readonly grabLocalAnchor = new THREE.Vector3(0, 0, 0.3);
  private readonly pointerVelocity = new THREE.Vector3();
  private readonly lastPointerWorld = new THREE.Vector3();
  private stretchNotified = false;
  private playingDead = false;
  private idleFidgetTimer = 2.6;
  private elapsed = 0;

  private constructor(
    character: BugBuddyCharacter,
    bounds: ViewportBounds,
    rock: FloatingRock,
    callbacks: PhysicsCallbacks
  ) {
    this.character = character;
    this.bounds = { ...bounds };
    this.rock = rock;
    this.callbacks = callbacks;
  }

  public static async create(
    character: BugBuddyCharacter,
    bounds: ViewportBounds,
    rock: FloatingRock,
    restPos: THREE.Vector3,
    callbacks: PhysicsCallbacks
  ): Promise<BugBuddyPhysics> {
    await RAPIER.init();
    const instance = new BugBuddyPhysics(character, bounds, rock, callbacks);
    instance.initWorld(restPos);
    return instance;
  }

  private initWorld(restPos: THREE.Vector3): void {
    this.world = new RAPIER.World({ x: 0, y: -12.5, z: 0 });
    this.eventQueue = new RAPIER.EventQueue(true);

    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(restPos.x, restPos.y, restPos.z)
      .setLinearDamping(0.58)
      .setAngularDamping(2.2)
      .setCcdEnabled(true);
    this.body = this.world.createRigidBody(bodyDesc);

    const colliderDesc = RAPIER.ColliderDesc.ball(0.64)
      .setRestitution(0.66)
      .setFriction(0.38)
      .setDensity(1.3)
      .setActiveEvents(
        RAPIER.ActiveEvents.COLLISION_EVENTS | RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS
      )
      .setContactForceEventThreshold(30);
    this.bodyCollider = this.world.createCollider(colliderDesc, this.body);

    const rockDesc = RAPIER.RigidBodyDesc.fixed().setTranslation(
      this.rock.colliderCenter.x,
      this.rock.colliderCenter.y,
      this.rock.colliderCenter.z
    );
    this.rockBody = this.world.createRigidBody(rockDesc);
    const rockCollider = RAPIER.ColliderDesc.cuboid(
      this.rock.halfExtents.x,
      this.rock.halfExtents.y,
      this.rock.halfExtents.z
    )
      .setRestitution(0.45)
      .setFriction(0.75);
    this.world.createCollider(rockCollider, this.rockBody);

    this.rebuildBoundaryWalls();
    this.initLimbSprings(restPos);
    this.syncCharacterTransform();
  }

  private initLimbSprings(restPos: THREE.Vector3): void {
    this.limbs.length = 0;

    const specs: Array<{
      target: LimbSpringState['target'];
      socket: [number, number, number];
      rest: [number, number, number];
      stiffness: number;
      damping: number;
      gravity: number;
      maxStretch: number;
      elbow: [number, number, number];
    }> = [
      {
        target: 'leftArm',
        socket: [-0.51, 0.08, 0.04],
        rest: [-0.96, -0.54, 0.14],
        stiffness: 108,
        damping: 8.2,
        gravity: -6.8,
        maxStretch: 2.55,
        elbow: [-0.2, -0.06, 0.11]
      },
      {
        target: 'rightArm',
        socket: [0.51, 0.08, 0.04],
        rest: [0.96, -0.54, 0.14],
        stiffness: 108,
        damping: 8.2,
        gravity: -6.8,
        maxStretch: 2.55,
        elbow: [0.2, -0.06, 0.11]
      },
      {
        target: 'leftLeg',
        socket: [-0.23, -0.52, 0.02],
        rest: [-0.31, -1.04, 0.08],
        stiffness: 132,
        damping: 9.5,
        gravity: -7.8,
        maxStretch: 2.0,
        elbow: [-0.05, 0.02, 0.12]
      },
      {
        target: 'rightLeg',
        socket: [0.23, -0.52, 0.02],
        rest: [0.31, -1.04, 0.08],
        stiffness: 132,
        damping: 9.5,
        gravity: -7.8,
        maxStretch: 2.0,
        elbow: [0.05, 0.02, 0.12]
      },
      {
        target: 'leftAntenna',
        socket: [-0.22, 0.59, 0.02],
        rest: [-0.38, 1.0, 0.04],
        stiffness: 185,
        damping: 10.2,
        gravity: -2.0,
        maxStretch: 0.96,
        elbow: [-0.05, 0.07, 0.03]
      },
      {
        target: 'rightAntenna',
        socket: [0.22, 0.59, 0.02],
        rest: [0.38, 1.0, 0.04],
        stiffness: 185,
        damping: 10.2,
        gravity: -2.0,
        maxStretch: 0.96,
        elbow: [0.05, 0.07, 0.03]
      }
    ];

    for (const s of specs) {
      const socketBase = new THREE.Vector3(...s.socket);
      const restOffset = new THREE.Vector3(...s.rest);
      const worldPos = restPos.clone().add(restOffset);
      this.limbs.push({
        target: s.target,
        socketBase,
        restOffset,
        worldPos,
        worldVel: new THREE.Vector3(),
        stiffness: s.stiffness,
        damping: s.damping,
        gravity: s.gravity,
        restLength: socketBase.distanceTo(restOffset),
        maxStretch: s.maxStretch,
        elbowBias: new THREE.Vector3(...s.elbow)
      });
    }
  }

  private rebuildBoundaryWalls(): void {
    for (const wb of this.boundaryBodies) {
      this.world.removeRigidBody(wb);
    }
    this.boundaryBodies = [];
    this.handledContactPairs.clear();

    const pad = 0.14;
    const thickness = 1.0;
    const halfT = thickness * 0.5;
    const w = this.bounds.width + 4;
    const h = this.bounds.height + 4;
    const centerX = (this.bounds.left + this.bounds.right) * 0.5;
    const centerY = (this.bounds.bottom + this.bounds.top) * 0.5;

    const wallDefs: Array<{ pos: [number, number, number]; half: [number, number, number] }> = [
      { pos: [this.bounds.left + pad - halfT, centerY, 0], half: [halfT, h, 3] },
      { pos: [this.bounds.right - pad + halfT, centerY, 0], half: [halfT, h, 3] },
      { pos: [centerX, this.bounds.bottom + pad - halfT, 0], half: [w, halfT, 3] },
      { pos: [centerX, this.bounds.top - pad + halfT, 0], half: [w, halfT, 3] },
      { pos: [centerX, centerY, 1.55 + halfT], half: [w, h, halfT] },
      { pos: [centerX, centerY, -1.55 - halfT], half: [w, h, halfT] }
    ];

    for (const wd of wallDefs) {
      const rb = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(wd.pos[0], wd.pos[1], wd.pos[2])
      );
      const col = RAPIER.ColliderDesc.cuboid(wd.half[0], wd.half[1], wd.half[2])
        .setRestitution(0.66)
        .setFriction(0.32);
      this.world.createCollider(col, rb);
      this.boundaryBodies.push(rb);
    }
  }

  public updateEnvironmentBounds(bounds: ViewportBounds, rock: FloatingRock): void {
    this.bounds = { ...bounds };
    this.rock = rock;
    this.rockBody.setTranslation(
      { x: rock.colliderCenter.x, y: rock.colliderCenter.y, z: rock.colliderCenter.z },
      true
    );
    this.rebuildBoundaryWalls();
    this.clampInsideBounds();
  }

  private clampInsideBounds(): void {
    const t = this.body.translation();
    const minX = this.bounds.left + 0.72;
    const maxX = this.bounds.right - 0.72;
    const minY = this.bounds.bottom + 0.72;
    const maxY = this.bounds.top - 0.72;
    const cx = THREE.MathUtils.clamp(t.x, minX, maxX);
    const cy = THREE.MathUtils.clamp(t.y, minY, maxY);
    const cz = THREE.MathUtils.clamp(t.z, -1.0, 1.0);
    if (cx !== t.x || cy !== t.y || cz !== t.z) {
      this.body.setTranslation({ x: cx, y: cy, z: cz }, true);
    }
  }

  private getCollisionGeometry(
    otherColliderHandle: number,
    forceDirection: THREE.Vector3
  ): Pick<CollisionImpact, 'localPoint' | 'localNormal'> {
    const position = this.body.translation();
    const rotation = this.body.rotation();
    _torsoPos.set(position.x, position.y, position.z);
    _torsoQuat.set(rotation.x, rotation.y, rotation.z, rotation.w);
    _invQuat.copy(_torsoQuat).invert();

    const colliderPosition = this.bodyCollider.translation();
    const colliderRotation = this.bodyCollider.rotation();
    _contactColliderPosition.set(colliderPosition.x, colliderPosition.y, colliderPosition.z);
    _contactColliderRotation.set(
      colliderRotation.x,
      colliderRotation.y,
      colliderRotation.z,
      colliderRotation.w
    );

    const fallbackNormal = _contactNormal
      .copy(forceDirection)
      .negate()
      .applyQuaternion(_invQuat)
      .normalize()
      .clone();
    let localPoint: THREE.Vector3 | null = null;
    let localNormal = fallbackNormal;
    let strongestContactImpulse = -1;

    const otherCollider = this.world.getCollider(otherColliderHandle);
    this.world.contactPair(this.bodyCollider, otherCollider, (manifold, flipped) => {
      const normal = manifold.normal();
      for (let i = 0; i < manifold.numContacts(); i++) {
        const point = flipped
          ? manifold.localContactPoint2(i)
          : manifold.localContactPoint1(i);
        if (!point) continue;

        const impulse = manifold.contactImpulse(i);
        if (localPoint && impulse <= strongestContactImpulse) continue;
        strongestContactImpulse = impulse;

        _contactPoint
          .set(point.x, point.y, point.z)
          .applyQuaternion(_contactColliderRotation)
          .add(_contactColliderPosition)
          .sub(_torsoPos)
          .applyQuaternion(_invQuat);
        localPoint = _contactPoint.clone();

        _contactNormal
          .set(normal.x, normal.y, normal.z)
          .multiplyScalar(flipped ? -1 : 1)
          .applyQuaternion(_invQuat)
          .normalize();
        localNormal = _contactNormal.clone();
      }
    });

    return {
      localPoint,
      localNormal
    };
  }

  private detectCollisionImpact(dt: number): CollisionImpact | null {
    this.eventQueue.drainCollisionEvents((handle1, handle2) => {
      const otherHandle =
        handle1 === this.bodyCollider.handle
          ? handle2
          : handle2 === this.bodyCollider.handle
            ? handle1
            : null;
      if (otherHandle !== null) {
        this.handledContactPairs.delete(otherHandle);
      }
    });

    let strongestImpact: CollisionImpact | null = null;
    const mass = Math.max(this.body.mass(), 0.0001);
    this.eventQueue.drainContactForceEvents((event) => {
      const handle1 = event.collider1();
      const handle2 = event.collider2();
      const bodyIsFirst = handle1 === this.bodyCollider.handle;
      if (!bodyIsFirst && handle2 !== this.bodyCollider.handle) return;

      const otherHandle = bodyIsFirst ? handle2 : handle1;
      if (this.handledContactPairs.has(otherHandle)) return;

      const impactStrength = (event.totalForceMagnitude() * dt) / mass;
      if (impactStrength <= 3.2) return;
      this.handledContactPairs.add(otherHandle);

      const forceDirection = event.maxForceDirection();
      _contactNormal
        .set(forceDirection.x, forceDirection.y, forceDirection.z)
        .multiplyScalar(bodyIsFirst ? -1 : 1);
      const geometry = this.getCollisionGeometry(otherHandle, _contactNormal);

      if (!strongestImpact || impactStrength > strongestImpact.strength) {
        strongestImpact = {
          strength: impactStrength,
          localPoint: geometry.localPoint,
          localNormal: geometry.localNormal
        };
      }
    });

    return strongestImpact;
  }

  public dispose(): void {
    this.eventQueue.free();
  }

  public classifyHitZone(target: GrabTarget, worldHitPoint: THREE.Vector3): {
    zone: HitZone;
    localHit: THREE.Vector3;
  } {
    const t = this.body.translation();
    const r = this.body.rotation();
    _torsoPos.set(t.x, t.y, t.z);
    _torsoQuat.set(r.x, r.y, r.z, r.w);
    _invQuat.copy(_torsoQuat).invert();

    const localHit = worldHitPoint.clone().sub(_torsoPos).applyQuaternion(_invQuat);
    if (target !== 'torso') {
      return { zone: target, localHit };
    }
    if (localHit.y > 0.24) return { zone: 'head', localHit };
    if (localHit.x < -0.24) return { zone: 'leftSide', localHit };
    if (localHit.x > 0.24) return { zone: 'rightSide', localHit };
    return { zone: 'belly', localHit };
  }

  public startGrab(target: GrabTarget, worldHitPoint: THREE.Vector3, pointerWorld: THREE.Vector3): void {
    this.activeGrab = target;
    this.playingDead = false;
    this.stretchNotified = false;
    this.grabTargetWorld.copy(pointerWorld);
    this.lastPointerWorld.copy(pointerWorld);
    this.pointerVelocity.set(0, 0, 0);

    const t = this.body.translation();
    const r = this.body.rotation();
    _torsoPos.set(t.x, t.y, t.z);
    _torsoQuat.set(r.x, r.y, r.z, r.w);
    _invQuat.copy(_torsoQuat).invert();

    this.grabLocalAnchor.copy(worldHitPoint).sub(_torsoPos).applyQuaternion(_invQuat);
    if (this.grabLocalAnchor.lengthSq() > 0.42) {
      this.grabLocalAnchor.normalize().multiplyScalar(0.58);
    }

    this.body.wakeUp();
    this.character.setExpression('shocked');
    this.character.applySquashImpulse(1.0, -0.8, 0.5, 0.05);
  }

  public moveGrab(pointerWorld: THREE.Vector3, dt: number): void {
    if (!this.activeGrab) return;

    const safeDt = Math.max(dt, 0.004);
    const vx = THREE.MathUtils.clamp((pointerWorld.x - this.lastPointerWorld.x) / safeDt, -28, 28);
    const vy = THREE.MathUtils.clamp((pointerWorld.y - this.lastPointerWorld.y) / safeDt, -28, 28);
    this.pointerVelocity.lerp(_pullWorld.set(vx, vy, 0), 0.48);
    this.lastPointerWorld.copy(pointerWorld);

    this.grabTargetWorld.set(
      THREE.MathUtils.clamp(pointerWorld.x, this.bounds.left + 0.35, this.bounds.right - 0.35),
      THREE.MathUtils.clamp(pointerWorld.y, this.bounds.bottom + 0.35, this.bounds.top - 0.35),
      0
    );
  }

  public endGrab(): { wasStretched: boolean; wasThrown: boolean } {
    if (!this.activeGrab) {
      return { wasStretched: false, wasThrown: false };
    }

    const wasStretched = this.stretchNotified;
    const wasTorso = this.activeGrab === 'torso';
    this.activeGrab = null;
    this.character.clearPullDeformation();

    const throwScale = wasTorso ? 0.92 : 0.48;
    const vx = THREE.MathUtils.clamp(this.pointerVelocity.x * throwScale, -22, 22);
    const vy = THREE.MathUtils.clamp(this.pointerVelocity.y * throwScale, -22, 22);
    const speed = Math.hypot(vx, vy);
    let wasThrown = false;

    if (speed > 2.4) {
      wasThrown = true;
      this.body.setLinvel({ x: vx, y: vy, z: 0 }, true);
      this.body.setAngvel({ x: vy * 0.28, y: -vx * 0.22, z: -vx * 0.4 }, true);
      if (speed > 10.5) {
        this.character.setExpression('shocked', 0.95);
        this.callbacks.onHeavyThrow();
      } else {
        this.character.setExpression(this.character.getAnger() > 0.45 ? 'angry' : 'smug');
      }
    } else {
      this.character.setExpression(this.character.getAnger() > 0.45 ? 'angry' : 'smug');
    }

    if (wasStretched) {
      this.character.applySquashImpulse(-1.8, 2.0, -0.6, 0.1);
    }

    return { wasStretched, wasThrown };
  }

  public applyHitReaction(
    target: GrabTarget,
    worldHitPoint: THREE.Vector3,
    clickDirX: number,
    clickDirY: number,
    worldHitNormal: THREE.Vector3 | null = null
  ): HitZone {
    const { zone, localHit } = this.classifyHitZone(target, worldHitPoint);
    const t = this.body.translation();
    _torsoPos.set(t.x, t.y, t.z);
    const localHitNormal = worldHitNormal
      ? worldHitNormal.clone().applyQuaternion(_invQuat).normalize()
      : null;
    const torsoHitPoint = target === 'torso' ? localHit : null;
    const torsoHitNormal = target === 'torso' ? localHitNormal : null;

    this.body.wakeUp();
    const power = 7.4 + Math.random() * 2.4;

    if (zone === 'head') {
      // Top bonk: downward-back impulse + dramatic vertical pancake squash + stars!
      this.body.applyImpulse({ x: clickDirX * 1.4, y: -2.2, z: -2.0 }, true);
      this.body.applyTorqueImpulse({ x: -4.2, y: (Math.random() - 0.5) * 4.5, z: (Math.random() - 0.5) * 5.0 }, true);
      this.character.applySquashImpulse(4.4, -4.8, 3.0, 0.14);
      this.character.setExpression('dizzy', 1.15);
      this.character.triggerDizzyStars(2.2);
      this.character.addHitStress(0.24, torsoHitPoint, true, torsoHitNormal);
    } else if (zone === 'leftSide' || zone === 'rightSide') {
      // Side slap: sideways knockback + spin + lateral squash!
      const sideSign = zone === 'leftSide' ? 1 : -1;
      this.body.applyImpulse({ x: sideSign * power, y: 2.8 + clickDirY, z: -1.4 }, true);
      this.body.applyTorqueImpulse({ x: -1.2, y: sideSign * 4.6, z: -sideSign * 6.5 }, true);
      this.character.applySquashImpulse(-3.6, 2.8, 2.6, 0.12);
      this.character.setExpression(Math.random() < 0.5 ? 'pain' : 'shocked', 0.8);
      this.character.addHitStress(0.18, torsoHitPoint, true, torsoHitNormal);
    } else if (zone === 'leftArm' || zone === 'rightArm' || zone === 'leftLeg' || zone === 'rightLeg') {
      // Limb strike: whip that limb wildly & spin the torso around the socket!
      const limb = this.limbs.find((l) => l.target === zone);
      if (limb) {
        limb.worldVel.x += (zone.startsWith('left') ? -1 : 1) * 11.5;
        limb.worldVel.y += 6.5;
      }
      this.body.applyImpulse(
        { x: (zone.startsWith('left') ? 1 : -1) * 4.2, y: 3.4, z: -1.2 },
        true
      );
      this.body.applyTorqueImpulse(
        { x: -1.5, y: (zone.startsWith('left') ? -1 : 1) * 5.0, z: (zone.startsWith('left') ? 1 : -1) * 6.2 },
        true
      );
      this.character.applySquashImpulse(2.4, -2.2, 1.8, 0.1);
      this.character.setExpression('pain', 0.72);
      this.character.addHitStress(0.14, null, false);
    } else {
      // Belly punch: big comic knockback + wobble!
      _force.set(
        (_torsoPos.x - worldHitPoint.x) * 2.4 + clickDirX * 1.4,
        3.4 + clickDirY,
        -2.2
      ).normalize();
      this.body.applyImpulse({ x: _force.x * power, y: _force.y * power, z: -2.2 }, true);
      this.body.applyTorqueImpulse({ x: -3.2, y: (worldHitPoint.x - _torsoPos.x) * 4.0, z: (Math.random() - 0.5) * 4.8 }, true);
      this.character.applySquashImpulse(3.8, -3.4, 3.2, 0.13);
      this.character.setExpression(this.character.getAnger() > 0.5 ? 'furious' : 'pain', 0.78);
      this.character.addHitStress(0.2, torsoHitPoint, true, torsoHitNormal);
    }

    // Flail all limbs slightly on impact.
    for (const limb of this.limbs) {
      limb.worldVel.x += (Math.random() - 0.5) * 7.5;
      limb.worldVel.y += 2.4 + Math.random() * 3.5;
    }

    return zone;
  }

  public performDodge(awayDirX: number, awayDirY: number): void {
    this.playingDead = false;
    this.body.wakeUp();
    this.body.applyImpulse({ x: awayDirX * 7.6, y: 4.8 + awayDirY * 2.5, z: 0 }, true);
    this.body.applyTorqueImpulse({ x: 0, y: 0, z: -awayDirX * 2.4 }, true);
    this.character.applySquashImpulse(-2.2, 2.5, -0.8, 0.08);
    this.character.setExpression(Math.random() < 0.55 ? 'tongueOut' : 'evilGrin', 1.4);
  }

  public performCounterPush(cursorX: number, cursorY: number): void {
    const t = this.body.translation();
    const dx = cursorX - t.x;
    const dy = cursorY - t.y;
    const len = Math.max(0.2, Math.hypot(dx, dy));
    const nx = dx / len;
    const ny = dy / len;

    this.body.wakeUp();
    this.body.applyImpulse({ x: nx * 5.2, y: Math.max(1.8, ny * 4.5), z: 1.5 }, true);
    // Thrust nearest arm sharply toward the cursor!
    const armTarget = dx >= 0 ? 'rightArm' : 'leftArm';
    const arm = this.limbs.find((l) => l.target === armTarget);
    if (arm) {
      arm.worldVel.set(nx * 20, ny * 18, 6);
    }
    this.character.applySquashImpulse(-1.6, 2.2, 1.8, 0.09);
    this.character.setExpression('furious', 1.25);
  }

  public startFakeKo(): void {
    this.playingDead = true;
    this.activeGrab = null;
    this.character.clearPullDeformation();
    this.body.wakeUp();
    this.body.applyTorqueImpulse({ x: 0, y: 0, z: 7.5 }, true);
    this.body.applyImpulse({ x: 0, y: 2.2, z: -0.6 }, true);
    this.character.applySquashImpulse(3.2, -3.2, 2.0, 0.1);
    this.character.setExpression('knockedOut');
    this.character.triggerDizzyStars(2.2);
  }

  public wakeFromFakeKo(): void {
    this.playingDead = false;
    this.body.wakeUp();
    this.body.applyImpulse({ x: 0, y: 5.8, z: 0.4 }, true);
    this.character.applySquashImpulse(-2.2, 3.0, -0.8, 0.1);
    this.character.setExpression('tongueOut', 1.6);
  }

  public laughAtMiss(): void {
    this.body.wakeUp();
    this.body.applyImpulse({ x: (Math.random() - 0.5) * 1.1, y: 3.4, z: 0 }, true);
    this.character.applySquashImpulse(-1.4, 2.1, -0.5, 0.08);
    this.character.setExpression('laughing', 1.75);
  }

  public resetToRock(restPos: THREE.Vector3): void {
    this.activeGrab = null;
    this.grabTargetWorld.set(0, 0, 0);
    this.grabLocalAnchor.set(0, 0, 0.3);
    this.pointerVelocity.set(0, 0, 0);
    this.lastPointerWorld.set(0, 0, 0);
    this.stretchNotified = false;
    this.playingDead = false;
    this.idleFidgetTimer = 2.6;
    this.elapsed = 0;
    this.eventQueue.drainCollisionEvents(() => {});
    this.eventQueue.drainContactForceEvents(() => {});
    this.character.resetToInitialState();

    this.body.setTranslation({ x: restPos.x, y: restPos.y, z: restPos.z }, true);
    this.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.body.wakeUp();
    this.handledContactPairs.clear();

    for (const limb of this.limbs) {
      limb.worldPos.copy(restPos).add(limb.restOffset);
      limb.worldVel.set(0, 0, 0);
    }

    this.syncCharacterTransform();
  }

  public getPosition(out: THREE.Vector3): THREE.Vector3 {
    const t = this.body.translation();
    return out.set(t.x, t.y, t.z);
  }

  public step(dt: number): void {
    const clampedDt = Math.min(dt, 0.033);
    this.elapsed += clampedDt;

    const pos = this.body.translation();
    const rot = this.body.rotation();
    const vel = this.body.linvel();
    _torsoPos.set(pos.x, pos.y, pos.z);
    _torsoQuat.set(rot.x, rot.y, rot.z, rot.w);
    _torsoVel.set(vel.x, vel.y, vel.z);

    if (this.activeGrab === 'torso') {
      _pullWorld.copy(this.grabTargetWorld).sub(_torsoPos);
      const dist = _pullWorld.length();

      const followGain = 16.0;
      this.body.setLinvel(
        {
          x: THREE.MathUtils.clamp(_pullWorld.x * followGain, -24, 24),
          y: THREE.MathUtils.clamp(_pullWorld.y * followGain, -24, 24),
          z: -pos.z * 6.0
        },
        true
      );
      this.body.setAngvel(
        { x: -vel.y * 0.08, y: vel.x * 0.08, z: -vel.x * 0.14 },
        true
      );

      _invQuat.copy(_torsoQuat).invert();
      _pullLocal.copy(_pullWorld).applyQuaternion(_invQuat);
      const pullStretch = THREE.MathUtils.clamp((dist - 0.1) * 0.9, 0, 0.9);
      if (pullStretch > 0.02) {
        _pullLocal.normalize();
        this.character.setPullDeformation(this.grabLocalAnchor, _pullLocal, pullStretch);
        if (pullStretch > 0.45 && !this.stretchNotified) {
          this.stretchNotified = true;
          this.callbacks.onStretch();
        }
      } else {
        this.character.clearPullDeformation();
      }
    } else if (this.activeGrab !== null) {
      const grabbedLimb = this.limbs.find((l) => l.target === this.activeGrab);
      if (grabbedLimb) {
        _socketWorld.copy(grabbedLimb.socketBase).applyQuaternion(_torsoQuat).add(_torsoPos);
        _pullWorld.copy(this.grabTargetWorld).sub(_socketWorld);
        const dist = _pullWorld.length();
        const excess = Math.max(0, dist - grabbedLimb.restLength * 1.1);

        if (excess > 0.05) {
          const dir = _pullWorld.clone().normalize();
          const pullStrength = Math.min(30, excess * 20);
          this.body.applyImpulse(
            {
              x: dir.x * pullStrength * clampedDt,
              y: (dir.y * pullStrength + 12.0) * clampedDt,
              z: -pos.z * 8 * clampedDt
            },
            true
          );

          _invQuat.copy(_torsoQuat).invert();
          _pullLocal.copy(dir).applyQuaternion(_invQuat);
          _anchorLocal.copy(grabbedLimb.socketBase);
          const mag = THREE.MathUtils.clamp(excess * 0.48, 0, 0.68);
          this.character.setPullDeformation(_anchorLocal, _pullLocal, mag);

          if (dist > 1.85 && !this.stretchNotified) {
            this.stretchNotified = true;
            this.callbacks.onStretch();
          }
        } else {
          this.character.clearPullDeformation();
        }
      }
    } else {
      const zSpring = (-pos.z * 14.0 - vel.z * 2.5) * clampedDt;
      this.body.applyImpulse({ x: 0, y: 0, z: zSpring }, true);

      if (!this.playingDead) {
        // Upright + face-front Weeble-Wobble restoring torque.
        _bodyUp.set(0, 1, 0).applyQuaternion(_torsoQuat);
        _torqueAxis.crossVectors(_bodyUp, _uprightTarget);

        _bodyForward.set(0, 0, 1).applyQuaternion(_torsoQuat);
        const yawError = Math.atan2(_bodyForward.x, _bodyForward.z);

        this.body.applyTorqueImpulse(
          {
            x: _torqueAxis.x * 0.28,
            y: -yawError * 0.24 + _torqueAxis.y * 0.28,
            z: _torqueAxis.z * 0.28
          },
          true
        );
      }
    }

    // Subtle restless idle fidget.
    const speed = _torsoVel.length();
    if (!this.activeGrab && !this.playingDead && speed < 0.28) {
      this.idleFidgetTimer -= clampedDt;
      if (this.idleFidgetTimer <= 0) {
        this.idleFidgetTimer = 2.9 + Math.random() * 3.4;
        this.body.applyImpulse(
          { x: (Math.random() - 0.5) * 0.55, y: 1.55 + Math.random() * 0.65, z: 0 },
          true
        );
        this.character.applySquashImpulse(-0.9, 1.4, -0.4, 0.04);
      }
    }

    this.world.timestep = clampedDt;
    this.world.step(this.eventQueue);
    this.clampInsideBounds();

    const postVel = this.body.linvel();
    const collisionImpact = this.detectCollisionImpact(clampedDt);
    if (collisionImpact && !this.activeGrab) {
      const impactStrength = collisionImpact.strength;
      const isHeavy = impactStrength > 8.6;
      const normImpact = THREE.MathUtils.clamp((impactStrength - 2.4) / 9.5, 0.2, 1.7);
      if (Math.abs(collisionImpact.localNormal.x) > Math.abs(collisionImpact.localNormal.y)) {
        this.character.applySquashImpulse(-3.2 * normImpact, 2.8 * normImpact, 1.5 * normImpact, 0.12);
      } else {
        this.character.applySquashImpulse(3.0 * normImpact, -3.4 * normImpact, 1.8 * normImpact, 0.12);
      }

      // Flail limbs wildly on hard impacts!
      for (const limb of this.limbs) {
        limb.worldVel.x += (Math.random() - 0.5) * impactStrength * 0.85;
        limb.worldVel.y += (Math.random() - 0.2) * impactStrength * 0.65;
      }

      if (isHeavy) {
        this.character.setExpression('dizzy', 1.1);
        this.character.triggerDizzyStars(2.2);
        const angerIncrease = 0.14 * Math.min(1.7, impactStrength / 8.6);
        this.character.addHitStress(
          angerIncrease,
          collisionImpact.localPoint,
          true,
          collisionImpact.localNormal
        );
      }
      this.callbacks.onBounce(impactStrength, isHeavy);
    }

    // Velocity stretch while flying fast.
    if (!this.activeGrab && speed > 5.0) {
      this.character.applySquashImpulse(
        (Math.abs(postVel.x) - Math.abs(postVel.y)) * 0.05,
        (Math.abs(postVel.y) - Math.abs(postVel.x)) * 0.05,
        0,
        0
      );
    }

    this.syncCharacterTransform();
    this.stepLimbs(clampedDt);
    this.character.updateDeformationAndFace(clampedDt);
  }

  private syncCharacterTransform(): void {
    const pos = this.body.translation();
    const rot = this.body.rotation();
    this.character.root.position.set(pos.x, pos.y, pos.z);
    this.character.root.quaternion.set(rot.x, rot.y, rot.z, rot.w);
  }

  private stepLimbs(dt: number): void {
    _torsoPos.copy(this.character.root.position);
    _torsoQuat.copy(this.character.root.quaternion);
    _invQuat.copy(_torsoQuat).invert();

    const squash = this.character.getSquashVector();
    const pull = this.character.getPullInfo();

    for (const limb of this.limbs) {
      computeDeformedSocket(
        limb.socketBase.x,
        limb.socketBase.y,
        limb.socketBase.z,
        squash,
        pull.anchor,
        pull.dir,
        pull.mag,
        _socketLocal
      );
      _socketWorld.copy(_socketLocal).applyQuaternion(_torsoQuat).add(_torsoPos);

      if (this.activeGrab === limb.target) {
        _pullWorld.copy(this.grabTargetWorld).sub(_socketWorld);
        const len = _pullWorld.length();
        if (len > limb.maxStretch) {
          _pullWorld.multiplyScalar(limb.maxStretch / len);
        }
        limb.worldPos.copy(_socketWorld).add(_pullWorld);
        limb.worldVel.set(0, 0, 0);
      } else {
        const idleSwing = this.playingDead ? 0 : Math.sin(this.elapsed * 2.7 + (limb.socketBase.x > 0 ? 1.2 : 0)) * 0.045;
        _desiredTip
          .copy(limb.restOffset)
          .addScaledVector(_uprightTarget, idleSwing * 0.5)
          .applyQuaternion(_torsoQuat)
          .add(_torsoPos);

        const limpScale = this.playingDead ? 0.35 : 1.0;
        const fx = (_desiredTip.x - limb.worldPos.x) * limb.stiffness * limpScale - limb.worldVel.x * limb.damping;
        const fy = (_desiredTip.y - limb.worldPos.y) * limb.stiffness * limpScale - limb.worldVel.y * limb.damping + limb.gravity * 0.4;
        const fz = (_desiredTip.z - limb.worldPos.z) * limb.stiffness * limpScale - limb.worldVel.z * limb.damping;

        limb.worldVel.x += fx * dt;
        limb.worldVel.y += fy * dt;
        limb.worldVel.z += fz * dt;

        limb.worldPos.x += limb.worldVel.x * dt;
        limb.worldPos.y += limb.worldVel.y * dt;
        limb.worldPos.z += limb.worldVel.z * dt;

        const floorY = this.bounds.bottom + 0.14;
        if (limb.worldPos.y < floorY) {
          limb.worldPos.y = floorY;
          limb.worldVel.y = Math.max(0, limb.worldVel.y);
        }
        if (
          Math.abs(limb.worldPos.x - this.rock.colliderCenter.x) < this.rock.halfExtents.x &&
          limb.worldPos.y < this.rock.topY + 0.08 &&
          _torsoPos.y > this.rock.topY
        ) {
          limb.worldPos.y = this.rock.topY + 0.08;
          limb.worldVel.y = Math.max(0, limb.worldVel.y);
        }

        _pullWorld.copy(limb.worldPos).sub(_socketWorld);
        const len = _pullWorld.length();
        if (len > limb.maxStretch) {
          _pullWorld.multiplyScalar(limb.maxStretch / len);
          limb.worldPos.copy(_socketWorld).add(_pullWorld);
        }
      }

      _tipLocal.copy(limb.worldPos).sub(_torsoPos).applyQuaternion(_invQuat);

      const currentLen = _socketLocal.distanceTo(_tipLocal);
      const stretchRatio = Math.max(0.85, currentLen / Math.max(0.25, limb.restLength));
      const bendScale = Math.max(0.15, 1.3 - stretchRatio * 0.45);
      lerpMidpoint(
        _socketLocal,
        _tipLocal,
        limb.elbowBias.x * bendScale,
        limb.elbowBias.y * bendScale,
        limb.elbowBias.z * bendScale,
        _midLocal
      );

      this.character.updateElasticLimb(
        limb.target,
        _socketLocal,
        _midLocal,
        _tipLocal,
        stretchRatio
      );
    }
  }
}
