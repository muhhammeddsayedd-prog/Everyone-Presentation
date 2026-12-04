/** Live previews for the minimized list (owner 2026-12-04). A minimized panel stays mounted, hidden but laid out, so
 * when the list opens each card takes a fresh copy of the real panel and shrinks it to fit. The card shows the panel
 * as it is at that moment: its scroll position, the person's portrait and any text typed so far.
 *
 * The copy is inert and hidden from assistive technology. Anything that could affect the real panel is removed from
 * it: ids, label targets, form links, radio group names (an inserted checked radio would uncheck the real one) and
 * autofocus markers. Videos become their poster; canvases and frames become blank boxes. */
export interface SheetSnapshot { node: HTMLElement; width: number; height: number; scrollTop: number }

const STRIP = ['id', 'for', 'form', 'name', 'autofocus', 'data-autofocus', 'aria-labelledby', 'aria-describedby', 'aria-controls', 'aria-owns', 'tabindex'];

export function snapshotSheet(source: HTMLElement): SheetSnapshot | null {
  const width = source.offsetWidth; const height = source.offsetHeight;
  if (!width || !height) return null;
  const node = source.cloneNode(true) as HTMLElement;
  node.removeAttribute('style'); node.classList.remove('is-behind'); node.classList.add('sp-snap-sheet');
  node.setAttribute('aria-hidden', 'true'); node.setAttribute('inert', ''); node.removeAttribute('role'); node.removeAttribute('aria-modal');
  Object.assign(node.style, { position: 'relative', inset: 'auto', top: '0', right: 'auto', bottom: 'auto', left: '0', width: `${width}px`, height: `${height}px`,
    transform: 'none', filter: 'none', animation: 'none', transition: 'none', visibility: 'visible', pointerEvents: 'none' });
  for (const element of [node, ...node.querySelectorAll<HTMLElement>('*')]) for (const name of STRIP) element.removeAttribute(name);
  for (const raise of node.querySelectorAll('.se-sheet-raise')) raise.remove();
  for (const video of node.querySelectorAll('video')) {
    const still = document.createElement('div'); still.className = 'sp-snap-media';
    if (video.poster) still.style.backgroundImage = `url("${video.poster.replace(/"/gu, '%22')}")`;
    still.style.width = `${video.offsetWidth || 160}px`; still.style.height = `${video.offsetHeight || 90}px`; video.replaceWith(still);
  }
  for (const blank of node.querySelectorAll('canvas, iframe, object, embed, audio')) { const box = document.createElement('div'); box.className = 'sp-snap-media'; blank.replaceWith(box); }
  // Cloned <input>s keep their attribute, not what was typed: copy the live values across by position.
  const live = source.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input, textarea, select');
  const copies = node.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input, textarea, select');
  live.forEach((field, n) => { const copy = copies[n]; if (!copy) return;
    if (copy instanceof HTMLInputElement && field instanceof HTMLInputElement && (field.type === 'checkbox' || field.type === 'radio')) copy.checked = field.checked;
    else if (!(copy instanceof HTMLInputElement && copy.type === 'file')) copy.value = field.value; });
  return { node, width, height, scrollTop: source.querySelector('.se-sheet-body')?.scrollTop ?? 0 };
}

/** Puts a snapshot into a card, scaled to the card's width, showing the top of the panel (from its scroll position). */
export function mountSnapshot(host: HTMLElement, snapshot: SheetSnapshot): () => void {
  host.replaceChildren(snapshot.node);
  const fit = () => { const scale = host.clientWidth / snapshot.width; snapshot.node.style.transform = `scale(${scale})`; snapshot.node.style.transformOrigin = 'top left'; };
  fit();
  const body = snapshot.node.querySelector<HTMLElement>('.se-sheet-body'); if (body) body.scrollTop = snapshot.scrollTop;
  const sizes = new ResizeObserver(fit); sizes.observe(host);
  return () => { sizes.disconnect(); host.replaceChildren(); };
}
