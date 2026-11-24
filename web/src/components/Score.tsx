import { t } from '../lib/i18n';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import { DEFAULT_HEADER, TOUCH_SLOP, engrave, engravedOnset, noteAtPoint, noteId } from '../lib/verovio';
import { PartNames } from './PartNames';
import type { PartOverrides, ScoreDoc } from '../lib/types';
import { PAGE_BASE_WIDTH, ZOOM_MAX, ZOOM_MIN, clamp, type ViewPrefs } from '../lib/view';

interface Props {
  doc: ScoreDoc;
  onParts?: (patch: PartOverrides) => unknown;
  selection: number[];
  onSelect: (ids: number[]) => void;
  quarter: number;
  playing: boolean;
  /** Show the playhead while paused too (after a seek or a note click). Defaults to `playing`. */
  cursor?: boolean;
  preview: number[];
  view: ViewPrefs;
  onZoom: (zoom: number) => void;
  onSeek: (quarter: number) => void;
  onError: (message: string) => void;
  /** Display transposition in semitones (reading mode). */
  transpose?: number;
  /** Called when the engraved title block on page 1 is clicked. */
  onEditHeader?: () => void;
}

interface Rectangle { x: number; y: number; width: number; height: number }

export function Score({ doc, selection, onSelect, quarter, playing, cursor: showCursor = playing, preview, view, onZoom, onSeek, onError, transpose = 0, onEditHeader, onParts }: Props) {
  const [pages, setPages] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [rectangle, setRectangle] = useState<Rectangle | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const scroll = useRef({ top: 0, left: 0 });
  const drag = useRef<{ x: number; y: number; shift: boolean; touch: boolean; moved: boolean; rect?: Rectangle } | null>(null);
  const renderedProject = useRef(doc.id);
  const groups = useRef(new Map<number, SVGGElement[]>());
  /** Engraved measures in score order (index = doc.measures index); measure numbers can repeat. */
  const measureGroups = useRef<SVGGElement[]>([]);
  /** Last followed playhead position and the page last turned to, so auto-scrolling never fights itself. */
  const followed = useRef<{ quarter: number; page: Element | null; at: number }>({ quarter: Number.NaN, page: null, at: 0 });
  const soundingIds = useRef(new Set<number>());
  const notesById = useMemo(() => new Map(doc.notes.map(note => [note.id, note])), [doc.notes]);

  const pageWidth = Math.round(PAGE_BASE_WIDTH * view.zoom / 100);
  const headerKey = JSON.stringify(doc.header ?? null);
  const zoomRef = useRef(view.zoom);
  zoomRef.current = view.zoom;

  // Side-scroll mode: the mouse wheel scrolls sideways. Ctrl/⌘ + wheel zooms in both modes.
  useEffect(() => {
    const canvas = root.current;
    if (!canvas) return;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        const step = event.deltaY < 0 ? 10 : -10;
        onZoom(clamp(Math.round((zoomRef.current + step) / 10) * 10, ZOOM_MIN, ZOOM_MAX));
        return;
      }
      if (view.layout === 'strip' && Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
        event.preventDefault();
        canvas.scrollLeft += event.deltaY;
      }
    };
    canvas.addEventListener('wheel', wheel, { passive: false });
    return () => canvas.removeEventListener('wheel', wheel);
  }, [view.layout, onZoom]);

  useEffect(() => {
    let live = true;
    scroll.current = { top: root.current?.scrollTop ?? 0, left: root.current?.scrollLeft ?? 0 };
    if (renderedProject.current !== doc.id) {
      setPages([]);
      scroll.current = { top: 0, left: 0 };
      renderedProject.current = doc.id;
    }
    setLoading(true);
    setFailed(false);
    void api.xml(doc.id, doc.version).then(xml => engrave(xml, {
      staffSize: view.staffSize, barsPerLine: view.barsPerLine, transpose,
      header: doc.header ?? DEFAULT_HEADER, fallbackTitle: doc.title,
    })).then(output => {
      if (live) setPages(output);
    }).catch(error => {
      if (live) {
        setFailed(true);
        onError(error.message);
      }
    }).finally(() => {
      if (live) setLoading(false);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- header is compared by value (headerKey)
  }, [doc.id, doc.version, doc.title, headerKey, transpose, attempt, onError, view.staffSize, view.barsPerLine]);

  useLayoutEffect(() => {
    groups.current.clear();
    soundingIds.current.clear();
    root.current?.querySelectorAll<SVGGElement>('g.note').forEach(group => {
      const id = noteId(group);
      if (id !== undefined) groups.current.set(id, [...groups.current.get(id) ?? [], group]);
    });
    measureGroups.current = Array.from(root.current?.querySelectorAll<SVGGElement>('g.measure') ?? []);
    measureGroups.current.forEach((group, index) => {
      group.dataset.measure = String(doc.measures[index]?.number ?? index + 1);
      group.dataset.index = String(index);
    });
    // New page elements; keep the followed quarter, so an edit while paused never scrolls back to the playhead.
    followed.current.page = null;
    if (root.current) {
      root.current.scrollTop = scroll.current.top;
      root.current.scrollLeft = scroll.current.left;
    }
  }, [pages]);

  useEffect(() => {
    const selected = new Set(selection);
    const proposed = new Set(preview);
    groups.current.forEach((pieces, id) => {
      for (const piece of pieces) {
        piece.classList.toggle('selected', selected.has(id));
        piece.classList.toggle('preview-note', proposed.has(id));
      }
    });
  }, [selection, preview, pages]);

  useEffect(() => {
    const canvas = root.current;
    if (!canvas) return;
    const sounding = new Set(playing ? doc.notes.filter(note => !note.deleted
      && quarter >= note.on && quarter < note.on + Math.max(0.12, note.dur)).map(note => note.id) : []);
    for (const id of soundingIds.current) {
      if (!sounding.has(id)) groups.current.get(id)?.forEach(piece => piece.classList.remove('sounding'));
    }
    for (const id of sounding) {
      if (!soundingIds.current.has(id)) groups.current.get(id)?.forEach(piece => piece.classList.add('sounding'));
    }
    soundingIds.current = sounding;
    if (!cursor.current) return;
    // A seek lands exactly on a measure's first beat; tolerate float error from the seconds round trip.
    const at = quarter + 1e-6;
    const index = doc.measures.findIndex(m => at >= m.start && at < m.start + m.length);
    const measure = doc.measures[index];
    const group = measureGroups.current[index];
    cursor.current.hidden = !showCursor || !group;
    if (!showCursor || !group || !measure) return;
    const box = group.getBoundingClientRect();
    const parent = canvas.getBoundingClientRect();
    // Interpolate between engraved noteheads, so clefs and unequal rhythmic
    // spacing do not make a linear, whole-measure cursor drift off the beat.
    const anchors = Array.from(group.querySelectorAll<SVGGElement>('g.note')).flatMap(piece => {
      const note = notesById.get(noteId(piece) ?? -1);
      const head = piece.querySelector('.notehead')?.getBoundingClientRect();
      return note && head ? [{ quarter: Math.max(measure.start, note.on), x: head.left + head.width / 2 }] : [];
    }).sort((a, b) => a.quarter - b.quarter);
    if (!anchors.length) anchors.push({ quarter: measure.start, x: box.left });
    anchors.push({ quarter: measure.start + measure.length, x: box.right });
    const next = anchors.findIndex(anchor => anchor.quarter > at);
    const right = anchors[next] ?? anchors[anchors.length - 1];
    const left = anchors[Math.max(0, next - 1)] ?? { quarter: measure.start, x: box.left };
    const fraction = Math.max(0, Math.min(1, (quarter - left.quarter) / (right.quarter - left.quarter || 1)));
    const x = left.x + fraction * (right.x - left.x) - parent.left;
    const y = box.top - parent.top;
    cursor.current.style.left = `${x + canvas.scrollLeft}px`;
    cursor.current.style.top = `${y + canvas.scrollTop}px`;
    cursor.current.style.height = `${box.height}px`;
    // Keep the playhead in view while playing, and once after a seek (not on every re-render while paused).
    const moved = quarter !== followed.current.quarter;
    followed.current.quarter = quarter;
    if (!playing && !moved) return;
    const paper = group.closest('.paper');
    const page = paper?.getBoundingClientRect();
    // Both axes go into one scroll request: a separate scrollTop write would cancel a smooth page turn.
    let scrollX: number | undefined;
    let smooth = false;
    if (paper && page && page.width <= canvas.clientWidth) {
      // The whole page fits across: turn to the playhead's page when part of it is hidden, centred like the
      // page-turn snapping does. Never scroll mid-page: a partial scroll snapped to the next page and the
      // following line (back on this page) scrolled it back again, so pages flashed by on narrow screens.
      const pageLeft = page.left - parent.left;
      if (pageLeft < -1 || pageLeft + page.width > canvas.clientWidth + 1) {
        const now = performance.now();
        if (followed.current.page !== paper || now - followed.current.at > 1000) {
          followed.current.page = paper;
          followed.current.at = now;
          scrollX = canvas.scrollLeft + pageLeft - (canvas.clientWidth - page.width) / 2;
          smooth = playing;
        } else {
          // A turn is in flight (it carried the vertical target too): any scroll now would cancel it.
          return;
        }
      }
    } else if (x < 40 || x > canvas.clientWidth - 80) {
      // Zoomed past the viewport width: follow the playhead itself, but only within its own page, so page
      // snapping can never land on a neighbouring page and bounce back.
      scrollX = canvas.scrollLeft + x - canvas.clientWidth * 0.3;
      if (page) {
        const start = canvas.scrollLeft + page.left - parent.left;
        scrollX = clamp(scrollX, start, start + page.width - canvas.clientWidth);
      }
    }
    // Reading mode reserves the bottom (scroll-padding) for its playback bar.
    const inset = parseFloat(getComputedStyle(canvas).scrollPaddingBottom) || 0;
    const top = y < 0 || y + box.height > canvas.clientHeight - inset
      ? clamp(canvas.scrollTop + y - canvas.clientHeight * 0.25, 0, canvas.scrollHeight - canvas.clientHeight) : undefined;
    if (scrollX !== undefined && Math.abs(scrollX - canvas.scrollLeft) < 1) scrollX = undefined;
    const vertical = top !== undefined && Math.abs(top - canvas.scrollTop) >= 1 ? top : undefined;
    if (scrollX !== undefined || vertical !== undefined) {
      canvas.scrollTo({ left: scrollX ?? canvas.scrollLeft, top: vertical ?? canvas.scrollTop, behavior: smooth ? 'smooth' : 'auto' });
    }
  }, [quarter, playing, showCursor, doc, pages, view.zoom, view.layout]);

  function click(element: Element | null, shift: boolean, measureSelect: boolean, x: number, y: number, touch: boolean) {
    if (!element) return;
    // Fingers are bigger than noteheads: a touch or pen tap picks the nearest note within reach.
    const group = element.closest('g.note') ?? (touch && root.current && !element.closest('.mNum, .pgHead')
      ? noteAtPoint(root.current, x, y, TOUCH_SLOP) : null);
    const bar = element.closest<SVGGElement>('g.measure');
    const numberLabel = element.closest('.mNum');
    if (element.closest('.pgHead') && onEditHeader) {
      onEditHeader();
      return;
    }
    if (measureSelect || numberLabel) {
      const number = bar ? Number(bar.dataset.measure) : Number(numberLabel?.textContent);
      const ids = doc.notes.filter(note => !note.deleted && doc.measures[note.measure]?.number === number).map(note => note.id);
      onSelect(Array.from(new Set([...(shift ? selection : []), ...ids])));
      return;
    }
    const id = group ? noteId(group) : undefined;
    if (id === undefined) {
      if (!shift) onSelect([]);
      return;
    }
    onSelect(shift ? Array.from(new Set([...selection, id])) : [id]);
    // Clicking a note moves the playhead (and the seek bar) to it, while playing too.
    const note = notesById.get(id);
    if (note && group) onSeek(engravedOnset(group, note.on, doc.measures));
  }

  return <div className={`score-canvas layout-${view.layout}`} ref={root} data-project-id={doc.id} aria-label={t("Score pages")} tabIndex={-1}
    onDoubleClick={event => {
      if (!onParts) return;
      const label = (event.target as Element).closest('g.label');
      if (!label) return;
      const normalized = (value: string) => value.replace(/\s+/g, ' ').trim();
      const text = normalized(label.textContent ?? '');
      const labels = Array.from(label.closest('g.system')?.querySelectorAll('g.label') ?? [])
        .filter(item => normalized(item.textContent ?? '') === text);
      const matches = doc.parts?.filter(part => normalized(part.name) === text);
      const part = matches?.[Math.max(0, labels.indexOf(label))];
      if (part) {
        const chip = label.closest('.paper')?.querySelector<HTMLElement>('[data-part-id="' + CSS.escape(part.id) + '"] .inline-name');
        chip?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      }
    }}
    onScroll={() => {
      scroll.current = { top: root.current?.scrollTop ?? 0, left: root.current?.scrollLeft ?? 0 };
    }}
    onPointerDown={event => {
      if (event.button !== 0 || (event.target as Element).closest('button, input, .inline-name, g.label')) return;
      event.currentTarget.focus({ preventScroll: true });
      drag.current = { x: event.clientX, y: event.clientY, shift: event.shiftKey, touch: event.pointerType !== 'mouse', moved: false };
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => {
      const start = drag.current;
      if (!start) return;
      const distance = Math.hypot(event.clientX - start.x, event.clientY - start.y);
      // Touch and pen never draw a selection rectangle: a small slip stays a tap, and a swipe the browser does
      // not pan (sideways in the vertical layout) is a gesture, not a tap.
      if (start.touch) {
        if (distance > 10) start.moved = true;
        return;
      }
      if (distance < 5) return;
      start.rect = {
        x: Math.min(start.x, event.clientX), y: Math.min(start.y, event.clientY),
        width: Math.abs(event.clientX - start.x), height: Math.abs(event.clientY - start.y),
      };
      setRectangle(start.rect);
    }}
    onPointerUp={event => {
      const start = drag.current;
      drag.current = null;
      if (!start) return;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      if (start.moved) return;
      if (!start.rect) {
        click(document.elementFromPoint(event.clientX, event.clientY), event.shiftKey, event.ctrlKey || event.metaKey,
          event.clientX, event.clientY, start.touch);
        return;
      }
      const rect = start.rect;
      const ids = Array.from(root.current!.querySelectorAll('g.note')).flatMap(group => {
        const box = group.getBoundingClientRect();
        const id = noteId(group);
        const inside = box.right >= rect.x && box.left <= rect.x + rect.width
          && box.bottom >= rect.y && box.top <= rect.y + rect.height;
        return inside && id !== undefined ? [id] : [];
      });
      onSelect(Array.from(new Set([...(start.shift ? selection : []), ...ids])));
      setRectangle(null);
    }}
    onPointerCancel={() => {
      drag.current = null;
      setRectangle(null);
    }}>
    {loading && <div className="render-status glass glass-pill" role="status"><span className="spinner" />{t("Engraving…")}</div>}
    {failed && <div className="score-error"><span>{t("Score rendering failed")}</span><button className="button ghost small" onClick={() => setAttempt(value => value + 1)}>{t("Retry")}</button></div>}
    <div className="score-pages">
      {pages.map((svg, index) => <article className="paper" key={index} aria-label={t("Score page {0}", [index + 1])}
        style={{ width: pageWidth }}>
        <div className="paper-heading"><span>{doc.header?.title || doc.title}</span><PartNames parts={doc.parts} onChange={onParts} /></div>
        <div className="engraving" dangerouslySetInnerHTML={{ __html: svg }} />
        <div className="paper-footer"><span>{index + 1}</span><span>{pages.length}</span></div>
      </article>)}
    </div>
    <div ref={cursor} className="playhead" hidden />
    {rectangle && <div className="marquee" style={{ left: rectangle.x, top: rectangle.y, width: rectangle.width, height: rectangle.height }} />}
  </div>;
}
