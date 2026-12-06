import { clamp } from './support.js';

const modules = {
  scatter: () => import('./effects/scatter.js'),
  blueprint: () => import('./effects/blueprint.js'),
  gravity: () => import('./effects/gravity.js'),
  exploded: () => import('./effects/exploded.js'),
  jelly: () => import('./effects/jelly.js'),
  road: () => import('./effects/road.js'),
  flavor: () => import('./effects/flavor.js'),
  tunnel: () => import('./effects/tunnel.js'),
  spiral: () => import('./effects/spiral.js'),
  portal: () => import('./effects/portal.js')
};
const threeCDN = () => import('https://cdn.jsdelivr.net/npm/three@0.183.0/build/three.module.js');
const matterCDN = () => import('https://cdn.jsdelivr.net/npm/matter-js@0.20.0/+esm').then(module => module.default);

async function frameSample(signal) {
  return new Promise(resolve => {
    let frame, last, count = 0, slow = 0;
    const finish = result => {
      cancelAnimationFrame(frame);
      signal.removeEventListener('abort', abort);
      resolve(result);
    };
    const abort = () => finish(false);
    function tick(now) {
      if (last !== undefined) {
        count++;
        if (now - last > 29) slow++;
      }
      last = now;
      if (count === 20) finish(slow < 5);
      else frame = requestAnimationFrame(tick);
    }
    if (signal.aborted) return resolve(false);
    signal.addEventListener('abort', abort, { once: true });
    frame = requestAnimationFrame(tick);
  });
}

