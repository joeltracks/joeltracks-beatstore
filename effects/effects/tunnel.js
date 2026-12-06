import { artwork, buttonActions, camera3D, clamp, damp, fitCamera, photo, shader } from '../support.js';

// [data-fx="tunnel"] uses up to twelve img[data-fx-image] for the fly-through.
export async function mount(ctx) {
  const { THREE, scene } = ctx;
  const urls = artwork(ctx.root).slice(0, ctx.compact ? 8 : 12);
  if (!urls.length) throw new Error('Provide tunnel photos');
  const maps = await Promise.all(urls.map(url => photo(ctx, url, 640)));
  const camera = camera3D(THREE, 0, 58);
  const geometry = ctx.keep(new THREE.PlaneGeometry(1, 1));
  const depth = 48, count = ctx.compact ? 12 : 20;
  const panels = Array.from({ length: count }, (_, index) => {
    const map = maps[index % maps.length], speed = { value: 0 }, axis = { value: new THREE.Vector2() };
    const material = shader(ctx, { map: { value: map }, speed, axis }, `
      uniform sampler2D map;
      uniform float speed;
      uniform vec2 axis;
      varying vec2 vUv;
      void main() {
        vec2 blur = axis * speed * .13;
        vec3 rgb = texture2D(map, vUv).rgb * .48
          + texture2D(map, clamp(vUv + blur, 0., 1.)).rgb * .27
          + texture2D(map, clamp(vUv - blur * .71, 0., 1.)).rgb * .25;
        gl_FragColor = vec4(rgb, 1.);
        #include <colorspace_fragment>
      }
    `);
    const mesh = new THREE.Mesh(geometry, material);
    const angle = index * 2.399963;
    const x = Math.cos(angle), y = Math.sin(angle);
    mesh.scale.set(3.5, 3.5 * map.image.height / map.image.width, 1);
    mesh.position.set(x * 4.2, y * 2.65, -index * depth / count - 1.5);
    mesh.rotation.z = angle * .12;
    axis.value.set(x, y);
    scene.add(mesh);
    return { mesh, speed };
  });
  let running = false, pace = 12, speed = 0;
  buttonActions(ctx, action => {
    if (action === 'fly') running = true;
    if (action === 'pause') running = false;
    if (action === 'faster') { pace = clamp(pace + 6, 6, 30); running = true; }
    if (action === 'slower') { pace = clamp(pace - 6, 6, 30); running = true; }
  });
  return {
    camera,
    resize: (w, h) => fitCamera(camera, w, h, 1.2),
    update({ dt }) {
      speed = damp(speed, running ? pace : 0, 3, dt);
      for (const panel of panels) {
        panel.mesh.position.z += speed * dt;
        if (panel.mesh.position.z >= -1.45) panel.mesh.position.z -= depth;
        panel.speed.value = clamp(speed / 30);
      }
      return running || speed > .025;
    }
  };
}
