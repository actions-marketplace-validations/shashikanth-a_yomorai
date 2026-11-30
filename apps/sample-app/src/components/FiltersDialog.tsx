import { useEffect, useRef } from 'react';
import type { KeyboardEvent, MouseEvent } from 'react';
import type { Category } from '../data/products';
import { categories } from '../data/products';

export interface FiltersDialogProps {
  selected: readonly Category[];
  onToggle: (category: Category) => void;
  onClose: () => void;
}

const focusable = 'button:not([disabled]), input:not([disabled]), select, textarea, a[href]';

export function FiltersDialog({ selected, onToggle, onClose }: FiltersDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    return () => opener?.focus();
  }, []);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'Tab') return;
    const items = dialogRef.current?.querySelectorAll<HTMLElement>(focusable);
    const first = items?.[0];
    const last = items?.[items.length - 1];
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function onBackdropClick(event: MouseEvent<HTMLDivElement>) {
    if (event.target === event.currentTarget) onClose();
  }

  return (
    <div className="dialog-backdrop" onMouseDown={onBackdropClick}>
      <div
        ref={dialogRef}
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="filters-title"
        onKeyDown={onKeyDown}
      >
        <div className="dialog__header">
          <h2 id="filters-title">Filters</h2>
          <button ref={closeRef} type="button" className="icon-button" aria-label="Close dialog" onClick={onClose}>
            <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
              <path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        <fieldset>
          <legend>Show products in</legend>
          {categories.map((category) => (
            <label className="check" key={category}>
              <input
                type="checkbox"
                name="category"
                value={category}
                checked={selected.includes(category)}
                onChange={() => onToggle(category)}
              />
              {category}
            </label>
          ))}
        </fieldset>
      </div>
    </div>
  );
}
