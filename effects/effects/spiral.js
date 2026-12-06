import { artwork, buttonActions, camera3D, clamp, damp, fitCamera, photo } from '../support.js';

// [data-fx="spiral"] lays out img[data-fx-image] along a draggable 3D helix.
export async function mount(ctx) {
  const { THREE, scene, stage } = ctx;
  const urls = artwork(ctx.root).slice(0, ctx.compact ? 9 : 14);
  if (!urls.length) throw new Error('Provide spiral photos');
  const maps = await Promise.all(urls.map(url => photo(ctx, url, 640)));
  const camera = camera3D(THREE, 11, 40);
  const geometry = ctx.keep(new THREE.PlaneGeometry(1, 1));
  const frames = maps.map(map => {
    const mesh = new THREE.Mesh(geometry, ctx.keep(new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide })));
    mesh.scale.set(2.4, 2.4 * map.image.height / map.image.width, 1);
    scene.add(mesh);
    return mesh;
  });
  let desired = 0, rotation = 0, drag;
  buttonActions(ctx, action => {
    if (action === 'left') desired -= .72;
    if (action === 'right') desired += .72;
  });
  ctx.on(stage, 'pointerdown', event => {
    if (drag || event.button !== 0) return;
    drag = { id: event.pointerId, x: event.clientX, velocity: 0, time: event.timeStamp };
    stage.setPointerCapture(event.pointerId);
  });
  ctx.on(stage, 'pointermove', event => {
    if (!drag || drag.id !== event.pointerId) return;
    const delta = (event.clientX - drag.x) * .012;
    desired += delta;
    drag.velocity = delta / Math.max(8, event.timeStamp - drag.time);
    drag.x = event.clientX;
    drag.time = event.timeStamp;
    ctx.wake();
  });
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) ctx.on(stage, name, event => {
    if (drag?.id !== event.pointerId) return;
    if (name === 'pointerup' && event.timeStamp - drag.time < 80) desired += clamp(drag.velocity * 130, -1.3, 1.3);
    drag = undefined;
    ctx.wake();
  });
  return {
    camera,
    resize: (w, h) => fitCamera(camera, w, h),
    update({ dt }) {
      rotation = damp(rotation, desired, drag ? 20 : 8, dt);
      frames.forEach((mesh, i) => {
        const angle = (i - (frames.length - 1) / 2) * .78 + rotation;
        mesh.position.set(Math.sin(angle) * 3.1, (i / Math.max(1, frames.length - 1) - .5) * 3.5, Math.cos(angle) * 2.8);
        mesh.rotation.y = Math.sin(angle) * .55;
      });
      return Math.abs(rotation - desired) > .001;
    }
  };
}
