import * as THREE from 'three';
import type { ViewportBounds } from './types';

export interface FloatingRock {
  group: THREE.Group;
  colliderCenter: THREE.Vector3;
  topY: number;
  halfExtents: THREE.Vector3;
}

export class BugBuddyScene {
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly rockGroup: THREE.Group;

  private readonly rockBasePos = new THREE.Vector3();
  private readonly cameraBasePos = new THREE.Vector3(0, 0.12, 7.2);
  private readonly cameraCurrentPos = new THREE.Vector3(0, 0.12, 7.2);
  private readonly cameraTarget = new THREE.Vector3(0, 0.0, 0);
  private readonly bounds: ViewportBounds = {
    left: -4,
    right: 4,
    bottom: -3,
    top: 3,
    width: 8,
    height: 6
  };

  private readonly rockHalfExtents = new THREE.Vector3(0.98, 0.36, 0.88);
  private readonly pebbleA: THREE.Mesh;
  private readonly pebbleB: THREE.Mesh;
  private readonly groundShadowPlane: THREE.Mesh;
  private readonly keyLight: THREE.DirectionalLight;
  private elapsed = 0;

  private inspectYaw = 0;
  private inspectPitch = 0;
  private targetInspectYaw = 0;
  private targetInspectPitch = 0;
  private shakeIntensity = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.scene = new THREE.Scene();

