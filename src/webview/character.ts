import * as THREE from 'three';
import type { AngerStage, BuddyExpression, GrabTarget } from './types';

interface ElasticTube {
  mesh: THREE.Mesh;
  geometry: THREE.BufferGeometry;
  positions: Float32Array;
  rings: number;
  radialSegments: number;
  baseRadius: number;
  tipMesh: THREE.Mesh;
}

interface EyeAssembly {
  root: THREE.Group;
  sclera: THREE.Mesh;
  pupilGroup: THREE.Group;
  upperLid: THREE.Mesh;
  brow: THREE.Mesh;
  dizzyX: THREE.Group;
  laughArc: THREE.Mesh;
  painChevron: THREE.Group;
  tearDrop: THREE.Mesh;
}

interface SurfaceAnchor {
  indices: [number, number, number];
  barycentric: THREE.Vector3;
  basePoint: THREE.Vector3;
  normal: THREE.Vector3;
}

interface BruisePatch {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  age: number;
  lifetime: number;
  active: boolean;
  anchor: SurfaceAnchor | null;
}

interface ImpactBurst {
  group: THREE.Group;
  age: number;
  lifetime: number;
  active: boolean;
  anchor: SurfaceAnchor | null;
}

// Reusable scratch vectors to avoid per-frame allocations.
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _tangent = new THREE.Vector3();
const _normal = new THREE.Vector3();
const _binormal = new THREE.Vector3();
const _upFallback = new THREE.Vector3(0, 0, 1);
const _upAlt = new THREE.Vector3(1, 0, 0);
const _pt = new THREE.Vector3();
const _surfaceRaycaster = new THREE.Raycaster();
const _surfaceRayOrigin = new THREE.Vector3();
const _surfaceRayDirection = new THREE.Vector3();
const _surfacePoint = new THREE.Vector3();
const _surfaceA = new THREE.Vector3();
const _surfaceB = new THREE.Vector3();
const _surfaceC = new THREE.Vector3();
const _surfaceEdgeA = new THREE.Vector3();
const _surfaceEdgeB = new THREE.Vector3();
const _surfaceNormal = new THREE.Vector3();
const _surfaceForward = new THREE.Vector3(0, 0, 1);
const _surfaceBarycentric = new THREE.Vector3();
const _colNormal = new THREE.Color(0x35d6a4);
const _colAnnoyed = new THREE.Color(0x9ec858);
const _colAngry = new THREE.Color(0xef6a42);
const _colFurious = new THREE.Color(0xdc2638);
const _colEmissiveNormal = new THREE.Color(0x0a382b);
const _colEmissiveAngry = new THREE.Color(0x4a0f12);
const _colTemp = new THREE.Color();
const _colEmissiveTemp = new THREE.Color();
const _sheenNormal = new THREE.Color(0xa7f3d0);
const _sheenAngry = new THREE.Color(0xffb4a2);
const _sheenTemp = new THREE.Color();

export class BugBuddyCharacter {
  public readonly root = new THREE.Group();
  public readonly torsoMesh: THREE.Mesh;
  public readonly leftArmHitMesh: THREE.Mesh;
  public readonly rightArmHitMesh: THREE.Mesh;
  public readonly leftLegHitMesh: THREE.Mesh;
  public readonly rightLegHitMesh: THREE.Mesh;

  private readonly torsoGeometry: THREE.BufferGeometry;
  private readonly torsoBasePositions: Float32Array;
  private readonly torsoCurrentPositions: Float32Array;
  private readonly bodyMat: THREE.MeshPhysicalMaterial;
  private readonly accentMat: THREE.MeshPhysicalMaterial;

  private readonly faceGroup = new THREE.Group();
  private readonly leftEye: EyeAssembly;
  private readonly rightEye: EyeAssembly;
  private readonly leftCheek: THREE.Mesh;
  private readonly rightCheek: THREE.Mesh;
  private readonly mouthGeometry: THREE.BufferGeometry;
  private readonly mouthPositions: Float32Array;
  private readonly mouthMesh: THREE.Mesh;
  private readonly tongueMesh: THREE.Mesh;

  private readonly leftArm: ElasticTube;
  private readonly rightArm: ElasticTube;
  private readonly leftLeg: ElasticTube;
  private readonly rightLeg: ElasticTube;
  private readonly leftAntenna: ElasticTube;
  private readonly rightAntenna: ElasticTube;

  private readonly starsGroup = new THREE.Group();
  private readonly bruises: BruisePatch[] = [];
  private readonly impactBursts: ImpactBurst[] = [];

  private readonly squashSpring = new THREE.Vector3(1, 1, 1);
  private readonly squashVel = new THREE.Vector3(0, 0, 0);
  private wobbleAmp = 0;
  private wobblePhase = 0;

  private readonly pullDirLocal = new THREE.Vector3();
  private readonly pullAnchorLocal = new THREE.Vector3();
  private pullMagnitude = 0;

  private readonly dentAnchorLocal = new THREE.Vector3();
  private dentStrength = 0;

  private expression: BuddyExpression = 'smug';
  private expressionTimer = 0;
  private defaultExpression: BuddyExpression = 'smug';

  private anger = 0; // 0..1
  private damage = 0; // 0..1
  private dizzyStarsAlpha = 0;

  private blinkTimer = 2.2;
  private blinkProgress = 0;
  private isBlinking = false;
  private lookTargetLocal = new THREE.Vector2(0, 0);
  private idleTime = 0;
  private currentColorHex = '#35d6a4';

  constructor() {
    this.bodyMat = new THREE.MeshPhysicalMaterial({
      color: 0x35d6a4,
      emissive: 0x0a382b,
      emissiveIntensity: 0.45,
      roughness: 0.24,
      metalness: 0.02,
      clearcoat: 0.72,
      clearcoatRoughness: 0.18,
      sheen: 0.5,
      sheenColor: new THREE.Color(0xa7f3d0)
    });

    this.accentMat = new THREE.MeshPhysicalMaterial({
      color: 0xff7b72,
      emissive: 0x451210,
      emissiveIntensity: 0.35,
      roughness: 0.28,
      clearcoat: 0.5
    });

    // 1. Sculpted pear/bean jelly torso with cheeky rounded silhouette & tiny tail nub.
    const sphere = new THREE.SphereGeometry(0.62, 36, 26);
    const pos = sphere.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);

