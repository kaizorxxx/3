import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';

export interface FloatingNavItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  badgeCount?: number;
}

interface FloatingNavProps {
  items: FloatingNavItem[];
  activeId: string | null;
  onSelect: (id: string) => void;
  ariaLabel?: string;
}

export function FloatingNav({
  items,
  activeId,
  onSelect,
  ariaLabel = 'Navigasi utama',
}: FloatingNavProps) {
  const activeIndex = items.findIndex((item) => item.id === activeId);
  const [indicatorStyle, setIndicatorStyle] = useState<{
    width: number;
    left: number;
    ready: boolean;
  }>({ width: 0, left: 0, ready: false });

  const containerRef = useRef<HTMLDivElement>(null);
  const btnRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    const updateIndicator = () => {
      if (activeIndex < 0) {
        setIndicatorStyle((prev) => ({ ...prev, ready: false }));
        return;
      }
      const btn = btnRefs.current[activeIndex];
      const container = containerRef.current;
      if (!btn || !container) return;

      const btnRect = btn.getBoundingClientRect();
      const containerRect = container.getBoundingClientRect();

      setIndicatorStyle({
        width: btnRect.width,
        left: btnRect.left - containerRect.left,
        ready: true,
      });
    };

    updateIndicator();

    const observer =
      typeof ResizeObserver !== 'undefined' && containerRef.current
        ? new ResizeObserver(updateIndicator)
        : null;
    if (observer && containerRef.current) {
      observer.observe(containerRef.current);
    }

    window.addEventListener('resize', updateIndicator);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', updateIndicator);
    };
  }, [activeIndex, items.length]);

  return (
    <nav
      aria-label={ariaLabel}
      className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-24px)] max-w-md px-1"
    >
      <div
        ref={containerRef}
        className="relative flex items-center justify-between bg-[#191C22]/95 backdrop-blur-xl shadow-xl mui-elevation-3 rounded-full p-1.5 border border-white/[0.10]"
      >
        {items.map((item, index) => {
          const isActive = index === activeIndex;
          return (
            <button
              key={item.id}
              type="button"
              ref={(el) => {
                btnRefs.current[index] = el;
              }}
              onClick={() => onSelect(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative z-10 flex flex-col items-center justify-center flex-1 min-h-[48px] px-2 py-2 text-sm font-medium rounded-full transition-colors cursor-pointer ${
                isActive
                  ? 'text-[#C2E7FF]'
                  : 'text-[#8E9099] hover:text-[#E2E2E9]'
              }`}
            >
              <div className="relative z-10 flex items-center justify-center">
                {item.icon}
                {item.badgeCount !== undefined && item.badgeCount > 0 && (
                  <span className="sr-only">({item.badgeCount} item)</span>
                )}
              </div>
              <span className="z-10 text-[11px] sm:text-xs mt-1 leading-none whitespace-nowrap">
                {item.label}
              </span>
            </button>
          );
        })}

        {/* Spring-Animated Sliding Active Indicator */}
        {indicatorStyle.ready && (
          <motion.div
            aria-hidden="true"
            initial={false}
            animate={{
              width: indicatorStyle.width,
              left: indicatorStyle.left,
              opacity: 1,
            }}
            transition={{ type: 'spring', stiffness: 400, damping: 30 }}
            className="pointer-events-none absolute top-1.5 bottom-1.5 rounded-full bg-[#A8C7FA]/20 border border-[#A8C7FA]/25"
          />
        )}
      </div>
    </nav>
  );
}

export default FloatingNav;
