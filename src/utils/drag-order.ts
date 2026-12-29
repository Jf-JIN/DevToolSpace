import type { HTMLAttributes } from 'react';

let cancelDrag: (() => void) | undefined;
type SortProps = HTMLAttributes<HTMLElement> & { 'data-sort-kind': string; 'data-sort-id': string; 'data-sort-handle-only'?: true };

/** Pointer sorting also works when a WebView's native file-drop handler consumes HTML5 drops. */
export function sortDragProps(kind: string, id: string, move: (source: string, target: string) => void, options: { handleOnly?: boolean } = {}): SortProps {
  return {
    'data-sort-kind': kind,
    'data-sort-id': id,
    'data-sort-handle-only': options.handleOnly || undefined,
    onDragStart(event) { event.preventDefault(); },
    onPointerDown(event) {
      if (event.button !== 0 || (event.target as Element).closest('input,textarea,select,[contenteditable=true],[role=combobox]')) return;
      if ((event.target as Element).closest('[data-sort-kind]') !== event.currentTarget) return;
      if (options.handleOnly && !(event.target as Element).closest('[data-sort-handle]')) return;
      cancelDrag?.(); event.stopPropagation();
      const source = event.currentTarget, doc = source.ownerDocument, win = doc.defaultView!;
      const pointer = event.pointerId, startX = event.clientX, startY = event.clientY;
      let dragging = false, target: HTMLElement | null = null, x = startX, y = startY, frame = 0;
      function hitTarget() {
        const hit = doc.elementsFromPoint(x, y).map(el => el.closest<HTMLElement>('[data-sort-kind]'))
          .find(el => el?.dataset.sortKind === kind && el.dataset.sortId !== id) ?? null;
        if (hit === target) return;
        target?.classList.remove('sort-drop-target'); target = hit; target?.classList.add('sort-drop-target');
      }
      function scroll() {
        if (!source.isConnected) { finish(); return; }
        let el: HTMLElement | null = doc.elementFromPoint(x, y) as HTMLElement | null;
        while (el) {
          const r = el.getBoundingClientRect(), overflow = win.getComputedStyle(el).overflowY;
          const delta = y < r.top + 32 ? -12 : y > r.bottom - 32 ? 12 : 0;
          if (delta && /(auto|scroll)/.test(overflow) && el.scrollHeight > el.clientHeight) {
            const previous = el.scrollTop; el.scrollTop += delta;
            if (el.scrollTop !== previous) break;
          }
          el = el.parentElement;
        }
        hitTarget(); frame = win.requestAnimationFrame(scroll);
      }
      function onMove(e: PointerEvent) {
        if (e.pointerId !== pointer) return;
        x = e.clientX; y = e.clientY;
        if (!dragging && Math.hypot(x - startX, y - startY) < 6) return;
        if (!dragging) {
          dragging = true; source.classList.add('sort-dragging'); doc.body.classList.add('sorting-items');
          source.setPointerCapture?.(pointer); frame = win.requestAnimationFrame(scroll);
        }
        e.preventDefault(); hitTarget();
      }
      function blockClick(e: MouseEvent) { e.preventDefault(); e.stopImmediatePropagation(); }
      function finish(e?: PointerEvent | KeyboardEvent) {
        if (e?.type.startsWith('pointer') && (e as PointerEvent).pointerId !== pointer) return;
        if (e?.type === 'keydown' && (e as KeyboardEvent).key !== 'Escape') return;
        const destination = e?.type === 'pointerup' && dragging ? target?.dataset.sortId : undefined;
        doc.removeEventListener('pointermove', onMove, true); doc.removeEventListener('pointerup', finish, true);
        doc.removeEventListener('pointercancel', finish, true); doc.removeEventListener('keydown', finish, true);
        win.removeEventListener('blur', cancel); win.cancelAnimationFrame(frame);
        source.classList.remove('sort-dragging'); target?.classList.remove('sort-drop-target'); doc.body.classList.remove('sorting-items');
        if (source.hasPointerCapture?.(pointer)) source.releasePointerCapture(pointer);
        cancelDrag = undefined;
        if (dragging) { doc.addEventListener('click', blockClick, true); win.setTimeout(() => doc.removeEventListener('click', blockClick, true), 0); }
        if (destination) move(id, destination);
      }
      function cancel() { finish(); }
      cancelDrag = cancel;
      doc.addEventListener('pointermove', onMove, { capture: true, passive: false }); doc.addEventListener('pointerup', finish, true);
      doc.addEventListener('pointercancel', finish, true); doc.addEventListener('keydown', finish, true); win.addEventListener('blur', cancel);
    },
  };
}
export function moveToTarget<T>(items: T[], source: string, target: string, key: (item: T) => string) {
  const index = items.findIndex(item => key(item) === source), position = items.findIndex(item => key(item) === target);
  if (index < 0 || position < 0 || index === position) return;
  const [item] = items.splice(index, 1); items.splice(position, 0, item);
}
