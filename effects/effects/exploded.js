import { camera3D, damp, fitCamera, smooth } from '../support.js';

// [data-fx="exploded"] builds one slab per [data-fx-layer] label.
export function mount(ctx) {
  const { THREE, stage, scene } = ctx;
  const camera = camera3D(THREE, 9.6, 38);
  const names = [...ctx.root.querySelectorAll('[data-fx-layer]')].slice(0, 8);
  if (names.length < 2) throw new Error('Provide at least two layer labels');
  const rig = new THREE.Group();
  rig.rotation.set(-.42, -.52, -.11);
  scene.add(rig);
  const labels = document.createElement('div');
  labels.className = 'jtfx-layer-labels';
  labels.setAttribute('aria-hidden', 'true');
  stage.append(labels);
  ctx.signal.addEventListener('abort', () => labels.remove(), { once: true });
  const layers = names.map((item, i) => {
    const color = item.dataset.color || '#6ce4d4';
    const slab = new THREE.Mesh(ctx.keep(new THREE.BoxGeometry(2.6 - i * .13, .19, 2.25 - i * .11)),
      ctx.keep(new THREE.MeshStandardMaterial({ color, roughness: .48, metalness: .22 })));
    rig.add(slab);
    const label = document.createElement('span');
    label.textContent = item.textContent.trim();
    labels.append(label);
    return { slab, label, anchor: new THREE.Vector3(), labelWidth: 0 };
  });
  scene.add(new THREE.HemisphereLight(0xd9ffff, 0x475368, 2));
  const key = new THREE.DirectionalLight(0xffdcbd, 3);
  key.position.set(2, 4, 5);
  scene.add(key);
  let amount = 0;
  return {
    camera,
    resize(w, h) {
      fitCamera(camera, w, h);
      layers.forEach(layer => { layer.labelWidth = layer.label.offsetWidth; });
    },
    update({ dt, progress, width, height }) {
      const target = smooth(progress);
      amount = damp(amount, target, 10, dt);
      rig.rotation.y = -.52 + amount * .33;
      layers.forEach(({ slab, label, anchor, labelWidth }, i) => {
        const offset = i - (layers.length - 1) * .5;
        slab.position.set(0, offset * (.205 + amount * Math.min(.88, 3.2 / layers.length)), -offset * amount * .24);
        anchor.set(1.45, 0, 0);
        slab.localToWorld(anchor).project(camera);
        const x = Math.max(8, Math.min(width - labelWidth - 10, (anchor.x * .5 + .5) * width));
        label.style.transform = `translate(${x}px,${(.5 - anchor.y * .5) * height}px)`;
        label.style.opacity = smooth((amount - .24) / .48);
      });
      return Math.abs(amount - target) > .001;
    }
  };
}
