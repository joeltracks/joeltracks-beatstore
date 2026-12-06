import { artwork, camera2D, clamp, coverGLSL, photo, plane, shader, smooth } from '../support.js';

// [data-fx="portal"] animates the [data-fx-portal-letter] link to its local anchor.
export async function mount(ctx) {
  const { THREE, stage, root } = ctx;
  const link = root.querySelector('[data-fx-portal-letter]');
  if (!link?.getAttribute('href')?.startsWith('#')) throw new Error('Provide a headline letter link to the next section');
  const destination = document.getElementById(decodeURIComponent(link.hash.slice(1)));
  if (!destination) throw new Error('Portal destination was not found');
  const background = await photo(ctx, artwork(root)[0]);
  const glyph = document.createElement('canvas');
  glyph.width = glyph.height = 384;
  const draw = glyph.getContext('2d');
  draw.font = '900 290px system-ui';
  draw.fillStyle = '#fff';
  draw.textAlign = 'center';
  draw.textBaseline = 'middle';
  draw.fillText(link.textContent.trim(), 192, 203);
  const glyphMap = ctx.keep(new THREE.CanvasTexture(glyph));
  const u = {
    map: { value: background }, glyph: { value: glyphMap }, progress: { value: 0 },
    origin: { value: new THREE.Vector2(.5, .5) }, size: { value: new THREE.Vector2(.25, .35) },
    aspect: { value: 1 }, imageAspect: { value: background.image.width / background.image.height }
  };
  plane(ctx, shader(ctx, u, `
    uniform sampler2D map, glyph;
    uniform vec2 origin, size;
    uniform float progress, aspect, imageAspect;
    varying vec2 vUv;
    ${coverGLSL}
    void main() {
      float zoom = exp(progress * 5.2);
      vec2 center = mix(origin, vec2(.5), progress);
      vec2 letterUV = (vUv - center) / (zoom * size) + .5;
      float inBounds = step(0., letterUV.x) * step(0., letterUV.y) * step(letterUV.x, 1.) * step(letterUV.y, 1.);
      float letter = texture2D(glyph, letterUV).a * inBounds;
      float fill = smoothstep(.53, .94, progress);
      vec3 color = texture2D(map, coverUV((vUv - .5) * mix(1.18, 1., progress) + .5, aspect, imageAspect)).rgb;
      gl_FragColor = vec4(mix(vec3(.005,.01,.016), color, max(letter, fill)), smoothstep(0., .16, progress));
      #include <colorspace_fragment>
    }
  `, undefined, { transparent: true }));
  let elapsed = 0, playing = false;
  function enter() {
    playing = false;
    u.progress.value = 0;
    if (!link.isConnected || !destination.isConnected) return;
    destination.focus({ preventScroll: true });
    destination.scrollIntoView({ behavior: 'instant', block: 'start' });
  }
  // A click still reaches its destination if the performance guard interrupts the zoom.
  ctx.signal.addEventListener('abort', () => { if (playing) enter(); }, { once: true });
  ctx.on(link, 'click', event => {
    if (!root.hasAttribute('data-fx-active') || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    if (playing) return;
    const frame = stage.getBoundingClientRect(), letter = link.getBoundingClientRect();
    u.origin.value.set((letter.left - frame.left + letter.width / 2) / frame.width,
      1 - (letter.top - frame.top + letter.height / 2) / frame.height);
    u.size.value.set(letter.width * 1.8 / frame.width, letter.height * 1.3 / frame.height);
    elapsed = 0;
    playing = true;
    ctx.wake();
  });
  return {
    camera: camera2D(THREE),
    resize(w, h) { u.aspect.value = w / h; },
    update({ dt }) {
      if (!playing) return false;
      elapsed += dt;
      u.progress.value = smooth(clamp(elapsed / .85));
      if (elapsed >= .9) enter();
      return playing;
    }
  };
}
