import { artwork, buttonActions, camera2D, coverGLSL, photo, plane, pointerUV, shader } from '../support.js';

// [data-fx="blueprint"] paints a persistent, low-resolution brush mask over img[data-fx-image].
export async function mount(ctx) {
  const { THREE, stage } = ctx;
  const image = await photo(ctx, artwork(ctx.root)[0]);
  const mask = document.createElement('canvas');
  const brush = document.createElement('canvas');
  brush.width = brush.height = 64;
  const stamp = brush.getContext('2d');
  const gradient = stamp.createRadialGradient(32, 32, 6, 32, 32, 31);
  gradient.addColorStop(0, '#fff');
  gradient.addColorStop(.45, '#fffe');
  gradient.addColorStop(1, '#fff0');
  stamp.fillStyle = gradient;
  stamp.fillRect(0, 0, 64, 64);
  const draw = mask.getContext('2d');
  const texture = ctx.keep(new THREE.CanvasTexture(mask));
  const u = {
    image: { value: image }, mask: { value: texture }, aspect: { value: 1 },
    imageAspect: { value: image.image.width / image.image.height }, time: { value: 0 }
  };
  plane(ctx, shader(ctx, u, `
    uniform sampler2D image, mask;
    uniform float aspect, imageAspect, time;
    varying vec2 vUv;
    ${coverGLSL}
    void main() {
      vec2 warp = vec2(sin(vUv.y * 62. + time * 3.), cos(vUv.x * 57. - time * 2.)) * .009;
      float paint = smoothstep(.13, .65, texture2D(mask, vUv + warp).a);
      vec3 color = texture2D(image, coverUV(vUv, aspect, imageAspect)).rgb;
      vec2 gridUV = vUv * vec2(aspect, 1.) * 30.;
      float grid = step(.96, max(fract(gridUV.x), fract(gridUV.y)));
      vec3 blueprint = vec3(.012, .054, .069) + grid * .02 + dot(color, vec3(.22,.67,.11)) * vec3(.04,.14,.17);
      gl_FragColor = vec4(mix(blueprint, color, paint), 1.);
      #include <colorspace_fragment>
    }
  `));
  let next, previous, drawnAt = -99;
  const move = event => {
    if (event.pointerType === 'touch' && !event.buttons && event.type !== 'pointerdown') return;
    next = pointerUV(stage, event);
    ctx.wake();
  };
  ctx.on(stage, 'pointerdown', move, { passive: true });
  ctx.on(stage, 'pointermove', move, { passive: true });
  for (const name of ['pointerleave', 'pointercancel', 'pointerup']) ctx.on(stage, name, () => { previous = null; });
  buttonActions(ctx, action => {
    if (action === 'clear') draw.clearRect(0, 0, mask.width, mask.height);
    if (action === 'reveal') { draw.fillStyle = '#fff'; draw.fillRect(0, 0, mask.width, mask.height); }
    texture.needsUpdate = true;
  });
  return {
    camera: camera2D(THREE),
    resize(width, height) {
      u.aspect.value = width / height;
      if (mask.width === 300 && mask.height === 150) {
        mask.width = ctx.compact ? 192 : 320;
        mask.height = Math.max(64, Math.round(mask.width / u.aspect.value));
        texture.needsUpdate = true;
      }
    },
    update({ now }) {
      if (next) {
        const from = previous || next;
        const distance = Math.hypot((next.x - from.x) * mask.width, (next.y - from.y) * mask.height);
        const size = mask.height * .26;
        const steps = Math.max(1, Math.min(32, Math.ceil(distance / Math.max(2, size * .22))));
        for (let i = 1; i <= steps; i++) {
          const x = from.x + (next.x - from.x) * i / steps;
          const y = from.y + (next.y - from.y) * i / steps;
          draw.drawImage(brush, x * mask.width - size / 2, (1 - y) * mask.height - size / 2, size, size);
        }
        previous = next;
        next = null;
        texture.needsUpdate = true;
        drawnAt = now;
      }
      u.time.value = now / 1000;
      return now - drawnAt < 450;
    }
  };
}
