import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useIsMobile } from '../hooks/common';

/** Go back within the app, or to `fallback` when the page was opened directly (deep link / new tab). */
export function useBack(fallback = '/more') {
  const nav = useNavigate();
  return () => ((window.history.state as { idx?: number } | null)?.idx ? nav(-1) : nav(fallback));
}

/**
 * Compact page title bar used by every top-level page. On phones it respects the safe area and, for pages
 * reached from the Menu tab, shows a back arrow so users are never stranded.
 */
export function PageHeader({ title, sub, right, back, children, className = '' }: { title: ReactNode; sub?: ReactNode; right?: ReactNode; back?: boolean | string; children?: ReactNode; className?: string }) {
  const mobile = useIsMobile();
  const goBack = useBack(typeof back === 'string' ? back : '/more');
  return (
    <div className={`pt-safe shrink-0 border-b border-line bg-panel ${className}`}>
      <div className="flex min-h-[44px] items-center gap-1.5 px-2 md:px-3">
        {mobile && back ? (
          <button className="icon-btn h-9 w-9 shrink-0" onClick={goBack} aria-label="Back">
            <ArrowLeft size={20} />
          </button>
        ) : (
          <span className="w-1" />
        )}
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[17px] font-bold leading-tight">{title}</h1>
          {sub && <div className="truncate text-[11px] text-muted">{sub}</div>}
        </div>
        {right}
      </div>
      {children}
    </div>
  );
}
