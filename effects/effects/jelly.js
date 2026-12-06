import { camera2D, coverGLSL, damp, photo, plane, shader } from '../support.js';

// [data-fx="jelly"] bends each img[data-fx-image] inside its card; captions remain live DOM.
export async function mount(ctx) {
  const images = [...ctx.stage.querySelectorAll('img[data-fx-image]')];
  if (!images.length || images.length > 8) throw new Error('Jelly supports one to eight cards');
  const camera = camera2D(ctx.THREE);
  const cards = await Promise.all(images.map(async image => {
    const map = await photo(ctx, image.currentSrc || image.src, 640);
    const uniforms = { map: { value: map }, bend: { value: 0 }, frameAspect: { value: 1 },
      imageAspect: { value: map.image.width / map.image.height } };
    const material = shader(ctx, uniforms, `
      uniform sampler2D map;
      uniform float frameAspect, imageAspect;
      varying vec2 vUv;
      ${coverGLSL}
      void main() {
        gl_FragColor = texture2D(map, coverUV(vUv, frameAspect, imageAspect));
        #include <colorspace_fragment>
      }
    `, `
      uniform float bend;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 p = position;
        p.x *= 1. - abs(bend) * .14;
        p.y += (1. - p.x * p.x) * bend * .19;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.);
      }
    `, { depthTest: false });
    return { image, uniforms, mesh: plane(ctx, material, 2, 2, 24, 2) };
  }));
  let bend = 0;
  return {
    camera,
    resize(w, h) {
      const stage = ctx.stage.getBoundingClientRect();
      for (const { image, mesh, uniforms } of cards) {
        const box = image.getBoundingClientRect();
        mesh.scale.set(box.width / w, box.height / h, 1);
        mesh.position.set(2 * (box.left - stage.left + box.width / 2) / w - 1,
          1 - 2 * (box.top - stage.top + box.height / 2) / h, 0);
        uniforms.frameAspect.value = box.width / Math.max(1, box.height);
      }
    },
    update({ dt, velocity }) {
      const target = velocity / 4200;
      bend = damp(bend, target, 11, dt);
      for (const { uniforms } of cards) uniforms.bend.value = bend;
      return Math.abs(bend) > .003 || Math.abs(target) > .003;
    }
  };
}
