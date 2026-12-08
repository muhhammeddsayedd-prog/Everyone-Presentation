import type { Page } from '@playwright/test';

/* Automatic layout checks for the responsive suite (package H). Runs in the page after a screen is open and
   returns one finding per problem. Rules follow "Rules for every screen" in the responsive audit:
   nothing cut off, nothing overlapping, every action reachable, modals inside the window (a full-screen sheet
   under 600px), touch targets at least 44 × 44 on phones, text not clipped without a way to read it.
   Severity: blocker = an action cannot be reached; major = layout visibly broken; minor = polish. */

export type Severity = 'blocker' | 'major' | 'minor';
export type Rule = 'page-overflow-x' | 'offscreen-control' | 'covered-control' | 'dialog-overflow' | 'dialog-not-sheet' | 'text-clipped' | 'truncated-no-tooltip' | 'small-touch-target';
export interface Finding { rule: Rule; severity: Severity; target: string; detail: string }

export async function auditLayout(page: Page): Promise<Finding[]> {
  return page.evaluate(() => {
    const out: { rule: string; severity: string; target: string; detail: string }[] = [];
    const vw = document.documentElement.clientWidth; const vh = window.innerHeight;
    const phone = vw < 600;
    const name = (el: Element) => {
      const label = el.getAttribute('aria-label') ?? el.getAttribute('title') ?? (el as HTMLElement).innerText ?? el.textContent ?? '';
      const text = label.replace(/\s+/gu, ' ').trim().slice(0, 48);
      const cls = typeof (el as HTMLElement).className === 'string' ? (el as HTMLElement).className.split(/\s+/u).filter(Boolean).slice(0, 2).join('.') : '';
      return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''}${text ? ` "${text}"` : ''}`;
    };
    const visible = (el: Element) => {
      const style = getComputedStyle(el); const rect = el.getBoundingClientRect();
      return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > 0.05 && rect.width > 1 && rect.height > 1 && !el.closest('[aria-hidden="true"], [inert]');
    };
    // Inside a container that scrolls sideways (a chip row, a tab strip): being past the edge is by design.
    const scrollsX = (el: Element) => { for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
      const style = getComputedStyle(node); if (/(auto|scroll)/u.test(style.overflowX) && node.scrollWidth > node.clientWidth + 1) return true; } return false; };
    const scrollsY = (el: Element) => { for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
      const style = getComputedStyle(node); if (/(auto|scroll)/u.test(style.overflowY) && node.scrollHeight > node.clientHeight + 1) return true; } return false; };

    // 1. The page itself scrolls sideways.
    const scroller = document.scrollingElement ?? document.documentElement;
    if (scroller.scrollWidth > vw + 1) {
      const widest = [...document.body.querySelectorAll('*')].filter(el => { const r = el.getBoundingClientRect(); return r.right > vw + 1 && visible(el) && !scrollsX(el); })
        .sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right).slice(0, 1).map(name)[0] ?? 'unknown';
      out.push({ rule: 'page-overflow-x', severity: 'major', target: 'page', detail: `page is ${scroller.scrollWidth}px wide in a ${vw}px window; widest: ${widest}` });
    }

    // Scope: when a modal dialog is open only its contents can be used, so only they are checked.
    const dialogs = [...document.querySelectorAll('[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]')].filter(visible);
    const top = dialogs.at(-1) ?? null;
    const root: ParentNode = top ?? document;

    // 2. Dialogs fit the window; under 600px a modal dialog is a full-screen sheet.
    for (const dialog of dialogs) {
      const r = dialog.getBoundingClientRect();
      if (r.left < -1 || r.top < -1 || r.right > vw + 1 || r.bottom > vh + 1)
        out.push({ rule: 'dialog-overflow', severity: 'major', target: name(dialog), detail: `dialog ${Math.round(r.width)}×${Math.round(r.height)} at ${Math.round(r.left)},${Math.round(r.top)} leaves the ${vw}×${vh} window` });
      else if (phone && dialog === top && dialog.getAttribute('role') !== 'alertdialog' && (r.width < vw - 2 || r.height < vh * 0.6))
        out.push({ rule: 'dialog-not-sheet', severity: 'minor', target: name(dialog), detail: `dialog is ${Math.round(r.width)}×${Math.round(r.height)} on a ${vw}px phone (expected a full-width sheet)` });
    }

    // 3. Controls: off-screen, covered by something else, too small to tap.
    const controls = [...root.querySelectorAll('button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"], [role="menuitem"], [role="switch"], [role="checkbox"]')]
      .filter(el => visible(el) && !(el as HTMLButtonElement).disabled);
    const small: string[] = [];
    for (const el of controls) {
      const r = el.getBoundingClientRect();
      const offX = r.right < 1 || r.left > vw - 1 || (r.left < -2 && r.right < r.width / 2) || (r.right > vw + 2 && r.left > vw - r.width / 2);
      if ((r.left < -2 || r.right > vw + 2) && !scrollsX(el)) {
        out.push({ rule: 'offscreen-control', severity: offX ? 'blocker' : 'major', target: name(el), detail: `control spans x ${Math.round(r.left)}→${Math.round(r.right)} in a ${vw}px window` });
        continue;
      }
      if ((r.bottom > vh + 2 || r.top < -2) && !scrollsY(el) && getComputedStyle(el).position === 'fixed') {
        out.push({ rule: 'offscreen-control', severity: 'blocker', target: name(el), detail: `fixed control spans y ${Math.round(r.top)}→${Math.round(r.bottom)} in a ${vh}px window` });
        continue;
      }
      // Covered: the element at the control's centre is neither it nor inside it (only checked while it is in view).
      if (r.top >= 0 && r.bottom <= vh && r.left >= 0 && r.right <= vw) {
        const x = r.left + r.width / 2; const y = r.top + r.height / 2;
        const hit = document.elementFromPoint(x, y);
        // An open popover or menu covers the page under it by design; only controls it hides inside itself count.
        const layer = hit?.closest('[role="dialog"]:not([aria-modal="true"]), [role="menu"], [role="listbox"]');
        const underOpenLayer = Boolean(layer && !layer.contains(el));
        // A fixed bar (the phone tab bar) over a control is only a problem when the page cannot scroll it into view.
        const fixedHit = (() => { for (let node: Element | null = hit; node; node = node.parentElement) if (getComputedStyle(node).position === 'fixed') return true; return false; })();
        // Same inside a scrolling panel body: a control half under the panel's own footer scrolls up into view.
        const box = (() => { for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
          const s = getComputedStyle(node); if (/(auto|scroll)/u.test(s.overflowY) && node.scrollHeight > node.clientHeight + 1) return node; } return null; })();
        const panelScrolls = Boolean(box && hit && !box.contains(hit) && box.scrollTop + box.clientHeight < box.scrollHeight - 2);
        const scrollsIntoView = (fixedHit && !top && scroller.scrollTop + vh < scroller.scrollHeight - 2) || panelScrolls;
        if (hit && hit !== el && !el.contains(hit) && !hit.contains(el) && !underOpenLayer && !scrollsIntoView && !hit.closest('[role="tooltip"], .toast-region')) {
          const label = el.closest('label'); if (!(label && (label === hit || label.contains(hit))))
            out.push({ rule: 'covered-control', severity: 'major', target: name(el), detail: `covered by ${name(hit)}` });
        }
      }
      if (phone && (r.width < 43.5 || r.height < 43.5) && !['input', 'textarea', 'select'].includes(el.tagName.toLowerCase()) && !el.closest('p, li > span'))
        small.push(`${name(el)} ${Math.round(r.width)}×${Math.round(r.height)}`);
    }
    if (small.length) out.push({ rule: 'small-touch-target', severity: 'minor', target: `${small.length} controls`, detail: small.slice(0, 6).join('; ') + (small.length > 6 ? ` … +${small.length - 6}` : '') });

    // 4. Text clipped: a heading, button or label whose words are cut without an ellipsis, or truncated with no full text.
    const texts = [...root.querySelectorAll('h1, h2, h3, h4, button, a, label, [role="tab"], .chip, .pill, strong')].filter(visible);
    for (const el of texts) {
      const html = el as HTMLElement; const style = getComputedStyle(html);
      if (!html.innerText?.trim() || html.children.length > 3) continue;
      const clippedX = html.scrollWidth > html.clientWidth + 2 && /(hidden|clip)/u.test(style.overflowX);
      const clippedY = html.scrollHeight > html.clientHeight + 2 && /(hidden|clip)/u.test(style.overflowY) && style.webkitLineClamp === 'none';
      if (!clippedX && !clippedY) continue;
      if (style.textOverflow === 'ellipsis' || style.webkitLineClamp !== 'none') {
        if (!html.title && !html.getAttribute('aria-label') && !html.closest('[title], [data-tip]')) out.push({ rule: 'truncated-no-tooltip', severity: 'minor', target: name(el), detail: 'text is cut with an ellipsis and has no tooltip with the full text' });
      } else out.push({ rule: 'text-clipped', severity: 'major', target: name(el), detail: `text is cut (${html.scrollWidth}×${html.scrollHeight} in ${html.clientWidth}×${html.clientHeight})` });
    }
    // One finding per rule + target.
    const seen = new Set<string>();
    return out.filter(item => { const key = `${item.rule}|${item.target}`; if (seen.has(key)) return false; seen.add(key); return true; }) as never;
  });
}
