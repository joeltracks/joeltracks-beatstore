import { buttonActions, camera3D, canvasTexture, clamp, damp, fitCamera, smooth } from '../support.js';

// [data-fx="road"] folds the [data-fx-road-panel] headings/descriptions into road tiles.
export function mount(ctx) {
  const { THREE, scene, stage } = ctx;
  const panels = [...ctx.root.querySelectorAll('[data-fx-road-panel]')].slice(0, 12);
  if (panels.length < 2) throw new Error('Provide at least two road panels');
  const camera = camera3D(THREE, 9, 50);
  const span = 4.25;
  const geometry = ctx.keep(new THREE.PlaneGeometry(5.4, span - .08));
  const tiles = panels.map((panel, i) => {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 400;
    const draw = canvas.getContext('2d');
    draw.fillStyle = i % 2 ? '#1d3238' : '#17262f';
    draw.fillRect(0, 0, 512, 400);
    draw.strokeStyle = '#6ce4d4';
    draw.lineWidth = 3;
    draw.strokeRect(13, 13, 486, 374);
    draw.fillStyle = '#6ce4d4';
    draw.fillRect(250, 0, 12, 44);
    draw.fillRect(250, 356, 12, 44);
    draw.fillStyle = '#fff';
    draw.font = 'bold 50px system-ui';
    draw.textAlign = 'center';
    draw.fillText(panel.querySelector('strong')?.textContent || panel.textContent.trim(), 256, 184, 460);
    draw.font = '25px system-ui';
    draw.fillText(panel.querySelector('span')?.textContent || '', 256, 235, 455);
    const tile = new THREE.Mesh(geometry, ctx.keep(new THREE.MeshBasicMaterial({
      map: canvasTexture(ctx, canvas), side: THREE.DoubleSide
    })));
    scene.add(tile);
    return tile;
  });
  const car = new THREE.Mesh(ctx.keep(new THREE.BoxGeometry(.52, .31, .88)),
    ctx.keep(new THREE.MeshBasicMaterial({ color: 0x6ce4d4 })));
  scene.add(car);
  const keys = new Set(), pointerKeys = new Map();
  const keyMap = { ArrowUp: 'forward', w: 'forward', ArrowDown: 'back', s: 'back',
    ArrowLeft: 'left', a: 'left', ArrowRight: 'right', d: 'right' };
  let started = false, fold = 0, x = 0, z = 0, speed = 0;
  buttonActions(ctx, action => {
    if (action === 'drive') { started = true; stage.focus({ preventScroll: true }); }
    if (action === 'reset') { started = false; x = z = speed = 0; keys.clear(); pointerKeys.clear(); }
    if (started && ['forward', 'back', 'left', 'right'].includes(action)) {
      if (action === 'forward') z = Math.max(-(tiles.length - 1) * span, z - .35);
      if (action === 'back') z = Math.min(.8, z + .35);
      if (action === 'left') x = Math.max(-2.3, x - .2);
      if (action === 'right') x = Math.min(2.3, x + .2);
    }
  });
  ctx.on(ctx.root, 'keydown', event => {
    const dir = keyMap[event.key];
    if (!started || !dir || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    keys.add(dir);
    ctx.wake();
  });
  ctx.on(window, 'keyup', event => { keys.delete(keyMap[event.key]); ctx.wake(); });
  ctx.on(window, 'blur', () => { keys.clear(); pointerKeys.clear(); });
  ctx.on(ctx.root, 'focusout', event => { if (!ctx.root.contains(event.relatedTarget)) keys.clear(); });
  ctx.on(ctx.root, 'pointerdown', event => {
    const button = event.target.closest('[data-fx-hold]');
    if (!started || !button) return;
    button.setPointerCapture(event.pointerId);
    pointerKeys.set(event.pointerId, button.dataset.fxHold);
    ctx.wake();
  });
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    ctx.on(ctx.root, name, event => { pointerKeys.delete(event.pointerId); ctx.wake(); });
  }
  const held = direction => {
    if (keys.has(direction)) return true;
    for (const value of pointerKeys.values()) if (value === direction) return true;
    return false;
  };
  return {
    camera,
    resize: (w, h) => fitCamera(camera, w, h),
    update({ dt }) {
      fold = damp(fold, started ? 1 : 0, 4.2, dt);
      const blend = smooth(fold);
      const throttle = started ? Number(held('forward')) - Number(held('back')) : 0;
      speed = damp(speed, throttle * 7.2, 5, dt);
      z = clamp(z - dt * speed, -(tiles.length - 1) * span, .8);
      if (started) x = clamp(x + dt * (Number(held('right')) - Number(held('left'))) * 3.5, -2.3, 2.3);
      const flatScale = Math.min(.48, 1.18 / tiles.length);
      tiles.forEach((tile, i) => {
        const foldStart = i / tiles.length * .24;
        const tileFold = smooth((fold - foldStart) / (1 - foldStart));
        const scale = flatScale + (1 - flatScale) * tileFold;
        tile.scale.set(scale, scale, 1);
        tile.rotation.x = -Math.PI / 2 * tileFold;
        const flatY = ((tiles.length - 1) * .5 - i) * span * flatScale;
        tile.position.set(0, flatY * (1 - tileFold), -i * span * tileFold);
      });
      car.visible = blend > .5;
      car.position.set(x, .22, z);
      camera.position.set(x * .34 * blend, 1.2 + blend * 2.8, 8.5 - blend * 3.5 + z * blend);
      camera.lookAt(x * .3 * blend, 0, -1.2 + (z - 3) * blend);
      return Math.abs(fold - Number(started)) > .001 || Math.abs(speed) > .01 || throttle !== 0 || keys.size > 0 || pointerKeys.size > 0;
    }
  };
}
