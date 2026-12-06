import { artwork, camera2D, coverGLSL, damp, photo, pointerUV, shader } from '../support.js';

// [data-fx="scatter"] uses the first img[data-fx-image] in its stage.
export async function mount(ctx) {
  const { THREE, stage } = ctx;
  const image = await photo(ctx, artwork(ctx.root)[0]);
  const count = 90000, columns = 400, rows = Math.ceil(count / columns);
  const geometry = ctx.keep(new THREE.BufferGeometry());
  // Only a draw count. gl_VertexID generates the grid; the vertex shader samples its colors.
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  const trail = Array.from({ length: 5 }, () => new THREE.Vector4(-4, -4, -99, 0));
  const uniforms = {
    image: { value: image }, imageAspect: { value: image.image.width / image.image.height },
    frame: { value: 1 }, time: { value: 0 }, pointSize: { value: 2 }, trail: { value: trail },
    cursor: { value: new THREE.Vector3(-4, -4, 0) }
  };
  const material = shader(ctx, uniforms, `
    in vec3 rgb;
    out vec4 outColor;
    void main() {
      outColor = vec4(rgb, 1.);
      outColor = linearToOutputTexel(outColor);
    }
  `, `
    uniform sampler2D image;
    uniform float frame, imageAspect, time, pointSize;
    uniform vec4 trail[5];
    uniform vec3 cursor;
    out vec3 rgb;
    ${coverGLSL}
    void main() {
      int id = gl_VertexID;
      vec2 home = (vec2(float(id % ${columns}), float(id / ${columns})) + .5) / vec2(${columns}., ${rows}.);
      rgb = texture(image, coverUV(home, frame, imageAspect)).rgb;
      vec2 fromCursor = (home - cursor.xy) * vec2(frame, 1.);
      float distance = length(fromCursor);
      vec2 shift = fromCursor / max(.023, distance) * (1. - smoothstep(0., .21, distance)) * cursor.z * .13;
      for (int i = 0; i < 5; i++) {
        vec2 delta = (home - trail[i].xy) * vec2(frame, 1.);
        float age = max(0., time - trail[i].z);
        float spring = exp(-age * 7.) * cos(age * 16.);
        float push = 1. - smoothstep(0., .21, length(delta));
        shift += delta / max(.023, length(delta)) * push * spring * trail[i].w * .13;
      }
      shift /= vec2(frame, 1.);
      gl_Position = vec4((home + clamp(shift, -.22, .22)) * 2. - 1., 0., 1.);
      gl_PointSize = pointSize;
    }
  `, { glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  ctx.scene.add(points);
  const camera = camera2D(THREE);
  let trailIndex = 0, lastPaint = -99, hovering = false, position, moved = false, released = false;
  const paint = (event, down = false) => {
    if (event.pointerType === 'touch' && !down && !event.buttons) return;
    position = pointerUV(stage, event);
    hovering = true;
    moved = true;
    ctx.wake();
  };
  ctx.on(stage, 'pointermove', paint, { passive: true });
  ctx.on(stage, 'pointerdown', event => paint(event, true), { passive: true });
  for (const name of ['pointerleave', 'pointercancel', 'pointerup']) {
    ctx.on(stage, name, event => {
      if (name === 'pointerup' && event.pointerType !== 'touch') return;
      released = hovering;
      hovering = false;
      ctx.wake();
    });
  }
  return {
    camera,
    resize(width, height) {
      uniforms.frame.value = width / height;
      const canvas = stage.querySelector('.jtfx-canvas');
      uniforms.pointSize.value = Math.max(1, Math.ceil(Math.max(canvas.width / columns, canvas.height / rows)));
    },
    update({ now, dt }) {
      const time = now / 1000;
      uniforms.time.value = time;
      const cursor = uniforms.cursor.value;
      if (moved && position && time - lastPaint >= .04) {
        if (cursor.z > .01) trail[trailIndex].set(cursor.x, cursor.y, time, .38);
        trailIndex = (trailIndex + 1) % trail.length;
        cursor.x = position.x;
        cursor.y = position.y;
        lastPaint = time;
        moved = false;
      }
      if (released && cursor.z > .01) {
        trail[trailIndex].set(cursor.x, cursor.y, time, cursor.z * .4);
        trailIndex = (trailIndex + 1) % trail.length;
        lastPaint = time;
      }
      released = false;
      const target = hovering ? .78 : 0;
      cursor.z = damp(cursor.z, target, hovering ? 21 : 13, dt);
      return moved || Math.abs(cursor.z - target) > .003 || time - lastPaint < 1.05;
    }
  };
}
