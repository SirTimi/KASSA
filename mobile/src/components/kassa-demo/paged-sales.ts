import { useCallback, useEffect, useRef, useState } from 'react';
import type { CheckoutSale, KassaScope } from './api';
import { salesPageQuery, type SalesFilters } from './sales-query';

export type SalesSummary = { received: string; successful: number; pending: number; failed: number };
type SalesPage = { items: CheckoutSale[]; page: number; pages: number; total: number; summary: SalesSummary };
type Loaded = { sales: CheckoutSale[]; page: number; pages: number; total: number; summary: SalesSummary | null };
const nothing: Loaded = { sales: [], page: 0, pages: 0, total: 0, summary: null };
type Request = <T>(path: string) => Promise<T>;

/**
 * The branch's sales, fetched a page at a time with the filters applied by the
 * server. `load()` starts again from the newest; `loadMore()` adds older ones.
 * Totals in `summary` cover every matching sale, not only the rows loaded.
 */
export function usePagedSales(request: Request, scope: KassaScope | null, filters: SalesFilters) {
  const [data, setData] = useState<Loaded>(nothing);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  // Only the answer to the latest request is kept, so a slow old reply cannot
  // overwrite the list after the filters have changed.
  const latest = useRef(0);
  const { period, status, channel, search } = filters;

  const fetchPage = useCallback(async (page: number, alive: () => boolean = () => true) => {
    if (!scope) return;
    const mine = ++latest.current;
    const current = () => alive() && latest.current === mine;
    if (page === 1) setLoading(true); else setLoadingMore(true);
    setError('');
    try {
      const result = await request<SalesPage>('sales/page?' +
        salesPageQuery(scope, { period, status, channel, search }, page));
      if (!result || !Array.isArray(result.items)) throw new Error('Unexpected transactions response.');
      if (current()) setData(previous => {
        const kept = page === 1 ? [] : previous.sales;
        const seen = new Set(kept.map(sale => sale.id));
        return {
          sales: [...kept, ...result.items.filter(sale => !seen.has(sale.id))],
          page: result.page, pages: result.pages, total: result.total, summary: result.summary,
        };
      });
    } catch (cause) {
      if (current()) {
        if (page === 1) setData(nothing);
        setError(cause instanceof Error ? cause.message : 'Unable to load transactions.');
      }
    } finally {
      if (current()) { setLoading(false); setLoadingMore(false); }
    }
  }, [request, scope, period, status, channel, search]);

  const load = useCallback((alive?: () => boolean) => fetchPage(1, alive), [fetchPage]);
  const clear = useCallback(() => { latest.current++; setData(nothing); setLoading(false); setLoadingMore(false); }, []);
  const hasMore = data.page > 0 && data.page < data.pages;
  const nextPage = data.page + 1;
  const loadMore = useCallback(() => {
    if (hasMore && !loading && !loadingMore) void fetchPage(nextPage);
  }, [hasMore, loading, loadingMore, fetchPage, nextPage]);

  return { ...data, loading, loadingMore, error, hasMore, load, loadMore, clear };
}

/** The text someone is typing, handed on once they pause, so each keystroke is not a server request. */
export function useSettledText(text: string, delayMs = 400): string {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), delayMs);
    return () => clearTimeout(timer);
  }, [text, delayMs]);
  return settled;
}