    const width = Math.max(canvas.clientWidth, 1);
    const height = Math.max(canvas.clientHeight, 1);
    this.camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 60);
    this.camera.position.copy(this.cameraBasePos);
    this.camera.lookAt(this.cameraTarget);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    // 3-point stylized cartoon lighting.
    const hemi = new THREE.HemisphereLight(0xf3f8ff, 0x26303d, 1.08);
    this.scene.add(hemi);

    this.keyLight = new THREE.DirectionalLight(0xfffaf0, 1.95);
    this.keyLight.position.set(4.2, 7.2, 6.4);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 1;
    this.keyLight.shadow.camera.far = 25;
    this.keyLight.shadow.camera.left = -6;
    this.keyLight.shadow.camera.right = 6;
    this.keyLight.shadow.camera.top = 6;
    this.keyLight.shadow.camera.bottom = -6;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.radius = 3.5;
    this.scene.add(this.keyLight);

    const rimLight = new THREE.DirectionalLight(0x7be0ff, 0.85);
    rimLight.position.set(-5.0, 2.8, -4.5);
    this.scene.add(rimLight);

    const bounceLight = new THREE.DirectionalLight(0xffb5a7, 0.35);
    bounceLight.position.set(0.5, -5.0, 3.0);
    this.scene.add(bounceLight);

    // Floating rock in bottom-right corner.
    const { group, pebbleA, pebbleB } = this.buildFloatingRock();
    this.rockGroup = group;
    this.pebbleA = pebbleA;
    this.pebbleB = pebbleB;
    this.scene.add(this.rockGroup);

    // Subtle ground shadow catcher.
    const shadowGeo = new THREE.PlaneGeometry(30, 14);
    const shadowMat = new THREE.ShadowMaterial({ opacity: 0.16 });
    this.groundShadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
    this.groundShadowPlane.rotation.x = -Math.PI / 2;
    this.groundShadowPlane.receiveShadow = true;
    this.scene.add(this.groundShadowPlane);

    this.updateViewportMetrics(width, height);
  }

  private buildFloatingRock(): {
    group: THREE.Group;
    pebbleA: THREE.Mesh;
    pebbleB: THREE.Mesh;
  } {
    const group = new THREE.Group();

    const rockGeo = new THREE.IcosahedronGeometry(1.06, 1);
    const pos = rockGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);

      if (y > 0.3) {
        y = 0.3 + (y - 0.3) * 0.22;
      } else if (y < -0.15) {
        const taper = 1.0 - Math.min(0.45, (-y - 0.15) * 0.55);
        x *= taper;
        z *= taper;
        y *= 0.88;
      }

      const n = Math.sin(x * 3.7 + z * 2.3) * 0.06 + Math.cos(y * 4.1 - x * 1.9) * 0.04;
      x *= 1.02 + n;
      z *= 0.9 + n;
      pos.setXYZ(i, x, y, z);
    }
    rockGeo.computeVertexNormals();

    const rockMat = new THREE.MeshStandardMaterial({
      color: 0x526071,
      roughness: 0.88,
      metalness: 0.06,
      flatShading: true
    });
    const rockMesh = new THREE.Mesh(rockGeo, rockMat);
    rockMesh.castShadow = true;
    rockMesh.receiveShadow = true;
    group.add(rockMesh);

    const mossGeo = new THREE.CylinderGeometry(0.82, 0.9, 0.1, 9);
    const mossPos = mossGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < mossPos.count; i++) {
      const mx = mossPos.getX(i);
      const my = mossPos.getY(i);
      const mz = mossPos.getZ(i);
      const jitter = Math.sin(mx * 4.2 + mz * 3.1) * 0.035;
      mossPos.setXYZ(i, mx + jitter, my, mz + jitter * 0.8);
    }
    mossGeo.computeVertexNormals();

    const mossMat = new THREE.MeshStandardMaterial({
      color: 0x3b6e61,
      roughness: 0.92,
      metalness: 0.02,
      flatShading: true
    });
    const mossMesh = new THREE.Mesh(mossGeo, mossMat);
    mossMesh.position.y = 0.33;
    mossMesh.receiveShadow = true;
    mossMesh.castShadow = true;
    group.add(mossMesh);

    const pebbleGeo = new THREE.DodecahedronGeometry(0.145, 0);
    const pebbleMat = new THREE.MeshStandardMaterial({
      color: 0x465362,
      roughness: 0.9,
      flatShading: true
    });
    const pebbleA = new THREE.Mesh(pebbleGeo, pebbleMat);
    pebbleA.position.set(-0.58, -0.76, 0.18);
    pebbleA.scale.set(1.1, 0.8, 0.9);
    group.add(pebbleA);

    const pebbleB = new THREE.Mesh(pebbleGeo, pebbleMat);
    pebbleB.position.set(0.48, -0.88, -0.15);
    pebbleB.scale.set(0.72, 0.62, 0.72);
    group.add(pebbleB);

    return { group, pebbleA, pebbleB };
  }

  public orbitBy(deltaX: number, deltaY: number): void {
    this.targetInspectYaw = THREE.MathUtils.clamp(
      this.targetInspectYaw - deltaX * 0.0085,
      -Math.PI,
      Math.PI
    );
    this.targetInspectPitch = THREE.MathUtils.clamp(
      this.targetInspectPitch + deltaY * 0.0065,
      -0.48,
      0.62
    );
  }

  public resetCameraOrbit(): void {
    this.targetInspectYaw = 0;
    this.targetInspectPitch = 0;
  }

  public isOrbited(): boolean {
    return Math.abs(this.targetInspectYaw) > 0.02 || Math.abs(this.targetInspectPitch) > 0.02;
  }

  public addCameraShake(amount: number): void {
    this.shakeIntensity = Math.min(0.28, this.shakeIntensity + amount);
  }

  public clearCameraShake(): void {
    this.shakeIntensity = 0;
  }

  public resize(width: number, height: number): void {
    const safeW = Math.max(width, 1);
    const safeH = Math.max(height, 1);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(safeW, safeH, false);
    this.camera.aspect = safeW / safeH;
    this.camera.updateProjectionMatrix();
    this.updateViewportMetrics(safeW, safeH);
  }

  private updateViewportMetrics(width: number, height: number): void {
    const aspect = width / height;
    const vFovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const tanHalf = Math.tan(vFovRad / 2);

    // Closer framing so BugBuddy feels chunky, expressive, and prominent in the editor tab.
    const desiredMinHeight = 4.6;
    const desiredMinWidth = 4.5;
    const distForHeight = desiredMinHeight / (2 * tanHalf);
    const distForWidth = desiredMinWidth / (2 * tanHalf * Math.max(aspect, 0.35));
    const camZ = Math.max(6.8, Math.min(13.2, Math.max(distForHeight, distForWidth)));

    this.cameraBasePos.set(0, 0.1, camZ);
    const halfH = camZ * tanHalf;
    const halfW = halfH * aspect;

    this.bounds.left = -halfW;
    this.bounds.right = halfW;
    this.bounds.bottom = this.cameraBasePos.y - halfH;
    this.bounds.top = this.cameraBasePos.y + halfH;
    this.bounds.width = halfW * 2;
    this.bounds.height = halfH * 2;

    // Anchor floating rock cleanly in the bottom-right corner.
    const rockMarginX = Math.min(1.38, Math.max(0.98, this.bounds.width * 0.18));
    const rockMarginY = Math.min(0.86, Math.max(0.66, this.bounds.height * 0.14));
    const rockX = this.bounds.right - rockMarginX;
    const rockY = this.bounds.bottom + rockMarginY;

    this.rockBasePos.set(rockX, rockY, 0);
    this.rockGroup.position.copy(this.rockBasePos);
    this.groundShadowPlane.position.set(0, this.bounds.bottom + 0.02, 0);
  }

  public getBounds(): ViewportBounds {
    return this.bounds;
  }

  public getRockInfo(): FloatingRock {
    return {
      group: this.rockGroup,
      colliderCenter: new THREE.Vector3(this.rockBasePos.x, this.rockBasePos.y + 0.04, 0),
      topY: this.rockBasePos.y + 0.39,
      halfExtents: this.rockHalfExtents
    };
  }

  public getBuddyRestPosition(): THREE.Vector3 {
    const rock = this.getRockInfo();
    return new THREE.Vector3(rock.colliderCenter.x, rock.topY + 0.78, 0);
  }

  public update(dt: number, buddyWorldPos: THREE.Vector3): void {
    this.elapsed += dt;

    const bob = Math.sin(this.elapsed * 1.45) * 0.032;
    this.rockGroup.position.set(
      this.rockBasePos.x,
      this.rockBasePos.y + bob,
      this.rockBasePos.z
    );
    this.pebbleA.position.y = -0.76 + Math.sin(this.elapsed * 2.1 + 0.8) * 0.045;
    this.pebbleB.position.y = -0.88 + Math.cos(this.elapsed * 1.8 + 1.5) * 0.035;

    const orbitLerp = 1 - Math.exp(-8.0 * dt);
    this.inspectYaw = THREE.MathUtils.lerp(this.inspectYaw, this.targetInspectYaw, orbitLerp);
    this.inspectPitch = THREE.MathUtils.lerp(this.inspectPitch, this.targetInspectPitch, orbitLerp);

    // Decay camera micro-shake.
    this.shakeIntensity *= Math.exp(-14 * dt);
    const sx = (Math.random() - 0.5) * 2 * this.shakeIntensity;
    const sy = (Math.random() - 0.5) * 2 * this.shakeIntensity;

    const radius = this.cameraBasePos.z;
    const orbiting = Math.abs(this.inspectYaw) > 0.015 || Math.abs(this.inspectPitch) > 0.015;
    const pivotX = orbiting ? buddyWorldPos.x * 0.72 : buddyWorldPos.x * 0.09;
    const pivotY = orbiting ? buddyWorldPos.y * 0.65 : buddyWorldPos.y * 0.07;

    const dist = orbiting ? Math.max(5.2, radius * 0.76) : radius;
    const desiredCamX = pivotX + Math.sin(this.inspectYaw) * Math.cos(this.inspectPitch) * dist;
    const desiredCamY = pivotY + 0.1 + Math.sin(this.inspectPitch) * dist;
    const desiredCamZ = Math.cos(this.inspectYaw) * Math.cos(this.inspectPitch) * dist;

    const lerpFactor = 1 - Math.exp(-6.5 * dt);
    this.cameraCurrentPos.x = THREE.MathUtils.lerp(this.cameraCurrentPos.x, desiredCamX, lerpFactor);
    this.cameraCurrentPos.y = THREE.MathUtils.lerp(this.cameraCurrentPos.y, desiredCamY, lerpFactor);
    this.cameraCurrentPos.z = THREE.MathUtils.lerp(this.cameraCurrentPos.z, desiredCamZ, lerpFactor);

    this.camera.position.set(
      this.cameraCurrentPos.x + sx,
      this.cameraCurrentPos.y + sy,
      this.cameraCurrentPos.z
    );
    this.cameraTarget.set(pivotX * (orbiting ? 1 : 0.6), pivotY * (orbiting ? 1 : 0.6), 0);
    this.camera.lookAt(this.cameraTarget);
  }

  public render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  public dispose(): void {
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });
    this.renderer.dispose();
  }
}
