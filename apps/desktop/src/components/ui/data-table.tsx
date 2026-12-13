import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Search, X } from 'lucide-react';
import { useDebouncedValue } from '../../hooks/useUxPatterns';
import { TableSkeleton } from './skeleton';

export interface DataTableColumn<T> {
  key: string;
  header: string;
  sortable?: boolean;
  sortValue?: (row: T) => string | number;
  align?: 'left' | 'right';
  className?: string;
  render: (row: T) => React.ReactNode;
}

export interface DataTableProps<T> {
  data: T[];
  columns: DataTableColumn<T>[];
  getRowId: (row: T) => string;
  loading?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
  searchFilter?: (row: T, query: string) => boolean;
  filterBar?: React.ReactNode;
  selectable?: boolean;
  selectedIds?: Set<string>;
  onSelectionChange?: (ids: Set<string>) => void;
  bulkActions?: React.ReactNode;
  pageSize?: number;
  emptyTitle?: string;
  emptyAction?: React.ReactNode;
}

export function DataTable<T>({
  data,
  columns,
  getRowId,
  loading = false,
  searchable = true,
  searchPlaceholder = 'Search…',
  searchFilter,
  filterBar,
  selectable = false,
  selectedIds,
  onSelectionChange,
  bulkActions,
  pageSize = 10,
  emptyTitle = 'No matching records found.',
  emptyAction,
}: DataTableProps<T>) {
  const [searchInput, setSearchInput] = useState('');
  const debouncedQuery = useDebouncedValue(searchInput.trim().toLowerCase(), 200);
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const sortableColumns = columns.filter(col => col.sortable && col.sortValue);

  const filtered = useMemo(() => {
    if (!debouncedQuery || !searchFilter) return data;
    return data.filter((row) => searchFilter(row, debouncedQuery));
  }, [data, debouncedQuery, searchFilter]);

  const sorted = useMemo(() => {
    if (!sortKey) return filtered;
    const col = columns.find((c) => c.key === sortKey);
    if (!col?.sortValue) return filtered;
    const getter = col.sortValue;
    return [...filtered].sort((a, b) => {
      const va = getter(a);
      const vb = getter(b);
      if (typeof va === 'number' && typeof vb === 'number') {
        return sortDir === 'asc' ? va - vb : vb - va;
      }
      return sortDir === 'asc'
        ? String(va).localeCompare(String(vb))
        : String(vb).localeCompare(String(va));
    });
  }, [filtered, sortKey, sortDir, columns]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return sorted.slice(start, start + pageSize);
  }, [sorted, safePage, pageSize]);

  function toggleSort(key: string) {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
    setPage(1);
  }

  const allPageIds = pagedRows.map(getRowId);
  const allSelectedOnPage =
    selectable &&
    allPageIds.length > 0 &&
    allPageIds.every((id) => selectedIds?.has(id));

  function toggleSelectAll() {
    if (!onSelectionChange) return;
    const next = new Set(selectedIds ?? []);
    if (allSelectedOnPage) {
      allPageIds.forEach((id) => next.delete(id));
    } else {
      allPageIds.forEach((id) => next.add(id));
    }
    onSelectionChange(next);
  }

  function toggleRow(id: string) {
    if (!onSelectionChange) return;
    const next = new Set(selectedIds ?? []);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onSelectionChange(next);
  }

  return (
    <div className="min-w-0 space-y-3">
      {/* Search + Advanced Filter Bar */}
      {(searchable || filterBar) && (
        <div className="flex flex-wrap items-center gap-3">
          {searchable && (
            <div className="relative basis-full min-w-0 sm:flex-1 sm:max-w-sm">
              <Search className="w-3.5 h-3.5 text-[#979797] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => {
                  setSearchInput(e.target.value);
                  setPage(1);
                }}
                aria-label={searchPlaceholder}
                placeholder={searchPlaceholder}
                className="w-full rounded-md bg-white border border-[#d4d4d4] pl-9 pr-8 py-2 text-xs text-black placeholder:text-[#979797] focus-visible:outline-2 focus-visible:outline-black transition-colors"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    setPage(1);
                  }}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#979797] hover:text-black cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}
          {filterBar}
        </div>
      )}
      {!loading && sortableColumns.length > 0 && (
        <div className="flex flex-wrap gap-2 md:hidden">
          <select aria-label="Sort records by" className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-2 text-sm"
            value={sortKey ?? ''} onChange={event => { setSortKey(event.target.value || null); setSortDir('asc'); setPage(1); }}>
            <option value="">Default order</option>
            {sortableColumns.map(col => <option key={col.key} value={col.key}>{col.header}</option>)}
          </select>
          {sortKey && (
            <button type="button" aria-label={sortDir === 'asc' ? 'Switch to descending order' : 'Switch to ascending order'}
              onClick={() => toggleSort(sortKey)} className="flex size-11 shrink-0 items-center justify-center rounded-md border border-border">
              {sortDir === 'asc' ? <ArrowUp size={16} aria-hidden="true" /> : <ArrowDown size={16} aria-hidden="true" />}
            </button>
          )}
        </div>
      )}

      {/* Bulk Action Bar */}
      {selectable && selectedIds && selectedIds.size > 0 && bulkActions && (
        <div className="bg-[#F9FFFB] border border-[#01FF66]/50 rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs font-medium text-black">
            {selectedIds.size} selected
          </span>
          <div className="flex items-center gap-2">{bulkActions}</div>
        </div>
      )}

      {/* Table or Skeleton */}
      {loading ? (
        <TableSkeleton rows={5} cols={columns.length + (selectable ? 1 : 0)} />
      ) : (
        <div className="bg-white border border-[#eeeeee] rounded-lg overflow-hidden shadow-xs">
          <div className="md:overflow-x-auto">
            <table role="table" className="block w-full text-sm text-left md:table">
              <thead className="hidden bg-[#F9F9F9] border-b border-[#eeeeee] text-[#555555] md:table-header-group">
                <tr>
                  {selectable && (
                    <th className="px-4 py-3 w-10">
                      <input
                        type="checkbox"
                        checked={allSelectedOnPage}
                        onChange={toggleSelectAll}
                        aria-label="Select all rows on page"
                        className="rounded border-[#d4d4d4] accent-black cursor-pointer"
                      />
                    </th>
                  )}
                  {columns.map((col) => (
                    <th
                      key={col.key}
                      scope="col"
                      aria-sort={sortKey === col.key ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}
                      className={`px-4 py-3 text-[13px] font-medium ${
                        col.align === 'right' ? 'text-right' : 'text-left'
                      } ${col.className ?? ''}`}
                    >
                      {col.sortable && col.sortValue ? (
                        <button
                          type="button"
                          onClick={() => toggleSort(col.key)}
                          className="inline-flex items-center gap-1.5 hover:text-black transition-colors cursor-pointer"
                        >
                          {col.header}
                          {sortKey === col.key ? (
                            sortDir === 'asc' ? (
                              <ArrowUp className="w-3 h-3 text-black" />
                            ) : (
                              <ArrowDown className="w-3 h-3 text-black" />
                            )
                          ) : (
                            <ArrowUpDown className="w-3 h-3 opacity-40" />
                          )}
                        </button>
                      ) : (
                        col.header
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody role="rowgroup" className="block divide-y divide-[#eeeeee] md:table-row-group">
                {pagedRows.map((row) => {
                  const id = getRowId(row);
                  const isSelected = Boolean(selectedIds?.has(id));
                  return (
                    <tr
                      key={id}
                      role="row"
                      className={`vox-glass-row grid gap-2 p-3 md:table-row ${isSelected ? 'bg-[#F9FFFB]' : ''}`}
                    >
                      {selectable && (
                        <td role="cell" className="md:px-4 md:py-3">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleRow(id)}
                            aria-label={`Select row ${id}`}
                            className="rounded border-[#d4d4d4] accent-black cursor-pointer"
                          />
                        </td>
                      )}
                      {columns.map((col) => (
                        <td
                          key={col.key}
                          role="cell"
                          className={`min-w-0 text-[#1d1d1d] md:px-4 md:py-3 ${col.align === 'right' ? 'md:text-right' : 'text-left'} ${col.className ?? ''}`}
                        >
                          <span className="block text-xs font-medium text-muted-foreground md:hidden">{col.header}</span>
                          {col.render(row)}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {pagedRows.length === 0 && (
            <div className="py-16 text-center space-y-3">
              <p className="text-sm text-[#555555]">{emptyTitle}</p>
              {emptyAction}
            </div>
          )}

          {/* Pagination Footer */}
          {sorted.length > 0 && (
            <div className="px-3 py-3 border-t border-[#eeeeee] bg-[#F9F9F9] flex flex-wrap items-center justify-between gap-2 text-xs text-[#555555]">
              <span className="tabular-nums">
                Showing {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, sorted.length)} of {sorted.length}
              </span>
              {totalPages > 1 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="flex size-11 items-center justify-center rounded-md bg-white border border-[#d4d4d4] disabled:opacity-40 hover:text-black cursor-pointer disabled:cursor-not-allowed md:size-7"
                    aria-label="Previous page"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span className="px-2 tabular-nums">
                    {safePage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="flex size-11 items-center justify-center rounded-md bg-white border border-[#d4d4d4] disabled:opacity-40 hover:text-black cursor-pointer disabled:cursor-not-allowed md:size-7"
                    aria-label="Next page"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
