// Light / dark sweep (owner 2026-12-06): runs inside the page and records every visible text and icon whose colour is too
// close to the colour actually painted behind it (white on white, ink on ink). The background is resolved by compositing
// the element's own and its ancestors' background colours; anything over a picture, gradient or video is skipped, since
// its backdrop cannot be read from styles. Results accumulate in window.__epsContrast (one entry per distinct problem).
(() => {
  if (window.__epsContrastInstalled) return;
  window.__epsContrastInstalled = true;
  const found = new Map();
  let previous = new Set(), current = new Set();
  window.__epsContrast = found;

  function parse(value) {
    if (!value || value === 'transparent' || value === 'none') return [0, 0, 0, 0];
    let m = value.match(/^rgba?\(([^)]+)\)$/u);
    if (m) { const p = m[1].split(/[\s,/]+/u).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; }
    m = value.match(/^color\(srgb ([^)]+)\)$/u);
    if (m) { const p = m[1].split(/[\s/]+/u).filter(Boolean).map(Number); return [p[0] * 255, p[1] * 255, p[2] * 255, p.length > 3 ? p[3] : 1]; }
    return null;
  }
  const over = (top, bottom) => { const a = top[3] + bottom[3] * (1 - top[3]); if (!a) return [0, 0, 0, 0];
    return [0, 1, 2].map(i => (top[i] * top[3] + bottom[i] * bottom[3] * (1 - top[3])) / a).concat(a); };
  const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

  const pierce = document.createElement('style');
  pierce.textContent = '*, *::before, *::after { pointer-events: auto !important; }';
  /** The colour painted behind `element` at its centre: every box under it in paint order (ancestors and siblings such as
      sliding pills), composited down to the page. null when a picture, gradient or video is part of that stack. */
  function backdrop(element) {
    const box = element.getBoundingClientRect();
    const x = box.left + box.width / 2, y = box.top + box.height / 2;
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return null;
    const stack = document.elementsFromPoint(x, y);
    const layers = [];
    // Only what is painted below the element counts; when something covers it (a scrim, a sheet) it is not checked.
    // A transparent stretched link (a card's click area) can sit on top: then read the element's own ancestors only.
    const at = stack.indexOf(element);
    const below = at >= 0 ? stack.slice(at) : stack.filter(node => node.contains(element) && !isOpaqueCover(node, element));
    for (const node of below) {
      if ((node !== element && element.contains(node)) || node === document.documentElement) continue;
      const style = getComputedStyle(node);
      if (Number(style.opacity) < 0.05) continue;
      if (node.matches('img, video, canvas, picture, iframe')) return null;
      if (style.backgroundImage !== 'none') return null;
      const color = parse(style.backgroundColor);
      if (!color) return null;
      if (color[3] > 0) { const a = color[3] * Number(style.opacity); layers.push([color[0], color[1], color[2], a]); if (a >= 0.999) break; }
    }
    let result = parse(getComputedStyle(document.documentElement).backgroundColor) ?? [255, 255, 255, 1];
    if (result[3] < 1) result = over(result, [255, 255, 255, 1]);
    for (let i = layers.length - 1; i >= 0; i -= 1) result = over(layers[i], result);
    return result;
  }
  function isOpaqueCover() { return false; }
  function describe(element) {
    const parts = [];
    for (let node = element; node && node.nodeType === 1 && parts.length < 4; node = node.parentElement) {
      const cls = [...node.classList].slice(0, 2).join('.');
      parts.unshift(node.localName + (cls ? '.' + cls : ''));
    }
    return parts.join(' > ');
  }
  function visible(element) {
    if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) return false;
    const box = element.getBoundingClientRect();
    return box.width >= 4 && box.height >= 4 && box.bottom > 0 && box.right > 0 && box.top < innerHeight && box.left < innerWidth;
  }
  function opacityChain(element) {
    let value = 1;
    for (let node = element; node && node.nodeType === 1; node = node.parentElement) value *= Number(getComputedStyle(node).opacity);
    return value;
  }
  function record(kind, element, fg, bg, text) {
    const r = ratio(fg, bg);
    const limit = kind === 'icon' ? 1.6 : 2;
    if (r >= limit) return;
    const disabled = element.closest(':disabled, [aria-disabled="true"]') ? ' (disabled)' : '';
    const key = `${location.pathname.replace(/[0-9a-f-]{36}/gu, ':id')}|${describe(element)}|${kind}`;
    if (found.has(key)) return;
    current.add(key);
    if (!previous.has(key)) return;
    const rgb = c => `rgb(${c.slice(0, 3).map(Math.round).join(' ')})`;
    const entry = { page: location.pathname, theme: document.documentElement.dataset.theme ?? 'dark', kind: kind + disabled, where: describe(element), text: (text ?? element.getAttribute('aria-label') ?? '').trim().slice(0, 60), fg: rgb(fg), bg: rgb(bg), ratio: Math.round(r * 100) / 100, rect: (b => [b.left, b.top, b.width, b.height].map(Math.round))(element.getBoundingClientRect()) };
    found.set(key, entry);
    try { window.__epsContrastReport?.(entry); } catch { /* runner gone */ }
  }
  function scan(root = document) {
    for (const element of root.querySelectorAll('body *')) {
      if (element.shadowRoot) scan(element.shadowRoot);
      if (element.closest('svg') && element.localName !== 'svg') continue;
      const tag = element.localName;
      if (tag === 'svg') {
        if (!visible(element)) continue;
        const style = getComputedStyle(element);
        const paint = parse(style.fill !== 'none' && !style.fill.startsWith('url') ? style.fill : style.stroke);
        if (!paint || paint[3] === 0) continue;
        const bg = backdrop(element); if (!bg) continue;
        record('icon', element, over([...paint.slice(0, 3), paint[3] * opacityChain(element)], bg), bg);
        continue;
      }
      if (['script', 'style', 'noscript', 'template', 'option'].includes(tag)) continue;
      let text = '';
      for (const child of element.childNodes) if (child.nodeType === 3) text += child.textContent;
      if (!text.trim() && !(tag === 'input' && element.value) && !(tag === 'textarea' && element.value)) continue;
      if (!visible(element)) continue;
      const style = getComputedStyle(element);
      if (style.webkitTextFillColor && parse(style.webkitTextFillColor)?.[3] === 0) continue;
      if (element.closest('[aria-hidden="true"]') && !element.closest('button, a')) continue;
      const fg = parse(style.color); if (!fg || fg[3] === 0) continue;
      const bg = backdrop(element); if (!bg) continue;
      record('text', element, over([...fg.slice(0, 3), fg[3] * opacityChain(element)], bg), bg, text || element.value);
    }
  }
  window.__epsContrastScan = () => {
    current = new Set();
    document.head.append(pierce);
    try { scan(); } catch { /* a node went away mid-scan */ } finally { pierce.remove(); }
    previous = current;
    return found.size;
  };
  const tick = () => { window.__epsContrastScan(); setTimeout(tick, 700); };
  addEventListener('load', () => setTimeout(tick, 500));
})();
