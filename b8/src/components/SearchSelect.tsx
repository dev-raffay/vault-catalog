import { useEffect, useMemo, useRef, useState } from 'react';

export interface SelectOption {
  value: string;
  label: string;
  hint?: string;
}

interface Props {
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  id?: string;
  ariaLabel?: string;
  emptyText?: string;
  maxItems?: number;
}

/** Lowercase, drop vendor words and punctuation, so "i5 8400" finds "Intel Core i5-8400". */
function simplify(s: string): string {
  let t = s.toLowerCase();
  for (let i = 0; i < 3; i++) t = t.replace(/^(geforce|radeon|intel|amd|core)\s+/, '');
  return t.replace(/[^a-z0-9]+/g, ' ').trim();
}

/** A searchable pick list. Type to filter, click or press Enter to choose. */
export default function SearchSelect({ options, value, onChange, placeholder, id, ariaLabel, emptyText, maxItems = 60 }: Props) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const listId = (id || 'combo') + '-list';
  const selected = options.find((o) => o.value === value);

  const filtered = useMemo(() => {
    const q = simplify(text);
    if (!q) return options.slice(0, maxItems);
    const hits: { o: SelectOption; rank: number; extra: number }[] = [];
    for (const o of options) {
      const s = simplify(o.label);
      let rank = -1;
      if (s === q) rank = 0;
      else if (s.startsWith(q)) rank = 1;
      else if (s.includes(' ' + q)) rank = 2; // q is a full word later in the name
      else if (s.includes(q)) rank = 3;
      if (rank >= 0) hits.push({ o, rank, extra: s.length - q.length });
    }
    // On a tie, the shorter name wins: "RTX 3060" before "RTX 3060 Ti" for the query "3060".
    hits.sort((a, b) => a.rank - b.rank || a.extra - b.extra);
    return hits.slice(0, maxItems).map((h) => h.o);
  }, [options, text, maxItems]);

  useEffect(() => {
    if (!open) {
      setText('');
      setActive(0);
    }
  }, [open]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  const pick = (v: string) => {
    onChange(v);
    setOpen(false);
  };

  return (
    <div
      className="combo"
      ref={rootRef}
      onBlur={(e) => {
        if (!rootRef.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <input
        id={id}
        className="combo-input"
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && filtered[active] ? `${listId}-opt-${active}` : undefined}
        aria-label={ariaLabel}
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        value={open ? text : selected?.label ?? ''}
        onChange={(e) => {
          setText(e.target.value);
          setActive(0);
          if (!open) setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
            setActive((a) => Math.max(0, Math.min(filtered.length - 1, a + 1)));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(0, a - 1));
          } else if (e.key === 'Enter') {
            if (open && filtered[active]) {
              e.preventDefault();
              pick(filtered[active].value);
            }
          } else if (e.key === 'Escape') {
            setOpen(false);
          }
        }}
      />
      <span className="combo-caret" aria-hidden="true">
        ▾
      </span>
      {open && (
        <ul className="combo-list" role="listbox" id={listId}>
          {filtered.length === 0 && <li className="combo-empty">{emptyText ?? 'No match'}</li>}
          {filtered.map((o, i) => (
            <li
              key={o.value}
              id={`${listId}-opt-${i}`}
              role="option"
              aria-selected={o.value === value}
              className={'combo-option' + (i === active ? ' is-active' : '') + (o.value === value ? ' is-selected' : '')}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(o.value);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <span className="combo-label">{o.label}</span>
              {o.hint && <span className="combo-hint">{o.hint}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
