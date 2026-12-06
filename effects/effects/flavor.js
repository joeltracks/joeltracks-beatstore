import { camera3D, canvasTexture, clamp, damp, fitCamera } from '../support.js';

// [data-fx="flavor"] reads [data-fx-flavor] names and their data-color values.
export function mount(ctx) {
  const { THREE, scene, root } = ctx;
  const theme = root.closest('[data-fx-theme]') || root;
  const variants = [...root.querySelectorAll('[data-fx-flavor]')].slice(0, 8);
  if (!variants.length) throw new Error('Provide at least one flavor');
  const colors = variants.map(el => new THREE.Color(el.dataset.color || '#6ce4d4'));
  const labels = variants.map((el, index) => {
    const canvas = document.createElement('canvas');
    canvas.width = 768;
    canvas.height = 320;
    const draw = canvas.getContext('2d');
    draw.fillStyle = '#' + colors[index].getHexString();
    draw.fillRect(0, 0, 768, 320);
    draw.strokeStyle = '#141b23';
    draw.lineWidth = 3;
    draw.strokeRect(22, 22, 724, 276);
    draw.fillStyle = '#111820';
    draw.font = '500 32px system-ui';
    draw.fillText('JOEL TRACKS / SAMPLE EDITION', 51, 97, 660);
    draw.font = 'bold 92px system-ui';
    draw.fillText(el.textContent.trim(), 51, 210, 660);
    return canvasTexture(ctx, canvas);
  });
  const side = ctx.keep(new THREE.MeshStandardMaterial({ color: '#293840', roughness: .3, metalness: .32 }));
  const front = ctx.keep(new THREE.MeshStandardMaterial({ map: labels[0], roughness: .56 }));
  const mesh = new THREE.Mesh(ctx.keep(new THREE.BoxGeometry(3.15, 1.55, .42)), [side, side, side, side, front, front]);
  scene.add(mesh, new THREE.HemisphereLight(0xd9ffff, 0x43545d, 2.35));
  const light = new THREE.DirectionalLight(0xffffff, 2.15);
  light.position.set(2, 3, 5);
  scene.add(light);
  const camera = camera3D(THREE, 6.4, 42), bg = new THREE.Color();
  let position = 0, selected = 0;
  const previousColor = theme.style.getPropertyValue('--jtfx-flavor-color');
  ctx.signal.addEventListener('abort', () => {
    theme.style.setProperty('--jtfx-flavor-color', previousColor);
  }, { once: true });
  return {
    camera,
    resize: (w, h) => fitCamera(camera, w, h),
    update({ dt, progress }) {
      const target = progress * (variants.length - 1);
      position = damp(position, target, 8.5, dt);
      const next = clamp(Math.round(position), 0, variants.length - 1);
      if (next !== selected) { selected = next; front.map = labels[next]; }
      mesh.rotation.set(.18 + Math.sin(position * Math.PI) * .2, position * Math.PI * 2 - .28, -.08);
      const current = Math.floor(position);
      bg.copy(colors[current]).lerp(colors[Math.min(current + 1, colors.length - 1)], position - current).multiplyScalar(.14);
      theme.style.setProperty('--jtfx-flavor-color', '#' + bg.getHexString());
      return Math.abs(position - target) > .002;
    }
  };
}
