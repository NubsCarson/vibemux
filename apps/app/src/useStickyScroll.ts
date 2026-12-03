// spec/app/index.md, "Sticky-bottom scroll follow pauses while browsing history and snaps back on jump or switch"
import { useCallback, useRef, useState } from "react";

const STICKY_BOTTOM_THRESHOLD_PX = 24;

export interface StickyBottomScrollOptions {
  readonly resetKey: string;
  readonly onBrowseHistory?: () => void;
  readonly onFollowBottom?: () => void;
}

export interface StickyBottomScrollResult {
  readonly containerRef: (node: HTMLDivElement | null) => (() => void) | void;
  readonly browsingHistory: boolean;
  readonly jumpToLatest: () => void;
  readonly scrollTargetIntoView: (target: HTMLElement | null) => void;
}

export function isNearScrollBottom(
  scrollHeight: number,
  scrollTop: number,
  clientHeight: number,
  thresholdPx = STICKY_BOTTOM_THRESHOLD_PX,
): boolean {
  const overflowing = scrollHeight > clientHeight + thresholdPx;
  if (!overflowing) return true;
  return scrollHeight - scrollTop - clientHeight <= thresholdPx;
}

export function useStickyBottomScroll({
  resetKey,
  onBrowseHistory,
  onFollowBottom,
}: StickyBottomScrollOptions): StickyBottomScrollResult {
  const [browsingHistory, setBrowsingHistory] = useState(false);
  const nodeRef = useRef<HTMLDivElement | null>(null);
  const pinnedRef = useRef(true);

  const jumpToLatest = useCallback(() => {
    pinnedRef.current = true;
    setBrowsingHistory((prev) => (prev ? false : prev));
    const el = nodeRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
    onFollowBottom?.();
  }, [onFollowBottom]);

  const scrollTargetIntoView = useCallback((target: HTMLElement | null) => {
    const container = nodeRef.current;
    if (!container || !target) return;
    const containerRect = container.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const targetTopInScroll = targetRect.top - containerRect.top + container.scrollTop;
    const centeredTop = Math.max(
      0,
      targetTopInScroll - Math.max(0, (container.clientHeight - targetRect.height) / 2),
    );
    const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
    const clampedTop = Math.min(maxScrollTop, centeredTop);
    const nearBottom = isNearScrollBottom(container.scrollHeight, clampedTop, container.clientHeight);
    if (!nearBottom) {
      pinnedRef.current = false;
    }
    container.scrollTop = clampedTop;
  }, []);

  const containerRef = useCallback(
    (node: HTMLDivElement | null) => {
      nodeRef.current = node;
      if (!node) return;
      node.dataset.scrollKey = resetKey;
      pinnedRef.current = true;
      setBrowsingHistory((prev) => (prev ? false : prev));

      const scrollToBottom = () => {
        node.scrollTop = node.scrollHeight;
      };

      scrollToBottom();

      const handleScroll = () => {
        const atBottom = isNearScrollBottom(node.scrollHeight, node.scrollTop, node.clientHeight);
        if (!atBottom) {
          if (pinnedRef.current) {
            pinnedRef.current = false;
            setBrowsingHistory(true);
            onBrowseHistory?.();
          }
        } else if (!pinnedRef.current) {
          pinnedRef.current = true;
          setBrowsingHistory(false);
          onFollowBottom?.();
        }
      };

      node.addEventListener("scroll", handleScroll, { passive: true });

      let mutationObserver: MutationObserver | null = null;
      if (typeof MutationObserver !== "undefined") {
        mutationObserver = new MutationObserver(() => {
          if (pinnedRef.current) {
            scrollToBottom();
          }
        });
        mutationObserver.observe(node, {
          childList: true,
          subtree: true,
          characterData: true,
        });
      }

      let resizeObserver: ResizeObserver | null = null;
      if (typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(() => {
          if (pinnedRef.current) {
            scrollToBottom();
          }
        });
        resizeObserver.observe(node);
        if (node.firstElementChild) {
          resizeObserver.observe(node.firstElementChild);
        }
      }

      return () => {
        node.removeEventListener("scroll", handleScroll);
        mutationObserver?.disconnect();
        resizeObserver?.disconnect();
        if (nodeRef.current === node) {
          nodeRef.current = null;
        }
      };
    },
    [resetKey, onBrowseHistory, onFollowBottom],
  );

  return { containerRef, browsingHistory, jumpToLatest, scrollTargetIntoView };
}
