import { useCallback, useLayoutEffect, useRef } from "react";
import { useTranscriptStore } from "../stores/transcriptStore";
import type { TranscriptSegment } from "../lib/types";

const FOLLOW_THRESHOLD = 30;

export function useTranscriptFollow(segments: TranscriptSegment[], query: string, hasSelection: boolean) {
  const autoScroll = useTranscriptStore((s) => s.autoScroll);
  const setAutoScroll = useTranscriptStore((s) => s.setAutoScroll);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const animation = useRef<{ frame: number; target: number } | null>(null);
  const lastTarget = useRef<number | null>(null);
  const readingTop = useRef(0);
  const wasSearching = useRef(false);

  const cancelScrollAnimation = useCallback(() => {
    if (animation.current) cancelAnimationFrame(animation.current.frame);
    animation.current = null;
    lastTarget.current = null;
  }, []);

  // Filtering can collapse the scroller to zero. Restore the reader's position on exit.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) readingTop.current = 0;
    else if (query) el.scrollTop = 0;
    else if (wasSearching.current && !autoScroll) el.scrollTop = readingTop.current;
    else readingTop.current = el.scrollTop;
    wasSearching.current = !!query;
  }, [query, autoScroll]);

  // Text can grow without a segment update (late translations, font or panel changes).
  // Observe the two boxes only while following. Keep older webviews usable without RO.
  const hasSegments = segments.length > 0;
  const following = autoScroll && !query && hasSegments;
  const fallback = typeof ResizeObserver === "undefined" ? segments : null;
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const content = contentRef.current;
    if (!following || !el || !content) return;
    let active = true;
    const follow = () => {
      if (!active || !el.clientHeight) return;
      const target = el.scrollHeight - el.clientHeight;
      if (animation.current?.target === target) return;
      cancelScrollAnimation();
      lastTarget.current = target;
      const start = el.scrollTop;
      const distance = target - start;
      if (Math.abs(distance) < 1) return;
      // Skip a long pan through old lines when resuming or receiving a backlog.
      if (distance < 0 || distance >= el.clientHeight || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
        el.scrollTop = target;
        return;
      }
      const duration = Math.min(400, Math.max(150, distance * 0.8));
      const startTime = performance.now();
      const step = (now: number) => {
        const progress = Math.min(1, Math.max(0, (now - startTime) / duration));
        el.scrollTop = start + distance * (1 - Math.pow(1 - progress, 3));
        animation.current = progress < 1 ? { frame: requestAnimationFrame(step), target } : null;
      };
      animation.current = { frame: requestAnimationFrame(step), target };
    };
    follow();
    const observer = !fallback ? new ResizeObserver(follow) : null;
    observer?.observe(el);
    observer?.observe(content);
    return () => {
      active = false;
      observer?.disconnect();
      cancelScrollAnimation();
    };
  }, [following, fallback, cancelScrollAnimation]);

  // Detaching on pause makes the next layout read expensive in WebKit. Chromium
  // scrolls faster without a blocking listener, so release it there while reading.
  const watchWheel = hasSegments && (following || !/(?:Chrome|Chromium)\//.test(navigator.userAgent));
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!watchWheel || !el) return;
    // A queued follow write can swallow the first upward wheel step in WebKit.
    // Check the store directly: another step can arrive before React commits the pause.
    const wheel = (event: WheelEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      if (event.deltaY >= 0 || Math.abs(event.deltaX) > -event.deltaY) return;
      if (wasSearching.current || !useTranscriptStore.getState().autoScroll) return;
      cancelScrollAnimation();
      if (!event.cancelable || event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL || el.scrollTop <= 0) return;
      const top = Math.max(0, el.scrollTop + event.deltaY);
      if (el.scrollHeight - el.clientHeight - top < FOLLOW_THRESHOLD) return;
      event.preventDefault();
      el.scrollTop = top;
      setAutoScroll(false);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [watchWheel, cancelScrollAnimation, setAutoScroll]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (animation.current || query || !el) return;
    const bottom = el.scrollHeight - el.clientHeight;
    // A resize can clamp scrollTop and queue a scroll event before the observer runs.
    // Wait for the new geometry unless wheel, touch or keyboard input cancelled the follow.
    if (lastTarget.current !== null && bottom !== lastTarget.current && typeof ResizeObserver !== "undefined") return;
    readingTop.current = el.scrollTop;
    const atBottom = Math.abs(bottom - el.scrollTop) < FOLLOW_THRESHOLD;
    if (atBottom && !autoScroll && !hasSelection) setAutoScroll(true);
    else if (!atBottom && autoScroll) setAutoScroll(false);
  }, [autoScroll, setAutoScroll, query, hasSelection]);

  return { scrollRef, contentRef, handleScroll, cancelScrollAnimation, autoScroll, setAutoScroll };
}
