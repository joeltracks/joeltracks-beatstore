export const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, value));
export const damp = (value, target, rate, dt) => target + (value - target) * Math.exp(-rate * dt);
export const smooth = value => { const t = clamp(value); return t * t * (3 - 2 * t); };

export function loadImage(url, signal) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const finish = callback => {
      signal.removeEventListener('abort', abort);
      image.onload = image.onerror = null;
      callback();
    };
    const abort = () => finish(() => {
      image.removeAttribute('src');
      reject(new DOMException('Effect stopped', 'AbortError'));
    });
    if (!url || signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    image.crossOrigin = 'anonymous';
    image.onload = () => finish(() => resolve(image));
    image.onerror = () => finish(() => reject(new Error('Artwork could not be loaded')));
    image.src = url;
  });
}

export function artwork(root) {
  return [...root.querySelectorAll('img[data-fx-image]')].map(img => img.currentSrc || img.src);
}

export async function photo(ctx, url, limit = 1024) {
  const image = await loadImage(url, ctx.signal);
  const scale = Math.min(1, limit / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvasTexture(ctx, canvas);
}

export function canvasTexture(ctx, canvas) {
  const texture = ctx.keep(new ctx.THREE.CanvasTexture(canvas));
  texture.colorSpace = ctx.THREE.SRGBColorSpace;
  return texture;
}

export function camera2D(THREE) {
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .01, 100);
  camera.position.z = 4;
  return camera;
}

export function camera3D(THREE, z, fov = 42) {
  const camera = new THREE.PerspectiveCamera(fov, 1, .05, 140);
  camera.position.z = z;
  return camera;
}

export function fitCamera(camera, width, height, baseAspect = 1.55) {
  camera.aspect = width / height;
  const baseFov = camera.userData.baseFov ??= camera.fov;
  camera.fov = 360 / Math.PI * Math.atan(Math.tan(baseFov * Math.PI / 360) *
    Math.max(1, baseAspect / camera.aspect));
  camera.updateProjectionMatrix();
}

export const flatVertex = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const coverGLSL = `
  vec2 coverUV(vec2 uv, float frame, float image) {
    return (uv - .5) * vec2(min(1., frame / image), min(1., image / frame)) + .5;
  }
`;

export function plane(ctx, material, width = 2, height = 2, xSegments = 1, ySegments = 1) {
  const mesh = new ctx.THREE.Mesh(ctx.keep(new ctx.THREE.PlaneGeometry(width, height, xSegments, ySegments)), material);
  ctx.scene.add(mesh);
  return mesh;
}

export function shader(ctx, uniforms, fragment, vertex = flatVertex, options = {}) {
  return ctx.keep(new ctx.THREE.ShaderMaterial({
    uniforms, vertexShader: vertex, fragmentShader: fragment, ...options
  }));
}

export function buttonActions(ctx, callback) {
  ctx.on(ctx.root, 'click', event => {
    const button = event.target.closest('[data-fx-action]');
    if (button && ctx.root.contains(button)) {
      callback(button.dataset.fxAction, button);
      ctx.wake();
    }
  });
}

export function pointerUV(element, event) {
  const rect = element.getBoundingClientRect();
  return { x: clamp((event.clientX - rect.left) / rect.width),
    y: clamp(1 - (event.clientY - rect.top) / rect.height) };
}
