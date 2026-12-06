import { mountEffectSet } from './runtime.js';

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

export function mountEffects(container = document, options = {}) {
  return mountEffectSet(modules, container, options);
}