      const ny = y / 0.62;
      const widthScale = 1.05 - ny * 0.12 + (ny < 0 ? 0.07 * Math.cos(ny * Math.PI) : 0);
      x *= widthScale;
      z *= widthScale * 0.92;
      y *= 1.1;

      if (z < -0.24 && ny < 0.08 && ny > -0.65) {
        const tailFactor = Math.max(0, (-z - 0.24) / 0.36) * (1 - Math.abs(ny + 0.28) / 0.38);
        z -= tailFactor * 0.15;
      }

      pos.setXYZ(i, x, y, z);
    }
    sphere.computeVertexNormals();

    this.torsoGeometry = sphere;
    this.torsoBasePositions = new Float32Array(pos.array as Float32Array);
    this.torsoCurrentPositions = pos.array as Float32Array;

    this.torsoMesh = new THREE.Mesh(this.torsoGeometry, this.bodyMat);
    this.torsoMesh.castShadow = true;
    this.torsoMesh.receiveShadow = true;
    this.torsoMesh.userData.grabTarget = 'torso' satisfies GrabTarget;
    this.root.add(this.torsoMesh);

    // 2. Elastic limbs & antennae.
    this.leftArm = this.createElasticTube(14, 10, 0.095, this.bodyMat, true, 0.125);
    this.rightArm = this.createElasticTube(14, 10, 0.095, this.bodyMat, true, 0.125);
    this.leftLeg = this.createElasticTube(10, 10, 0.105, this.bodyMat, true, 0.135);
    this.rightLeg = this.createElasticTube(10, 10, 0.105, this.bodyMat, true, 0.135);
    this.leftAntenna = this.createElasticTube(8, 8, 0.048, this.bodyMat, true, 0.086, this.accentMat);
    this.rightAntenna = this.createElasticTube(8, 8, 0.048, this.bodyMat, true, 0.086, this.accentMat);

    this.root.add(
      this.leftArm.mesh,
      this.leftArm.tipMesh,
      this.rightArm.mesh,
      this.rightArm.tipMesh,
      this.leftLeg.mesh,
      this.leftLeg.tipMesh,
      this.rightLeg.mesh,
      this.rightLeg.tipMesh,
      this.leftAntenna.mesh,
      this.leftAntenna.tipMesh,
      this.rightAntenna.mesh,
      this.rightAntenna.tipMesh
    );

    // Generous hit proxies for limb grabbing & striking.
    this.leftArmHitMesh = this.createHitProxy('leftArm', 0.27);
    this.rightArmHitMesh = this.createHitProxy('rightArm', 0.27);
    this.leftLegHitMesh = this.createHitProxy('leftLeg', 0.25);
    this.rightLegHitMesh = this.createHitProxy('rightLeg', 0.25);
    this.root.add(
      this.leftArmHitMesh,
      this.rightArmHitMesh,
      this.leftLegHitMesh,
      this.rightLegHitMesh
    );

    // 3. Expressive Face (large, crisp, oriented on +Z).
    this.leftEye = this.createEye(-0.215, -1);
    this.rightEye = this.createEye(0.215, 1);

    const cheekGeo = new THREE.SphereGeometry(0.092, 14, 10);
    const cheekMat = new THREE.MeshBasicMaterial({
      color: 0xff7b8a,
      transparent: true,
      opacity: 0.52
    });
    this.leftCheek = new THREE.Mesh(cheekGeo, cheekMat);
    this.leftCheek.position.set(-0.32, 0.0, 0.48);
    this.leftCheek.scale.set(1.22, 0.72, 0.48);

    this.rightCheek = new THREE.Mesh(cheekGeo, cheekMat);
    this.rightCheek.position.set(0.32, 0.0, 0.48);
    this.rightCheek.scale.set(1.22, 0.72, 0.48);

    // Morphing mouth tube.
    const mouthRings = 14;
    const mouthRadial = 7;
    const { geometry: mGeo, positions: mPos } = this.allocateTubeGeometry(mouthRings, mouthRadial);
    this.mouthGeometry = mGeo;
    this.mouthPositions = mPos;
    const mouthMat = new THREE.MeshBasicMaterial({ color: 0x0f172a });
    this.mouthMesh = new THREE.Mesh(this.mouthGeometry, mouthMat);
    this.mouthMesh.position.set(0, -0.04, 0.55);

    // Teasing pink 3D jelly tongue (visible on tongueOut & knockedOut!).
    const tongueGeo = new THREE.SphereGeometry(0.072, 12, 10);
    const tongueMat = new THREE.MeshPhysicalMaterial({
      color: 0xff5f87,
      roughness: 0.25,
      clearcoat: 0.65
    });
    this.tongueMesh = new THREE.Mesh(tongueGeo, tongueMat);
    this.tongueMesh.scale.set(0.92, 1.32, 0.42);
    this.tongueMesh.position.set(0.04, -0.13, 0.575);
    this.tongueMesh.rotation.z = -0.22;
    this.tongueMesh.rotation.x = 0.25;
    this.tongueMesh.visible = false;

    this.faceGroup.add(
      this.leftEye.root,
      this.rightEye.root,
      this.leftCheek,
      this.rightCheek,
      this.mouthMesh,
      this.tongueMesh
    );
    this.root.add(this.faceGroup);

    // 4. Cartoon Effects: orbiting dizzy stars, bruise pool, impact burst pool.
    this.buildDizzyStars();
    this.buildBruisePool();
    this.buildImpactBurstPool();

    this.updateMouthShape('smug', 0);
  }

  private buildDizzyStars(): void {
    const starGeo = new THREE.OctahedronGeometry(0.075, 0);
    const starMat = new THREE.MeshBasicMaterial({ color: 0xfde047 });
    for (let i = 0; i < 4; i++) {
      const s = new THREE.Mesh(starGeo, starMat);
      const ang = (i / 4) * Math.PI * 2;
      s.position.set(Math.cos(ang) * 0.48, 0, Math.sin(ang) * 0.48);
      s.scale.set(1.15, 1.15, 0.45);
      this.starsGroup.add(s);
    }
    this.starsGroup.position.set(0, 0.92, 0);
    this.starsGroup.visible = false;
    this.root.add(this.starsGroup);
  }

  private buildBruisePool(): void {
    const geo = new THREE.SphereGeometry(0.115, 12, 10);
    for (let i = 0; i < 4; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0x5b3cc4 : 0x7c3aed,
        transparent: true,
        opacity: 0,
        depthWrite: false
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.scale.set(1.25, 0.9, 0.25);
      mesh.visible = false;
      this.root.add(mesh);
      this.bruises.push({
        mesh,
        material: mat,
        age: 0,
        lifetime: 10,
        active: false,
        anchor: null
      });
    }
  }

  private buildImpactBurstPool(): void {
    const rayGeo = new THREE.ConeGeometry(0.042, 0.18, 4);
    const rayMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.92
    });
    for (let i = 0; i < 3; i++) {
      const group = new THREE.Group();
      for (let k = 0; k < 6; k++) {
        const ang = (k / 6) * Math.PI * 2;
        const ray = new THREE.Mesh(rayGeo, rayMat);
        ray.position.set(Math.cos(ang) * 0.14, Math.sin(ang) * 0.14, 0);
        ray.rotation.z = ang - Math.PI / 2;
        group.add(ray);
      }
      group.visible = false;
      this.root.add(group);
      this.impactBursts.push({
        group,
        age: 0,
        lifetime: 0.34,
        active: false,
        anchor: null
      });
    }
  }

  private createHitProxy(target: GrabTarget, radius: number): THREE.Mesh {
    const geo = new THREE.SphereGeometry(radius, 8, 8);
    const mat = new THREE.MeshBasicMaterial({ visible: false });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.userData.grabTarget = target;
    return mesh;
  }

  private allocateTubeGeometry(
    rings: number,
    radialSegments: number
  ): { geometry: THREE.BufferGeometry; positions: Float32Array } {
    const vertexCount = rings * radialSegments;
    const positions = new Float32Array(vertexCount * 3);
    const normals = new Float32Array(vertexCount * 3);
    const indices: number[] = [];

    for (let r = 0; r < rings - 1; r++) {
      for (let s = 0; s < radialSegments; s++) {
        const nextS = (s + 1) % radialSegments;
        const a = r * radialSegments + s;
        const b = r * radialSegments + nextS;
        const c = (r + 1) * radialSegments + s;
        const d = (r + 1) * radialSegments + nextS;
        indices.push(a, c, b);
        indices.push(b, c, d);
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geometry.setIndex(indices);
    return { geometry, positions };
  }

  private createElasticTube(
    rings: number,
    radialSegments: number,
    baseRadius: number,
    material: THREE.Material,
    hasTip: boolean,
    tipRadius: number,
    tipMaterial?: THREE.Material
  ): ElasticTube {
    const { geometry, positions } = this.allocateTubeGeometry(rings, radialSegments);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;

    const tipGeo = new THREE.SphereGeometry(tipRadius, 14, 12);
    const tipMesh = new THREE.Mesh(tipGeo, tipMaterial ?? material);
    tipMesh.castShadow = true;
    tipMesh.receiveShadow = true;
    tipMesh.visible = hasTip;
    if (tipMaterial) {
      tipMesh.scale.set(1, 0.9, 1);
    } else {
      tipMesh.scale.set(1.08, 0.92, 1.12);
    }

    return { mesh, geometry, positions, rings, radialSegments, baseRadius, tipMesh };
  }

  private createEye(offsetX: number, side: -1 | 1): EyeAssembly {
    const root = new THREE.Group();
    root.position.set(offsetX, 0.16, 0.51);

    const scleraGeo = new THREE.SphereGeometry(0.128, 18, 14);
    const scleraMat = new THREE.MeshPhysicalMaterial({
      color: 0x0f172a,
      roughness: 0.1,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06
    });
    const sclera = new THREE.Mesh(scleraGeo, scleraMat);
    sclera.scale.set(0.96, 1.15, 0.6);
    root.add(sclera);

    const pupilGroup = new THREE.Group();
    pupilGroup.position.z = 0.062;

    const glintMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const bigGlint = new THREE.Mesh(new THREE.SphereGeometry(0.036, 10, 10), glintMat);
    bigGlint.position.set(0.03, 0.04, 0.01);
    bigGlint.scale.set(1, 1, 0.5);

    const smallGlint = new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 8), glintMat);
    smallGlint.position.set(-0.026, -0.024, 0.012);
    smallGlint.scale.set(1, 1, 0.5);

    pupilGroup.add(bigGlint, smallGlint);
    root.add(pupilGroup);

    // Upper eyelid matching body color for blinking, smug half-lids, angry squints.
    const lidGeo = new THREE.SphereGeometry(0.134, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.54);
    const upperLid = new THREE.Mesh(lidGeo, this.bodyMat);
    upperLid.scale.set(0.99, 1.17, 0.68);
    upperLid.rotation.x = -Math.PI * 0.48;
    root.add(upperLid);

    // Bold expressive eyebrow.
    const browGeo = new THREE.CapsuleGeometry(0.023, 0.115, 4, 8);
    const browMat = new THREE.MeshBasicMaterial({ color: 0x0f172a });
    const brow = new THREE.Mesh(browGeo, browMat);
    brow.rotation.z = Math.PI / 2;
    brow.position.set(0, 0.165, 0.035);
    root.add(brow);

    // Dizzy / knocked-out X eyes.
    const dizzyX = new THREE.Group();
    const barGeo = new THREE.CapsuleGeometry(0.022, 0.14, 4, 8);
    const barMat = new THREE.MeshBasicMaterial({ color: 0x0f172a });
    const barA = new THREE.Mesh(barGeo, barMat);
    barA.rotation.z = Math.PI / 4;
    const barB = new THREE.Mesh(barGeo, barMat);
    barB.rotation.z = -Math.PI / 4;
    dizzyX.add(barA, barB);
    dizzyX.position.set(0, 0, 0.055);
    dizzyX.visible = false;
    root.add(dizzyX);

    // Happy/sarcastic laughing crescent eye (^).
    const laughGeo = new THREE.TorusGeometry(0.08, 0.022, 8, 14, Math.PI);
    const laughArc = new THREE.Mesh(laughGeo, barMat);
    laughArc.position.set(0, -0.02, 0.055);
    laughArc.visible = false;
    root.add(laughArc);

    // Pain chevron (> <).
    const painChevron = new THREE.Group();
    const chevGeo = new THREE.CapsuleGeometry(0.021, 0.11, 4, 8);
    const cA = new THREE.Mesh(chevGeo, barMat);
    cA.rotation.z = side * -0.58;
    cA.position.set(0, 0.038, 0);
    const cB = new THREE.Mesh(chevGeo, barMat);
    cB.rotation.z = side * 0.58;
    cB.position.set(0, -0.038, 0);
    painChevron.add(cA, cB);
    painChevron.position.set(0, 0, 0.055);
    painChevron.visible = false;
    root.add(painChevron);

    // Tiny crying-laughing cartoon tear drop.
    const tearGeo = new THREE.SphereGeometry(0.036, 10, 10);
    const tearMat = new THREE.MeshBasicMaterial({ color: 0x60a5fa });
    const tearDrop = new THREE.Mesh(tearGeo, tearMat);
    tearDrop.scale.set(0.85, 1.35, 0.65);
    tearDrop.position.set(side * 0.11, -0.05, 0.05);
    tearDrop.rotation.z = side * -0.4;
    tearDrop.visible = false;
    root.add(tearDrop);

    return { root, sclera, pupilGroup, upperLid, brow, dizzyX, laughArc, painChevron, tearDrop };
  }

  public getInteractableMeshes(): THREE.Object3D[] {
    return [
      this.torsoMesh,
      this.leftArmHitMesh,
      this.rightArmHitMesh,
      this.leftLegHitMesh,
      this.rightLegHitMesh
    ];
  }

  public getAnger(): number {
    return this.anger;
  }

  public getAngerStage(): AngerStage {
    if (this.anger >= 0.78) return 'furious';
    if (this.anger >= 0.48) return 'angry';
    if (this.anger >= 0.22) return 'annoyed';
    return 'normal';
  }

  public getCurrentColorHex(): string {
    return this.currentColorHex;
  }

  public addHitStress(
    amount: number,
    localHitPoint: THREE.Vector3 | null,
    showBruise = true,
    localHitNormal: THREE.Vector3 | null = null
  ): void {
    this.anger = Math.min(1, this.anger + amount);
    this.damage = Math.min(1, this.damage + amount * 0.85);

    const anchor =
      localHitPoint && localHitNormal
        ? this.createSurfaceAnchor(localHitPoint, localHitNormal)
        : null;
    if (anchor) {
      this.dentAnchorLocal.copy(anchor.basePoint);
      this.dentStrength = Math.min(0.28, this.dentStrength + 0.18 + amount * 0.22);

      // Spawn cartoon starburst impact mark.
      const burst = this.impactBursts.find((b) => !b.active) ?? this.impactBursts[0];
      burst.active = true;
      burst.age = 0;
      burst.anchor = anchor;
      burst.group.visible = true;
      burst.group.scale.setScalar(0.5);

      // Place a fading bruise only when requested.
      if (showBruise) {
        const bruise = this.bruises.reduce((oldest, b) => (!b.active ? b : b.age > oldest.age ? b : oldest), this.bruises[0]);
        bruise.active = true;
        bruise.age = 0;
        bruise.lifetime = 9.5 + Math.random() * 4;
        bruise.anchor = anchor;
        bruise.mesh.visible = true;
        bruise.material.opacity = 0.52;
      }
    }

    // Update default resting expression based on anger stage.
    const stage = this.getAngerStage();
    if (stage === 'furious') this.defaultExpression = 'furious';
    else if (stage === 'angry') this.defaultExpression = 'angry';
    else if (stage === 'annoyed') this.defaultExpression = 'angry';
    else this.defaultExpression = 'smug';
  }

  private createSurfaceAnchor(
    localHitPoint: THREE.Vector3,
    localHitNormal: THREE.Vector3
  ): SurfaceAnchor | null {
    if (localHitNormal.lengthSq() < 1e-8) return null;

    this.root.updateMatrixWorld(true);
    _surfaceRayDirection.copy(localHitNormal).normalize();
    _surfaceRayOrigin.copy(localHitPoint).addScaledVector(_surfaceRayDirection, 0.5);
    this.root.localToWorld(_surfaceRayOrigin);
    _surfaceRayDirection.negate().transformDirection(this.root.matrixWorld);
    _surfaceRaycaster.set(_surfaceRayOrigin, _surfaceRayDirection);

    const intersection = _surfaceRaycaster.intersectObject(this.torsoMesh, false)[0];
    const face = intersection?.face;
    if (!intersection || !face) return null;

    const position = this.torsoGeometry.attributes.position as THREE.BufferAttribute;
    _surfaceA.fromBufferAttribute(position, face.a);
    _surfaceB.fromBufferAttribute(position, face.b);
    _surfaceC.fromBufferAttribute(position, face.c);
    this.torsoMesh.worldToLocal(_surfacePoint.copy(intersection.point));
    const barycentric = THREE.Triangle.getBarycoord(
      _surfacePoint,
      _surfaceA,
      _surfaceB,
      _surfaceC,
      _surfaceBarycentric
    );
    if (!barycentric) return null;

    const basePoint = new THREE.Vector3(
      this.torsoBasePositions[face.a * 3] * barycentric.x +
        this.torsoBasePositions[face.b * 3] * barycentric.y +
        this.torsoBasePositions[face.c * 3] * barycentric.z,
      this.torsoBasePositions[face.a * 3 + 1] * barycentric.x +
        this.torsoBasePositions[face.b * 3 + 1] * barycentric.y +
        this.torsoBasePositions[face.c * 3 + 1] * barycentric.z,
      this.torsoBasePositions[face.a * 3 + 2] * barycentric.x +
        this.torsoBasePositions[face.b * 3 + 2] * barycentric.y +
        this.torsoBasePositions[face.c * 3 + 2] * barycentric.z
    );

    return {
      indices: [face.a, face.b, face.c],
      barycentric: barycentric.clone(),
      basePoint,
      normal: localHitNormal.clone().normalize()
    };
  }

  private updateSurfaceObject(
    object: THREE.Object3D,
    anchor: SurfaceAnchor,
    offset: number,
    roll = 0
  ): void {
    const position = this.torsoGeometry.attributes.position as THREE.BufferAttribute;
    _surfaceA.fromBufferAttribute(position, anchor.indices[0]);
    _surfaceB.fromBufferAttribute(position, anchor.indices[1]);
    _surfaceC.fromBufferAttribute(position, anchor.indices[2]);
    const { x, y, z } = anchor.barycentric;
    _surfacePoint
      .copy(_surfaceA)
      .multiplyScalar(x)
      .addScaledVector(_surfaceB, y)
      .addScaledVector(_surfaceC, z);

    _surfaceEdgeA.subVectors(_surfaceB, _surfaceA);
    _surfaceEdgeB.subVectors(_surfaceC, _surfaceA);
    _surfaceNormal.crossVectors(_surfaceEdgeA, _surfaceEdgeB);
    if (_surfaceNormal.lengthSq() < 1e-10) return;
    _surfaceNormal.normalize();
    if (_surfaceNormal.dot(anchor.normal) < 0) _surfaceNormal.negate();

    object.position.copy(_surfacePoint).addScaledVector(_surfaceNormal, offset);
    object.quaternion.setFromUnitVectors(_surfaceForward, _surfaceNormal);
    if (roll !== 0) object.rotateZ(roll);
  }

  public triggerDizzyStars(duration = 2.4): void {
    this.dizzyStarsAlpha = Math.max(this.dizzyStarsAlpha, duration);
  }

  public clearEffects(): void {
    this.anger = 0;
    this.damage = 0;
    this.dizzyStarsAlpha = 0;
    this.dentStrength = 0;
    this.defaultExpression = 'smug';
    this.expression = 'smug';
    this.expressionTimer = 0;
    for (const b of this.bruises) {
      b.active = false;
      b.anchor = null;
      b.mesh.visible = false;
      b.material.opacity = 0;
    }
    for (const burst of this.impactBursts) {
      burst.active = false;
      burst.anchor = null;
      burst.group.visible = false;
      burst.group.position.set(0, 0, 0);
      burst.group.quaternion.identity();
      burst.group.scale.setScalar(1);
    }
    this.starsGroup.visible = false;
    this.starsGroup.rotation.set(0, 0, 0);
    this.starsGroup.scale.setScalar(1);
  }

  public resetToInitialState(): void {
    this.clearEffects();
    this.squashSpring.set(1, 1, 1);
    this.squashVel.set(0, 0, 0);
    this.wobbleAmp = 0;
    this.wobblePhase = 0;
    this.pullAnchorLocal.set(0, 0, 0);
    this.pullDirLocal.set(0, 0, 0);
    this.pullMagnitude = 0;
    this.dentAnchorLocal.set(0, 0, 0);
    this.expressionTimer = 0;
    this.blinkTimer = 2.2;
    this.blinkProgress = 0;
    this.isBlinking = false;
    this.lookTargetLocal.set(0, 0);
    this.idleTime = 0;

    this.updateDeformationAndFace(0);
  }

  public setExpression(expr: BuddyExpression, duration = 0): void {
    this.expression = expr;
    this.expressionTimer = duration;
  }

  public setLookTarget(nx: number, ny: number): void {
    this.lookTargetLocal.set(
      THREE.MathUtils.clamp(nx, -1, 1),
      THREE.MathUtils.clamp(ny, -1, 1)
    );
  }

  public applySquashImpulse(sx: number, sy: number, sz: number, wobble = 0.08): void {
    this.squashVel.x += sx;
    this.squashVel.y += sy;
    this.squashVel.z += sz;
    this.wobbleAmp = Math.min(0.16, this.wobbleAmp + wobble);
  }

  public setPullDeformation(
    anchorLocal: THREE.Vector3,
    dirLocal: THREE.Vector3,
    magnitude: number
  ): void {
    this.pullAnchorLocal.copy(anchorLocal);
    this.pullDirLocal.copy(dirLocal);
    this.pullMagnitude = THREE.MathUtils.clamp(magnitude, 0, 0.95);
  }

  public clearPullDeformation(): void {
    this.pullMagnitude = 0;
  }

  public updateDeformationAndFace(dt: number): void {
    this.idleTime += dt;

    // Gradual anger & damage recovery back toward mint normal.
    this.anger = Math.max(0, this.anger - dt * 0.048);
    this.damage = Math.max(0, this.damage - dt * 0.038);
    this.dentStrength *= Math.exp(-6.5 * dt);

    const stage = this.getAngerStage();
    if (stage === 'normal') this.defaultExpression = 'smug';
    else if (stage === 'annoyed') this.defaultExpression = 'angry';
    else if (stage === 'angry') this.defaultExpression = 'angry';
    else this.defaultExpression = 'furious';

    // Smooth color interpolation: mint -> annoyed yellow-green -> angry coral -> furious red.
    if (this.anger < 0.35) {
      _colTemp.lerpColors(_colNormal, _colAnnoyed, this.anger / 0.35);
    } else if (this.anger < 0.72) {
      _colTemp.lerpColors(_colAnnoyed, _colAngry, (this.anger - 0.35) / 0.37);
    } else {
      _colTemp.lerpColors(_colAngry, _colFurious, (this.anger - 0.72) / 0.28);
    }
    this.bodyMat.color.copy(_colTemp);
    this.currentColorHex = '#' + _colTemp.getHexString();

    _colEmissiveTemp.lerpColors(_colEmissiveNormal, _colEmissiveAngry, this.anger);
    this.bodyMat.emissive.copy(_colEmissiveTemp);
    _sheenTemp.lerpColors(_sheenNormal, _sheenAngry, this.anger);
    this.bodyMat.sheenColor.copy(_sheenTemp);

    // 1. Damped spring squash & stretch.
    const stiffness = 215;
    const damping = 13.0;
    this.squashVel.x += ((1 - this.squashSpring.x) * stiffness - this.squashVel.x * damping) * dt;
    this.squashVel.y += ((1 - this.squashSpring.y) * stiffness - this.squashVel.y * damping) * dt;
    this.squashVel.z += ((1 - this.squashSpring.z) * stiffness - this.squashVel.z * damping) * dt;

    this.squashSpring.x = THREE.MathUtils.clamp(this.squashSpring.x + this.squashVel.x * dt, 0.52, 1.72);
    this.squashSpring.y = THREE.MathUtils.clamp(this.squashSpring.y + this.squashVel.y * dt, 0.52, 1.72);
    this.squashSpring.z = THREE.MathUtils.clamp(this.squashSpring.z + this.squashVel.z * dt, 0.52, 1.72);

    this.wobblePhase += dt * 23;
    this.wobbleAmp *= Math.exp(-5.4 * dt);

    const angerBreath = 1 + this.anger * 1.4;
    const breath = 1 + Math.sin(this.idleTime * 2.5 * angerBreath) * (0.022 + this.anger * 0.014);
    const sx = this.squashSpring.x * (2 - breath);
    const sy = this.squashSpring.y * breath;
    const sz = this.squashSpring.z;

    // 2. Deform torso vertices in-place.
    const base = this.torsoBasePositions;
    const curr = this.torsoCurrentPositions;
    const hasPull = this.pullMagnitude > 0.005;
    const hasDent = this.dentStrength > 0.005;

    for (let i = 0; i < base.length; i += 3) {
      const bx = base[i];
      const by = base[i + 1];
      const bz = base[i + 2];

      let vx = bx * sx;
      let vy = by * sy;
      let vz = bz * sz;

      if (this.wobbleAmp > 0.002) {
        const ripple = Math.sin(by * 6.5 - this.wobblePhase) * this.wobbleAmp;
        vx += bx * ripple;
        vz += bz * ripple;
      }

      if (hasDent) {
        const ddx = bx - this.dentAnchorLocal.x;
        const ddy = by - this.dentAnchorLocal.y;
        const ddz = bz - this.dentAnchorLocal.z;
        const dDist = Math.sqrt(ddx * ddx + ddy * ddy + ddz * ddz);
        const dentW = Math.exp(-dDist * 3.1) * this.dentStrength;
        vx -= bx * dentW;
        vy -= by * dentW;
        vz -= bz * dentW;
      }

      if (hasPull) {
        const dx = bx - this.pullAnchorLocal.x;
        const dy = by - this.pullAnchorLocal.y;
        const dz = bz - this.pullAnchorLocal.z;
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const weight = Math.exp(-dist * 1.55);
        vx += this.pullDirLocal.x * this.pullMagnitude * weight;
        vy += this.pullDirLocal.y * this.pullMagnitude * weight;
        vz += this.pullDirLocal.z * this.pullMagnitude * weight;

        const pinch = 1 - this.pullMagnitude * 0.16 * (1 - weight * 0.5);
        vx *= pinch;
        vz *= pinch;
      }

      curr[i] = vx;
      curr[i + 1] = vy;
      curr[i + 2] = vz;
    }

    const posAttr = this.torsoGeometry.attributes.position as THREE.BufferAttribute;
    posAttr.needsUpdate = true;
    this.torsoGeometry.computeVertexNormals();

    // Keep face glued onto deformed torso + micro rage tremble when furious.
    const tremble = stage === 'furious' ? Math.sin(this.idleTime * 55) * 0.012 : 0;
    this.faceGroup.position.set(
      (hasPull ? this.pullDirLocal.x * this.pullMagnitude * 0.25 : 0) + tremble,
      hasPull ? this.pullDirLocal.y * this.pullMagnitude * 0.22 : 0,
      0.03 * (sz - 1) + (hasPull ? this.pullDirLocal.z * this.pullMagnitude * 0.22 : 0)
    );
    this.faceGroup.scale.set(
      THREE.MathUtils.clamp(sx, 0.78, 1.3),
      THREE.MathUtils.clamp(sy, 0.78, 1.3),
      1
    );

    // 3. Expression timer & blinking.
    if (this.expressionTimer > 0) {
      this.expressionTimer -= dt;
      if (this.expressionTimer <= 0) {
        this.expression = this.defaultExpression;
      }
    } else if (this.expression !== this.defaultExpression && this.expression !== 'knockedOut') {
      // Gently stay on default expression if no override timer is active.
    }

    this.blinkTimer -= dt;
    if (this.blinkTimer <= 0 && !this.isBlinking) {
      this.isBlinking = true;
      this.blinkProgress = 0;
      this.blinkTimer = 2.4 + Math.random() * 3.4;
    }

    let lidClosed = 0;
    if (this.isBlinking) {
      this.blinkProgress += dt * 7.8;
      if (this.blinkProgress >= 1) this.isBlinking = false;
      else lidClosed = Math.sin(this.blinkProgress * Math.PI);
    }

    this.applyExpressionVisuals(lidClosed);
    this.updateEffects(dt);
  }

  private updateEffects(dt: number): void {
    // Orbiting cartoon stars.
    if (this.dizzyStarsAlpha > 0) {
      this.dizzyStarsAlpha = Math.max(0, this.dizzyStarsAlpha - dt);
      this.starsGroup.visible = true;
      this.starsGroup.rotation.y += dt * 4.4;
      const scale = Math.min(1, this.dizzyStarsAlpha * 2);
      this.starsGroup.scale.setScalar(scale);
    } else {
      this.starsGroup.visible = false;
    }

    // Fading bruises.
    for (const b of this.bruises) {
      if (!b.active) continue;
      b.age += dt;
      if (b.age >= b.lifetime) {
        b.active = false;
        b.anchor = null;
        b.mesh.visible = false;
      } else {
        const lifeT = b.age / b.lifetime;
        b.material.opacity = 0.52 * (1 - lifeT * lifeT);
        if (b.anchor) this.updateSurfaceObject(b.mesh, b.anchor, 0.012);
      }
    }

    // Pop-out impact starbursts.
    for (const burst of this.impactBursts) {
      if (!burst.active) continue;
      burst.age += dt;
      if (burst.age >= burst.lifetime) {
        burst.active = false;
        burst.anchor = null;
        burst.group.visible = false;
      } else {
        const t = burst.age / burst.lifetime;
        burst.group.scale.setScalar(0.55 + t * 1.45);
        if (burst.anchor) {
          this.updateSurfaceObject(
            burst.group,
            burst.anchor,
            0.045 * burst.group.scale.x,
            burst.age * 5
          );
        }
      }
    }
  }

  private applyExpressionVisuals(blinkAmount: number): void {
    const expr = this.expression;
    const isDizzy = expr === 'dizzy' || expr === 'knockedOut';
    const isPain = expr === 'pain';
    const isLaugh = expr === 'laughing';

    const eyes = [
      { e: this.leftEye, side: -1 as const },
      { e: this.rightEye, side: 1 as const }
    ];

    for (const { e, side } of eyes) {
      e.dizzyX.visible = isDizzy;
      e.painChevron.visible = isPain;
      e.laughArc.visible = isLaugh;
      e.tearDrop.visible = isLaugh;

      const showNormalEye = !isDizzy && !isPain && !isLaugh;
      e.sclera.visible = showNormalEye;
      e.pupilGroup.visible = showNormalEye;

      if (isDizzy) {
        e.dizzyX.rotation.z = expr === 'dizzy' ? this.idleTime * 6 * side : 0;
      }

      const eyeScale =
        expr === 'shocked' ? 1.24 :
        expr === 'furious' ? 1.12 :
        expr === 'smug' || expr === 'evilGrin' ? 0.94 : 1.0;
      e.root.scale.setScalar(eyeScale);

      const lookX = this.lookTargetLocal.x * 0.03;
      const lookY = this.lookTargetLocal.y * 0.026;
      e.pupilGroup.position.set(lookX, lookY, 0.062);

      // Eyelid half-close for smug / evilGrin / angry attitude.
      let baseLid = 0;
      if (expr === 'smug') baseLid = 0.34;
      if (expr === 'evilGrin') baseLid = 0.42;
      if (expr === 'angry') baseLid = 0.36;
      if (expr === 'tongueOut' && side === 1) baseLid = 0.72; // cheeky wink!
      const totalLid = Math.max(blinkAmount, baseLid);
      e.upperLid.visible = showNormalEye && totalLid > 0.04;
      e.upperLid.rotation.x = THREE.MathUtils.lerp(-Math.PI * 0.48, 0.14, totalLid);

      // Eyebrow positioning & angle for sharp personality.
      if (expr === 'angry') {
        e.brow.rotation.z = Math.PI / 2 + side * 0.44;
        e.brow.position.y = 0.132;
      } else if (expr === 'furious') {
        e.brow.rotation.z = Math.PI / 2 + side * 0.56;
        e.brow.position.y = 0.118;
      } else if (expr === 'evilGrin') {
        e.brow.rotation.z = Math.PI / 2 + side * 0.38;
        e.brow.position.y = 0.14;
      } else if (expr === 'shocked') {
        e.brow.rotation.z = Math.PI / 2 - side * 0.2;
        e.brow.position.y = 0.195;
      } else if (expr === 'smug') {
        e.brow.rotation.z = Math.PI / 2 + (side === -1 ? -0.14 : 0.28);
        e.brow.position.y = side === -1 ? 0.175 : 0.145;
      } else if (expr === 'laughing') {
        e.brow.rotation.z = Math.PI / 2 - side * 0.18;
        e.brow.position.y = 0.175;
      } else if (expr === 'tongueOut') {
        e.brow.rotation.z = Math.PI / 2 + side * 0.16;
        e.brow.position.y = 0.158;
      } else {
        e.brow.rotation.z = Math.PI / 2 + side * 0.1;
        e.brow.position.y = 0.155;
      }
    }

    // Cheek tint.
    const cheekMat = this.leftCheek.material as THREE.MeshBasicMaterial;
    cheekMat.opacity = expr === 'laughing' || expr === 'pain' || expr === 'angry' || expr === 'furious' ? 0.78 : 0.46;

    // Tongue visibility.
    this.tongueMesh.visible = expr === 'tongueOut' || expr === 'knockedOut';
    if (expr === 'tongueOut') {
      this.tongueMesh.position.set(0.03, -0.12 + Math.sin(this.idleTime * 16) * 0.012, 0.585);
      this.tongueMesh.rotation.z = -0.18 + Math.sin(this.idleTime * 12) * 0.14;
    } else if (expr === 'knockedOut') {
      this.tongueMesh.position.set(0.09, -0.11, 0.575);
      this.tongueMesh.rotation.z = -0.52;
    }

    this.updateMouthShape(expr, this.idleTime);
  }

  private updateMouthShape(expr: BuddyExpression, t: number): void {
    const rings = 14;
    const radial = 7;
    const pos = this.mouthPositions;

    for (let r = 0; r < rings; r++) {
      const u = r / (rings - 1);
      const s = u * 2 - 1;

      let cx = s * 0.14;
      let cy = 0;
      let radius = 0.019;

      if (expr === 'shocked') {
        const ang = u * Math.PI * 2;
        cx = Math.cos(ang) * 0.068;
        cy = Math.sin(ang) * 0.088 - 0.015;
        radius = 0.019;
      } else if (expr === 'laughing') {
        cx = s * 0.155;
        cy = (s * s - 1) * 0.095 + 0.03;
        radius = 0.024;
      } else if (expr === 'evilGrin') {
        cx = s * 0.165;
        cy = (s * s - 0.7) * 0.065 + Math.sin(s * Math.PI * 2) * 0.008;
        radius = 0.021;
      } else if (expr === 'pain') {
        cx = s * 0.145;
        cy = Math.sin(s * Math.PI * 2.5 + t * 18) * 0.028 - 0.02;
        radius = 0.02;
      } else if (expr === 'dizzy' || expr === 'knockedOut') {
        cx = s * 0.14;
        cy = Math.sin(s * Math.PI * 2 + (expr === 'dizzy' ? t * 11 : 0)) * 0.028 - 0.025;
        radius = 0.019;
      } else if (expr === 'angry') {
        cx = s * 0.14;
        cy = -0.025 - s * s * 0.05;
        radius = 0.021;
      } else if (expr === 'furious') {
        cx = s * 0.155;
        cy = -0.03 + Math.sin(s * Math.PI * 3) * 0.026;
        radius = 0.023;
      } else if (expr === 'tongueOut') {
        cx = s * 0.135;
        cy = (s * s - 1) * 0.04 + 0.005;
        radius = 0.019;
      } else {
        // Default: cocky lopsided smug smirk!
        cx = s * 0.14;
        cy = s * 0.036 + (s * s - 0.5) * 0.04;
        radius = 0.019;
      }

      const nextU = Math.min(1, u + 0.05);
      const ns = nextU * 2 - 1;
      let nx = cx + 0.02;
      let ny = cy;
      if (expr === 'shocked') {
        const nAng = nextU * Math.PI * 2;
        nx = Math.cos(nAng) * 0.068;
        ny = Math.sin(nAng) * 0.088 - 0.015;
      } else if (expr === 'laughing') {
        nx = ns * 0.155;
        ny = (ns * ns - 1) * 0.095 + 0.03;
      }

      _tangent.set(nx - cx, ny - cy, 0).normalize();
      _normal.set(-_tangent.y, _tangent.x, 0).normalize();
      _binormal.set(0, 0, 1);

      for (let k = 0; k < radial; k++) {
        const theta = (k / radial) * Math.PI * 2;
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);
        const idx = (r * radial + k) * 3;
        pos[idx] = cx + (_normal.x * cosT + _binormal.x * sinT) * radius;
        pos[idx + 1] = cy + (_normal.y * cosT + _binormal.y * sinT) * radius;
        pos[idx + 2] = (_normal.z * cosT + _binormal.z * sinT) * radius;
      }
    }

    const attr = this.mouthGeometry.attributes.position as THREE.BufferAttribute;
    attr.needsUpdate = true;
    this.mouthGeometry.computeVertexNormals();
  }

  public updateElasticLimb(
    target: 'leftArm' | 'rightArm' | 'leftLeg' | 'rightLeg' | 'leftAntenna' | 'rightAntenna',
    startLocal: THREE.Vector3,
    midLocal: THREE.Vector3,
    endLocal: THREE.Vector3,
    stretchRatio = 1
  ): void {
    const tube = this[target];
    const { rings, radialSegments, positions, baseRadius } = tube;
    const thinFactor = 1 / Math.sqrt(Math.max(0.85, stretchRatio));

    for (let r = 0; r < rings; r++) {
      const t = r / (rings - 1);
      const omt = 1 - t;

      _pt.set(
        omt * omt * startLocal.x + 2 * omt * t * midLocal.x + t * t * endLocal.x,
        omt * omt * startLocal.y + 2 * omt * t * midLocal.y + t * t * endLocal.y,
        omt * omt * startLocal.z + 2 * omt * t * midLocal.z + t * t * endLocal.z
      );

      _tangent.set(
        2 * omt * (midLocal.x - startLocal.x) + 2 * t * (endLocal.x - midLocal.x),
        2 * omt * (midLocal.y - startLocal.y) + 2 * t * (endLocal.y - midLocal.y),
        2 * omt * (midLocal.z - startLocal.z) + 2 * t * (endLocal.z - midLocal.z)
      );
      if (_tangent.lengthSq() < 1e-6) _tangent.set(0, -1, 0);
      else _tangent.normalize();

      const ref = Math.abs(_tangent.dot(_upFallback)) > 0.92 ? _upAlt : _upFallback;
      _normal.crossVectors(ref, _tangent).normalize();
      _binormal.crossVectors(_tangent, _normal).normalize();

      const middleThin = 1 - Math.sin(t * Math.PI) * 0.22;
      const radius = baseRadius * middleThin * THREE.MathUtils.lerp(1, thinFactor, Math.sin(t * Math.PI));

      for (let s = 0; s < radialSegments; s++) {
        const ang = (s / radialSegments) * Math.PI * 2;
        const cosA = Math.cos(ang);
        const sinA = Math.sin(ang);
        const idx = (r * radialSegments + s) * 3;
        positions[idx] = _pt.x + (_normal.x * cosA + _binormal.x * sinA) * radius;
        positions[idx + 1] = _pt.y + (_normal.y * cosA + _binormal.y * sinA) * radius;
        positions[idx + 2] = _pt.z + (_normal.z * cosA + _binormal.z * sinA) * radius;
      }
    }

    const attr = tube.geometry.attributes.position as THREE.BufferAttribute;
    attr.needsUpdate = true;
    tube.geometry.computeVertexNormals();
    tube.tipMesh.position.copy(endLocal);

    if (target === 'leftArm') this.leftArmHitMesh.position.copy(endLocal);
    if (target === 'rightArm') this.rightArmHitMesh.position.copy(endLocal);
    if (target === 'leftLeg') this.leftLegHitMesh.position.copy(endLocal);
    if (target === 'rightLeg') this.rightLegHitMesh.position.copy(endLocal);
  }

  public getSquashVector(): THREE.Vector3 {
    return this.squashSpring;
  }

  public getPullInfo(): { anchor: THREE.Vector3; dir: THREE.Vector3; mag: number } {
    return {
      anchor: this.pullAnchorLocal,
      dir: this.pullDirLocal,
      mag: this.pullMagnitude
    };
  }
}

export function computeDeformedSocket(
  baseX: number,
  baseY: number,
  baseZ: number,
  squash: THREE.Vector3,
  pullAnchor: THREE.Vector3,
  pullDir: THREE.Vector3,
  pullMag: number,
  out: THREE.Vector3
): THREE.Vector3 {
  out.set(baseX * squash.x, baseY * squash.y, baseZ * squash.z);
  if (pullMag > 0.005) {
    _vA.set(baseX - pullAnchor.x, baseY - pullAnchor.y, baseZ - pullAnchor.z);
    const w = Math.exp(-_vA.length() * 1.55);
    out.addScaledVector(pullDir, pullMag * w);
  }
  return out;
}

export function lerpMidpoint(
  start: THREE.Vector3,
  end: THREE.Vector3,
  sagX: number,
  sagY: number,
  sagZ: number,
  out: THREE.Vector3
): THREE.Vector3 {
  _vB.copy(start).add(end).multiplyScalar(0.5);
  _vB.x += sagX;
  _vB.y += sagY;
  _vB.z += sagZ;
  return out.copy(_vB);
}
