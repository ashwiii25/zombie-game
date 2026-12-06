import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export const FIXED_DT = 1 / 60;
const MAX_FRAME_DT = 0.05;

export interface EngineCallbacks {
  onFixedUpdate: (fixedDt: number) => void;
  onFrameUpdate: (dt: number, elapsed: number) => void;
}

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

export class Engine {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly isSoftwareGl: boolean;

  private readonly container: HTMLElement;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private callbacks: EngineCallbacks | null = null;
  private renderDelegate: (() => void) | null = null;
  private resizeDelegate: ((w: number, h: number) => void) | null = null;
  private pointerLockErrorCallbacks: Array<() => void> = [];

  private running = false;
  private disposed = false;
  private contextLost = false;
  private frameHandle = 0;
  private isTimeoutHandle = false;
  private lastTimestamp = 0;
  private accumulator = 0;
  private elapsed = 0;

  private readonly onResizeBound: () => void;
  private readonly onContextLostBound: (e: Event) => void;
  private readonly onContextRestoredBound: () => void;
  private readonly onPointerLockErrorBound: () => void;

  constructor(container: HTMLElement) {
    this.container = container;
    this.isSoftwareGl = detectSoftwareWebGL();

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x06090c);
    this.scene.fog = new THREE.FogExp2(0x06090c, 0.115);

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    this.camera = new THREE.PerspectiveCamera(72, width / height, 0.08, 45);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 1.5)
    );
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    // Procedural RoomEnvironment for crisp wet-floor and brushed-steel specular reflections
    const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.envRenderTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envRenderTarget.texture;
    this.scene.environmentIntensity = 0.22;
    roomEnv.dispose();
    pmremGenerator.dispose();

    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.container.appendChild(this.renderer.domElement);

    this.onResizeBound = this.handleResize.bind(this);
    this.onContextLostBound = this.handleContextLost.bind(this);
    this.onContextRestoredBound = this.handleContextRestored.bind(this);
    this.onPointerLockErrorBound = this.handlePointerLockError.bind(this);

    window.addEventListener('resize', this.onResizeBound);
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLostBound);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onContextRestoredBound);
    document.addEventListener('pointerlockerror', this.onPointerLockErrorBound);
  }

  public setRenderPipeline(renderFn: () => void, resizeFn: (w: number, h: number) => void): void {
    this.renderDelegate = renderFn;
    this.resizeDelegate = resizeFn;
    resizeFn(Math.max(this.container.clientWidth, 1), Math.max(this.container.clientHeight, 1));
  }

  public setFov(fov: number): void {
    const clamped = Math.max(60, Math.min(95, fov));
    if (Math.abs(this.camera.fov - clamped) > 0.05) {
      this.camera.fov = clamped;
      this.camera.updateProjectionMatrix();
    }
  }

  public onPointerLockError(cb: () => void): () => void {
    this.pointerLockErrorCallbacks.push(cb);
    return () => {
      const idx = this.pointerLockErrorCallbacks.indexOf(cb);
      if (idx !== -1) this.pointerLockErrorCallbacks.splice(idx, 1);
    };
  }

  public prewarmShaders(): void {
    if (!this.isSoftwareGl && !this.contextLost) {
      this.renderer.compile(this.scene, this.camera);
    }
  }

  public start(callbacks: EngineCallbacks): void {
    if (this.running || this.disposed) return;
    this.callbacks = callbacks;
    this.running = true;
    this.lastTimestamp = performance.now();
    this.accumulator = 0;
    this.scheduleNextTick();
  }

  public stop(): void {
    this.running = false;
    this.cancelScheduledTick();
  }

  /**
   * Safely acquires PointerLock without uncaught Promise rejections across browsers.
   */
  public requestPointerLock(onFailure?: () => void): void {
    if (this.disposed) return;
    const target = this.renderer.domElement;
    if (document.pointerLockElement === target) return;
    if (typeof target.requestPointerLock !== 'function') {
      onFailure?.();
      return;
    }

    try {
      const maybePromise = target.requestPointerLock() as unknown as Promise<void> | undefined;
      if (maybePromise && typeof maybePromise.catch === 'function') {
        maybePromise.catch(() => {
          onFailure?.();
        });
      }
    } catch {
      onFailure?.();
    }
  }

  public exitPointerLock(): void {
    if (document.pointerLockElement && typeof document.exitPointerLock === 'function') {
      try {
        document.exitPointerLock();
      } catch {
        // ignore
      }
    }
  }

  public getDrawCalls(): number {
    return this.renderer.info.render.calls;
  }

  private scheduleNextTick(): void {
    if (!this.running || this.disposed) return;
    if (this.isSoftwareGl) {
      this.afterDraw(() => this.tick(performance.now()));
    } else {
      this.isTimeoutHandle = false;
      this.frameHandle = window.requestAnimationFrame((ts) => this.tick(ts));
    }
  }

  private cancelScheduledTick(): void {
    if (this.frameHandle !== 0) {
      if (this.isTimeoutHandle) {
        window.clearTimeout(this.frameHandle);
      } else {
        window.cancelAnimationFrame(this.frameHandle);
      }
      this.frameHandle = 0;
    }
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.isTimeoutHandle = true;
      this.frameHandle = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (!this.running || this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
      if (state === gl.UNSIGNALED) {
        this.isTimeoutHandle = true;
        this.frameHandle = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.isTimeoutHandle = true;
        this.frameHandle = window.setTimeout(cb, 80);
      }
    };
    this.isTimeoutHandle = true;
    this.frameHandle = window.setTimeout(poll, 5);
  }

  private tick(now: number): void {
    if (!this.running || this.disposed) return;

    const rawDt = (now - this.lastTimestamp) * 0.001;
    this.lastTimestamp = now;
    // Clamp dt <= 0.05s to avoid spiral-of-death or tab-switch jumps
    const dt = rawDt > MAX_FRAME_DT ? MAX_FRAME_DT : rawDt < 0 ? 0 : rawDt;
    this.elapsed += dt;
    this.accumulator += dt;

    if (this.callbacks) {
      let steps = 0;
      while (this.accumulator >= FIXED_DT && steps < 4) {
        this.callbacks.onFixedUpdate(FIXED_DT);
        this.accumulator -= FIXED_DT;
        steps++;
      }
      if (this.accumulator > FIXED_DT) {
        this.accumulator = 0;
      }
      this.callbacks.onFrameUpdate(dt, this.elapsed);
    }

    if (!this.contextLost) {
      if (this.renderDelegate) {
        this.renderDelegate();
      } else {
        this.renderer.render(this.scene, this.camera);
      }
    }

    this.scheduleNextTick();
  }

  private handleResize(): void {
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 1.5)
    );
    this.resizeDelegate?.(width, height);
  }

  private handleContextLost(e: Event): void {
    e.preventDefault();
    this.contextLost = true;
  }

  private handleContextRestored(): void {
    this.contextLost = false;
  }

  private handlePointerLockError(): void {
    for (let i = 0; i < this.pointerLockErrorCallbacks.length; i++) {
      this.pointerLockErrorCallbacks[i]();
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stop();

    window.removeEventListener('resize', this.onResizeBound);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLostBound);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onContextRestoredBound);
    document.removeEventListener('pointerlockerror', this.onPointerLockErrorBound);

    this.exitPointerLock();

    this.scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.geometry?.dispose();
        const mat = mesh.material;
        if (Array.isArray(mat)) {
          for (let i = 0; i < mat.length; i++) mat[i].dispose();
        } else if (mat) {
          mat.dispose();
        }
      }
    });

    this.envRenderTarget?.dispose();
    this.envRenderTarget = null;

    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
