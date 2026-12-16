import { Plus, X } from 'lucide-react';
import { cloneElement, type ReactElement, type ReactNode, useId, useState } from 'react';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { cn } from '@/lib/utils';

interface ControlProps { id?: string; 'aria-invalid'?: boolean; 'aria-describedby'?: string }

/** Label, control, hint and error, connected for screen readers. */
export function Field({ label, hint, error, children, className }: { label: string; hint?: ReactNode; error?: string; children: ReactElement<ControlProps>; className?: string }) {
  const id = useId();
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cn('space-y-1', className)}>
      <label htmlFor={id} className="block font-medium">{label}</label>
      {cloneElement(children, { id, 'aria-invalid': error ? true : undefined, 'aria-describedby': describedBy })}
      {hint && <p id={`${id}-hint`} className="text-sm text-muted-foreground">{hint}</p>}
      {error && <p id={`${id}-error`} className="text-sm font-medium text-destructive">{error}</p>}
    </div>
  );
}

/** A list of short texts. Enter or comma adds one. */
export function TagInput({ value, onChange, id, placeholder, ...aria }: ControlProps & { value: string[]; onChange: (v: string[]) => void; placeholder?: string }) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const fresh = draft.split(',').map((s) => s.trim()).filter((s) => s && !value.some((v) => v.toLowerCase() === s.toLowerCase()));
    if (fresh.length) onChange([...value, ...fresh]);
    setDraft('');
  };
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Input
          id={id} {...aria} value={draft} placeholder={placeholder} onChange={(e) => setDraft(e.target.value)} onBlur={add}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); } }}
        />
        <Button variant="outline" size="icon" aria-label="Add" onClick={add}><Plus /></Button>
      </div>
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {value.map((v) => (
            <li key={v} className="inline-flex items-center gap-1 rounded-sm bg-info-soft py-0.5 pr-0.5 pl-2 text-sm">
              {v}
              <button type="button" className="grid size-6 place-items-center rounded-sm hover:bg-surface" aria-label={`Remove ${v}`} onClick={() => onChange(value.filter((x) => x !== v))}><X className="size-3.5" /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function CheckGroup<T extends string>({ legend, options, value, onChange, hint }: { legend: string; options: readonly { value: T; label: string }[]; value: T[]; onChange: (v: T[]) => void; hint?: string }) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-x-5 gap-y-1">
        {options.map((o) => (
          <label key={o.value} className="inline-flex min-h-8 items-center gap-2">
            <input type="checkbox" className="size-4 accent-primary" checked={value.includes(o.value)} onChange={(e) => onChange(e.target.checked ? [...value, o.value] : value.filter((v) => v !== o.value))} />
            {o.label}
          </label>
        ))}
      </div>
      {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
    </fieldset>
  );
}
