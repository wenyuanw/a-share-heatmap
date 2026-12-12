"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";

// Row zero stays mounted for the sticky selection. Measure the actual CSS row
// and scrollport, since the mobile sheet, font size and viewport can all vary.
export function StockList<T extends { code: string }>({
  items, children, listRef, className, maxHeight, estimatedRowHeight,
}: {
  items: T[];
  children: (stock: T, loadImage: boolean) => ReactNode;
  listRef?: RefObject<HTMLDivElement | null>;
  className: string;
  maxHeight?: number;
  estimatedRowHeight: number;
}) {
  const localRef = useRef<HTMLDivElement>(null);
  const ref = listRef ?? localRef;
  const [viewport, setViewport] = useState({
    top: 0, height: maxHeight ?? 480, row: estimatedRowHeight,
  });
  const firstCode = items[0]?.code;

  useLayoutEffect(() => {
    const list = ref.current;
    const first = list?.firstElementChild;
    if (!list || !first) return;
    const measure = () => {
      const row = first.getBoundingClientRect().height;
      if (!row) return;
      const height = list.clientHeight;
      const top = Math.floor(list.scrollTop / row);
      setViewport((last) => last.row === row && last.height === height && last.top === top
        ? last : { top, height, row });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(first);
    observer.observe(list);
    return () => observer.disconnect();
  }, [ref, firstCode]);

  const overscan = 4;
  const visible = Math.ceil(viewport.height / viewport.row) + 1;
  const start = Math.max(1, Math.min(viewport.top - overscan, items.length - visible - overscan));
  const end = Math.min(items.length, start + visible + 2 * overscan);

  // A smooth Home/End jump can pass through every stock. Keep already-visible
  // images in place, but wait until scrolling settles to request new charts.
  const [imageStart, setImageStart] = useState(start);
  useEffect(() => {
    if (start === imageStart) return;
    const timer = window.setTimeout(() => setImageStart(start), 90);
    return () => window.clearTimeout(timer);
  }, [imageStart, start]);

  return (
    <div
      ref={ref}
      className={className}
      style={{ maxHeight, overflowAnchor: "none" }}
      onScroll={(event) => {
        const top = Math.floor(event.currentTarget.scrollTop / viewport.row);
        if (top !== viewport.top) setViewport((last) => ({ ...last, top }));
      }}
    >
      {items[0] && children(items[0], true)}
      {start > 1 && <div aria-hidden style={{ height: (start - 1) * viewport.row }} />}
      {items.slice(start, end).map((item, index) => {
        const offset = start + index - imageStart;
        return children(item, offset >= 0 && offset < visible + 2 * overscan);
      })}
      {end < items.length && <div aria-hidden style={{ height: (items.length - end) * viewport.row }} />}
    </div>
  );
}