// Hosts use data-fx="<name>" and contain a data-fx-stage. Static markup is the base experience.
export function mountEffects(container = document, options = {}) {
  const hosts = [...container.querySelectorAll('[data-fx]')];
  if (container.matches?.('[data-fx]')) hosts.unshift(container);
  const sections = hosts.filter(el => Object.hasOwn(modules, el.dataset.fx));
  const enabled = new Map(Object.keys(modules).map(id => [id, options.effects?.[id] === true]));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const connection = navigator.connection;
  const coarse = matchMedia('(pointer: coarse)').matches;
  const weak = (navigator.hardwareConcurrency || 8) < 4 || (navigator.deviceMemory || 8) <= 2;
  const compact = coarse || (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4;
  const lifecycle = new AbortController();
  const visible = new Map(), failed = new WeakSet();
  let three, matter, renderer, scene, active, pending, frame = 0, last = 0, scrollYBefore = window.scrollY;
  let timingOK, sample, suspended = false, webGLFailed = false;
  let slowFrames = 0, rendererScale = 1, activeWidth = 0, activeHeight = 0;
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) visible.set(entry.target, entry.isIntersecting ? entry.intersectionRatio : 0);
    select();
  }, { threshold: [0, .15, .35, .55, .75, 1] });
  const resize = new ResizeObserver(() => wake());
  for (const host of sections) {
    const stage = host.querySelector('[data-fx-stage]');
    if (stage) observer.observe(stage);
  }
  const stageOf = host => host.querySelector('[data-fx-stage]');

  function releaseRenderer() {
    if (!renderer) return;
    const previous = renderer;
    renderer = scene = null;
    previous.domElement.remove();
    previous.dispose();
    previous.forceContextLoss();
  }
  function stop() {
    pending?.controller.abort();
    pending = null;
    if (active) {
      const previous = active;
      active = null;
      resize.unobserve(previous.stage);
      previous.host.removeAttribute('data-fx-active');
      previous.controller.abort();
    }
    cancelAnimationFrame(frame);
    frame = last = slowFrames = 0;
    scrollYBefore = window.scrollY;
  }
  function staticMode() {
    stop();
    releaseRenderer();
  }
  function getRenderer(THREE) {
    if (renderer) return;
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2', {
      alpha: true, antialias: false, depth: true, powerPreference: 'default'
    });
    if (!context) throw new Error('WebGL2 is unavailable');
    renderer = new THREE.WebGLRenderer({ canvas, context, alpha: true, antialias: false });
    renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
      throw new Error(gl.getProgramInfoLog(program) || gl.getShaderInfoLog(vertex) ||
        gl.getShaderInfoLog(fragment) || 'The effect shader could not be compiled');
    };
    scene = new THREE.Scene();
    canvas.className = 'jtfx-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.addEventListener('webglcontextlost', event => {
      event.preventDefault();
      if (renderer?.domElement !== canvas) return;
      webGLFailed = true;
      staticMode();
      select();
    });
  }
  function wake() {
    if (active && !frame && !document.hidden) frame = requestAnimationFrame(tick);
  }
  function tick(now) {
    frame = 0;
    const effect = active;
    if (!effect || document.hidden) return;
    const elapsed = last ? now - last : 16.67;
    const dt = clamp(elapsed / 1000, 0, .035);
    last = now;
    const start = performance.now();
    try {
      const bounds = effect.stage.getBoundingClientRect();
      const width = Math.max(1, Math.round(bounds.width)), height = Math.max(1, Math.round(bounds.height));
      if (width !== activeWidth || height !== activeHeight) {
        activeWidth = width;
        activeHeight = height;
        if (effect.webgl) {
          const maxPixels = (compact ? 360000 : 950000) * rendererScale;
          renderer.setPixelRatio(Math.min(devicePixelRatio || 1, compact ? 1 : 1.5, Math.sqrt(maxPixels / (width * height))));
          renderer.setSize(width, height, false);
        }
        effect.driver.resize?.(width, height);
      }
      const scroll = window.scrollY;
      const velocity = clamp((scroll - scrollYBefore) / Math.max(dt, .012), -4200, 4200);
      scrollYBefore = scroll;
      const hostBounds = effect.host.getBoundingClientRect();
      const travel = Math.max(1, hostBounds.height - height);
      const progress = travel < 8 ? clamp((innerHeight - bounds.top) / (innerHeight + height))
        : clamp(-hostBounds.top / travel);
      const moving = effect.driver.update?.({ dt, progress, velocity, now, width, height });
      if (effect.webgl) renderer.render(scene, effect.driver.camera);
      if (active !== effect) return;
      effect.host.dataset.fxActive = '';
      const overBudget = elapsed > (compact ? 37 : 26) || performance.now() - start > (compact ? 18 : 12);
      slowFrames = overBudget ? slowFrames + (elapsed > 70 ? 3 : 1) : Math.max(0, slowFrames - 1);
      if (slowFrames >= 9) {
        if (effect.webgl && rendererScale > .6) {
          rendererScale = .55;
          activeWidth = slowFrames = 0;
          wake();
          return;
        }
        // Stop all motion for this mount after sustained pressure at the lower resolution.
        suspended = true;
        staticMode();
        return;
      }
      if (moving) wake();
      else { last = 0; slowFrames = 0; }
    } catch (error) {
      failed.add(effect.host);
      staticMode();
      options.onError?.(effect.host.dataset.fx, error);
      select();
    }
  }
  async function activate(host) {
    stop();
    const stage = stageOf(host), id = host.dataset.fx;
    const controller = new AbortController(), { signal } = controller;
    pending = { host, controller };
    const tracked = new Set();
    let group;
    signal.addEventListener('abort', () => {
      group?.removeFromParent();
      for (const object of tracked) object.dispose();
      tracked.clear();
      renderer?.renderLists.dispose();
    }, { once: true });
    try {
      if (timingOK === undefined) {
        sample ??= frameSample(lifecycle.signal).then(result => { timingOK = result; });
        await sample;
      }
      if (signal.aborted) return;
      if (!timingOK) { staticMode(); return; }
      const webgl = id !== 'gravity';
      const [module, THREE] = await Promise.all([
        modules[id](), webgl ? (three ??= (options.loadThree || threeCDN)()) : null
      ]);
      if (signal.aborted) return;
      if (webgl) {
        try { getRenderer(THREE); }
        catch (error) { webGLFailed = true; throw error; }
        group = new THREE.Group();
      } else releaseRenderer();
      const driver = await module.mount({
        root: host, stage, THREE, scene: group, compact, signal, wake,
        loadMatter: () => matter ??= (options.loadMatter || matterCDN)(),
        keep: object => {
          if (signal.aborted) { object.dispose(); throw new DOMException('Effect stopped', 'AbortError'); }
          tracked.add(object);
          return object;
        },
        on: (target, type, listener, config) => target.addEventListener(type, listener, { ...config, signal })
      });
      if (signal.aborted) return;
      pending = null;
      active = { host, stage, driver, controller, webgl };
      if (webgl) {
        scene.add(group);
        stage.prepend(renderer.domElement);
      }
      rendererScale = 1;
      activeWidth = activeHeight = 0;
      resize.observe(stage);
      wake();
    } catch (error) {
      if (signal.aborted) return;
      failed.add(host);
      staticMode();
      options.onError?.(id, error);
      select();
    }
  }
  function select() {
    if (lifecycle.signal.aborted || suspended || weak || reduced.matches || connection?.saveData || document.hidden || timingOK === false) {
      staticMode();
      return;
    }
    const eligible = sections.filter(host => {
      const id = host.dataset.fx;
      return (visible.get(stageOf(host)) || 0) > .14 && host.isConnected && enabled.get(id) &&
        !failed.has(host) && (!webGLFailed || id === 'gravity') && !(id === 'scatter' && compact);
    });
    const best = eligible.reduce((winner, host) =>
      !winner || visible.get(stageOf(host)) > visible.get(stageOf(winner)) ? host : winner, null);
    if (!best) { staticMode(); return; }
    if (active?.host === best || pending?.host === best) return;
    activate(best);
  }
  const listen = (target, type, callback) => target?.addEventListener(type, callback, { signal: lifecycle.signal, passive: true });
  listen(window, 'scroll', wake);
  listen(document, 'visibilitychange', select);
  listen(reduced, 'change', select);
  listen(connection, 'change', select);
  return {
    setEnabled(id, value) {
      if (!enabled.has(id)) throw new RangeError('Unknown effect: ' + id);
      enabled.set(id, Boolean(value));
      select();
    },
    destroy() {
      lifecycle.abort();
      staticMode();
      resize.disconnect();
      observer.disconnect();
    }
  };
}
