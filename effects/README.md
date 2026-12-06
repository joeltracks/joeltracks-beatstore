# Joel Tracks interactive effects

Run `node effects/serve.mjs` from the repository and open [the standalone preview](http://127.0.0.1:4183). The preview is separate from the storefront build and pairs each effect with sample artwork, a toggle and a still layout. Serve the folder over HTTP or HTTPS so browser modules can load.

## Add an effect to a page

Copy `effects.css`, `init.js`, `runtime.js`, `support.js` and the nested `effects/` module directory together to your public assets. Place your still image or static markup inside the stage. Keep its image dimensions or reserve space with CSS so the layout is identical with motion off. Add sections and controls using the examples in `index.html`. All effect IDs default to off in the drop-in initializer. The preview enables all ten for review.

```html
<link rel="stylesheet" href="/interactive/effects.css">
<section data-fx="scatter">
  <h2>Your headline</h2>
  <div data-fx-stage style="height: min(55vh, 480px); overflow: hidden">
    <img data-fx-image data-fx-still src="/images/hero.jpg" alt="Describe your hero artwork"
      style="display: block; width: 100%; height: 100%; object-fit: cover">
  </div>
</section>
<script type="module">
  import { mountEffects } from '/interactive/init.js';
  const motion = mountEffects(document, {
    effects: { scatter: true, blueprint: false },
    onError: (id, error) => console.warn(id, error)
  });
  // Call motion.setEnabled('scatter', false) to turn off any effect at runtime.
  // Call motion.destroy() before unmounting or replacing the section DOM.
</script>
```

For client-rendered pages, mount after rendering the sections and destroy before replacing them. Make `data-fx-stage` a relatively positioned container. Put activation buttons inside their section, under `data-fx-controls` so they only appear when available. Keep important headings, copy, links and images in HTML.

| ID | Replaceable input and controls |
| --- | --- |
| `scatter` | First `img[data-fx-image]`. Pointer motion repels the pixels. |
| `blueprint` | First `img[data-fx-image]`. Pointer paints the reveal. `data-fx-action="reveal"` and `"clear"` give keyboard access. |
| `gravity` | Mark every block you want to release with `data-fx-body`. Use independent, non-nested display blocks within the stage. Add `release` and `reset` actions. The physics copies are visual and the original HTML retains its place. The motion budget is 32 blocks on desktop or 16 on compact devices. Larger groups stay still. |
| `exploded` | List two to eight `data-fx-layer` names with optional `data-color`. The included model is a stack of slabs. Replace the geometry in the module for a particular product. |
| `jelly` | Up to eight `img[data-fx-image]` inside cards. Covers deform while the captions and other card content stay readable. |
| `road` | Two to twelve `data-fx-road-panel` elements, each with a `strong` heading and `span` description. The module folds these representations into road tiles. Use `drive`, `reset`, `forward`, `back`, `left` and `right` actions. Give the stage `tabindex="-1"` for keyboard focus and mirror direction actions as `data-fx-hold` for touch. |
| `flavor` | Up to eight `data-fx-flavor` names with `data-color`. Edit the box geometry and label artwork in the module for your product. Add `data-fx-theme` to a parent such as `body` and use `--jtfx-flavor-color` for its background. |
| `tunnel` | A group of `img[data-fx-image]`. Provide `fly`, `pause`, `faster` and `slower` actions. |
| `spiral` | A group of `img[data-fx-image]`. Drag horizontally, or add `left` and `right` actions. |
| `portal` | A headline letter link marked `data-fx-portal-letter` pointing to an existing local ID. Put the link inside the stage and give the destination `tabindex="-1"`. The first `img[data-fx-image]` supplies the portal image. The link works as an ordinary anchor with motion off. |

For `exploded` and `flavor`, give the stage a sticky scroll area like the example. Keep their layer and flavor lists visible in the static layout. Keep cross-origin art on a host that permits CORS, or serve it on the same origin.

## Dependencies and performance

- [three.js r183](https://github.com/mrdoob/three.js/releases/tag/r183) loads from jsDelivr the first time a visible 3D effect needs it. The GPU scatter draws exactly 90,000 points in one call.
- [Matter.js 0.20.0](https://brm.io/matter-js/docs/classes/Engine.html) loads from jsDelivr for gravity only. Other modules use shared easing functions for scroll and transitions.
- To bundle or self-host, pin `three@0.183.0` and `matter-js@0.20.0`. Supply `loadThree: () => import('three')` and `loadMatter: () => import('matter-js').then(m => m.default ?? m)` to `mountEffects` when using an npm bundler. For CDN defaults, allow the listed CDN in your page's script policy.
- One visible effect at a time owns the shared renderer, scene, frame loop and resize observer. Scrolling away, switching off or destroying an effect removes its listeners and disposes of its GPU resources. Idle scenes redraw in response to input, scrolling or sizing. Reduced motion, Save-Data, low hardware hints, failed frame probing, missing WebGL2 and resource failures preserve the still layouts. Compact devices use smaller buffers and skip the 90,000-point effect. Sustained slow frames first lower render resolution, then switch the page to stills for the remainder of the mount.
- The frame rate depends on the device, artwork and surrounding page. Verify performance on the phones and desktops you support after adding your final assets.
