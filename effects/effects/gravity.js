import { buttonActions, clamp } from '../support.js';

// [data-fx="gravity"] releases every [data-fx-body] in its stage as a draggable visual copy.
export async function mount(ctx) {
  const M = await ctx.loadMatter();
  if (ctx.signal.aborted) return {};
  const { stage } = ctx;
  const source = [...stage.querySelectorAll('[data-fx-body]')];
  if (!source.length || source.length > (ctx.compact ? 16 : 32)) throw new Error('Gravity stage exceeds its body budget');
  let engine, layer, drag, pointer, entries = [], width, height, carry = 0;
  function reset() {
    if (engine) {
      M.Composite.clear(engine.world, false);
      M.Engine.clear(engine);
    }
    layer?.remove();
    stage.removeAttribute('data-fx-falling');
    engine = layer = drag = pointer = null;
    carry = 0;
    entries = [];
  }
  function release() {
    reset();
    const bounds = stage.getBoundingClientRect();
    const boxes = source.map(el => ({ el, box: el.getBoundingClientRect() }));
    engine = M.Engine.create({ enableSleeping: true, positionIterations: 5, velocityIterations: 4 });
    layer = document.createElement('div');
    layer.className = 'jtfx-physics';
    layer.setAttribute('aria-hidden', 'true');
    const wall = { isStatic: true, friction: .6 };
    const thickness = 160;
    M.Composite.add(engine.world, [
      M.Bodies.rectangle(width / 2, height + thickness / 2, width + thickness * 2, thickness, wall),
      M.Bodies.rectangle(-thickness / 2, height / 2, thickness, height * 3, wall),
      M.Bodies.rectangle(width + thickness / 2, height / 2, thickness, height * 3, wall),
      M.Bodies.rectangle(width / 2, -thickness / 2, width + thickness * 2, thickness, wall)
    ]);
    entries = boxes.map(({ el, box }) => {
      const clone = el.cloneNode(true);
      clone.removeAttribute('id');
      clone.removeAttribute('data-fx-body');
      clone.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
      clone.inert = true;
      clone.classList.add('jtfx-physics-piece');
      clone.style.width = box.width + 'px';
      clone.style.height = box.height + 'px';
      layer.append(clone);
      const body = M.Bodies.rectangle(box.left - bounds.left + box.width / 2,
        box.top - bounds.top + box.height / 2, box.width, box.height,
        { restitution: .28, frictionAir: .022 });
      return { clone, body, width: box.width, height: box.height };
    });
    M.Composite.add(engine.world, entries.map(entry => entry.body));
    stage.append(layer);
    stage.dataset.fxFalling = '';
  }
  const point = event => {
    const box = stage.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  buttonActions(ctx, action => {
    if (action === 'release') release();
    if (action === 'reset') reset();
  });
  ctx.on(stage, 'pointerdown', event => {
    if (!engine || drag || event.button !== 0) return;
    const pos = point(event);
    const body = M.Query.point(entries.map(entry => entry.body), pos).at(-1);
    if (!body) return;
    stage.setPointerCapture(event.pointerId);
    const offset = M.Vector.sub(pos, body.position);
    const constraint = M.Constraint.create({ pointA: pos, bodyB: body, pointB: offset, stiffness: .19, damping: .12, length: 0 });
    drag = { id: event.pointerId, body, constraint };
    pointer = { ...pos, t: event.timeStamp, vx: 0, vy: 0 };
    M.Sleeping.set(body, false);
    M.Composite.add(engine.world, constraint);
    ctx.wake();
  });
  ctx.on(stage, 'pointermove', event => {
    if (!drag || drag.id !== event.pointerId) return;
    const pos = point(event);
    const step = Math.max(8, event.timeStamp - pointer.t);
    pointer = { ...pos, t: event.timeStamp, vx: (pos.x - pointer.x) / step, vy: (pos.y - pointer.y) / step };
    drag.constraint.pointA = pos;
    M.Sleeping.set(drag.body, false);
    ctx.wake();
  });
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) ctx.on(stage, name, event => {
    if (!drag || drag.id !== event.pointerId) return;
    M.Composite.remove(engine.world, drag.constraint);
    if (name === 'pointerup' && event.timeStamp - pointer.t < 90) {
      M.Body.setVelocity(drag.body, { x: clamp(pointer.vx * 15, -25, 25), y: clamp(pointer.vy * 15, -25, 25) });
    }
    drag = pointer = null;
    ctx.wake();
  });
  ctx.signal.addEventListener('abort', reset, { once: true });
  return {
    resize(w, h) { if (engine && (width !== w || height !== h)) reset(); width = w; height = h; },
    update({ dt }) {
      if (!engine) return false;
      carry = Math.min(2, carry + dt * 60);
      while (carry >= 1) { M.Engine.update(engine, 1000 / 60); carry--; }
      for (const { clone, body, width, height } of entries) {
        const { x, y } = body.position;
        clone.style.transform = `translate3d(${x - width / 2}px,${y - height / 2}px,0) rotate(${body.angle}rad)`;
      }
      return Boolean(drag) || entries.some(entry => !entry.body.isSleeping);
    }
  };
}
