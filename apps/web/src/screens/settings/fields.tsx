import { createContext, useContext, useId, type ReactNode } from 'react';

/** The draft being edited, its field errors, and whether editing is allowed. */
export interface FormCtx {
  get: (path: string) => unknown;
  set: (path: string, value: unknown) => void;
  errors: Map<string, string[]>;
  readOnly: boolean;
}
export const Form = createContext<FormCtx | null>(null);
export const useForm = (): FormCtx => useContext(Form)!;

/** Errors at this path and, when `deep`, below it. */
export function errorsAt(errors: Map<string, string[]>, path: string, deep = false): string[] {
  const out = [...(errors.get(path) ?? [])];
  if (deep) for (const [k, v] of errors) if (k.startsWith(path + '.')) out.push(...v.map((m) => k.slice(path.length + 1) + ': ' + m));
  return out;
}

function FieldErrors({ id, list }: { id: string; list: string[] }) {
  if (!list.length) return null;
  return (
    <span id={id} className="err" role="alert" data-testid="field-error">
      {list.join(' ')}
    </span>
  );
}

export function TextField({ path, label, hint, mono, placeholder, type = 'text' }: { path: string; label: string; hint?: ReactNode; mono?: boolean; placeholder?: string; type?: string }) {
  const f = useForm();
  const id = useId();
  const errs = errorsAt(f.errors, path);
  const v = f.get(path);
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type={type}
        className={'input' + (mono ? ' mono' : '')}
        value={v === undefined || v === null ? '' : String(v)}
        placeholder={placeholder}
        disabled={f.readOnly}
        aria-invalid={errs.length > 0}
        aria-describedby={errs.length ? id + '-e' : hint ? id + '-h' : undefined}
        data-path={path}
        onChange={(e) => f.set(path, e.target.value === '' ? undefined : e.target.value)}
      />
      {hint && !errs.length && (
        <span id={id + '-h'} className="hint">
          {hint}
        </span>
      )}
      <FieldErrors id={id + '-e'} list={errs} />
    </div>
  );
}

export function NumberField({ path, label, hint, step = 'any', min, max }: { path: string; label: string; hint?: ReactNode; step?: string; min?: number; max?: number }) {
  const f = useForm();
  const id = useId();
  const errs = errorsAt(f.errors, path);
  const v = f.get(path);
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="number"
        inputMode="decimal"
        className="input mono"
        value={typeof v === 'number' ? v : ''}
        step={step}
        min={min}
        max={max}
        disabled={f.readOnly}
        aria-invalid={errs.length > 0}
        aria-describedby={errs.length ? id + '-e' : hint ? id + '-h' : undefined}
        data-path={path}
        onChange={(e) => f.set(path, e.target.value === '' ? undefined : Number(e.target.value))}
      />
      {hint && !errs.length && (
        <span id={id + '-h'} className="hint">
          {hint}
        </span>
      )}
      <FieldErrors id={id + '-e'} list={errs} />
    </div>
  );
}

export function CheckField({ path, label, hint }: { path: string; label: string; hint?: ReactNode }) {
  const f = useForm();
  const errs = errorsAt(f.errors, path);
  return (
    <div className="field">
      <label className="check">
        <input type="checkbox" checked={f.get(path) === true} disabled={f.readOnly} onChange={(e) => f.set(path, e.target.checked)} data-path={path} />
        <span>{label}</span>
      </label>
      {hint && <span className="hint">{hint}</span>}
      <FieldErrors id={path + '-e'} list={errs} />
    </div>
  );
}

export function SelectField({ path, label, options, hint, allowUnset }: { path: string; label: string; options: readonly string[]; hint?: ReactNode; allowUnset?: string }) {
  const f = useForm();
  const id = useId();
  const errs = errorsAt(f.errors, path);
  const v = f.get(path);
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        className="select"
        value={v === undefined ? '' : String(v)}
        disabled={f.readOnly}
        aria-invalid={errs.length > 0}
        data-path={path}
        onChange={(e) => f.set(path, e.target.value === '' ? undefined : e.target.value)}
      >
        {allowUnset !== undefined && <option value="">{allowUnset}</option>}
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
      {hint && <span className="hint">{hint}</span>}
      <FieldErrors id={id + '-e'} list={errs} />
    </div>
  );
}

export function MultiCheck({ path, label, options }: { path: string; label: string; options: readonly string[] }) {
  const f = useForm();
  const v = (f.get(path) as string[] | undefined) ?? [];
  const errs = errorsAt(f.errors, path, true);
  return (
    <fieldset className="field multi">
      <legend className="field-label">{label}</legend>
      <div className="btn-row">
        {options.map((o) => (
          <label key={o} className="check">
            <input type="checkbox" checked={v.includes(o)} disabled={f.readOnly} onChange={(e) => f.set(path, e.target.checked ? [...v, o] : v.filter((x) => x !== o))} />
            <span className="mono small">{o}</span>
          </label>
        ))}
      </div>
      <FieldErrors id={path + '-e'} list={errs} />
    </fieldset>
  );
}

/** A list of strings: one input per entry, with add and remove. */
export function StringList({ path, label, hint, placeholder, addLabel = 'Add' }: { path: string; label: string; hint?: ReactNode; placeholder?: string; addLabel?: string }) {
  const f = useForm();
  const id = useId();
  const v = (f.get(path) as string[] | undefined) ?? [];
  const own = errorsAt(f.errors, path);
  return (
    <fieldset className="field list-field">
      <legend className="field-label">{label}</legend>
      {hint && <span className="hint">{hint}</span>}
      <div className="rows">
        {v.length === 0 && <span className="muted small">None.</span>}
        {v.map((item, i) => {
          const p = path + '.' + i;
          const errs = errorsAt(f.errors, p, true);
          return (
            <div key={i} className="row-edit">
              <div className="field">
                <input
                  className="input mono"
                  value={item}
                  placeholder={placeholder}
                  disabled={f.readOnly}
                  aria-label={label + ' ' + (i + 1)}
                  aria-invalid={errs.length > 0}
                  aria-describedby={errs.length ? id + '-' + i : undefined}
                  data-path={p}
                  onChange={(e) =>
                    f.set(
                      path,
                      v.map((x, j) => (j === i ? e.target.value : x)),
                    )
                  }
                />
                <FieldErrors id={id + '-' + i} list={errs} />
              </div>
              <button
                type="button"
                className="btn small"
                disabled={f.readOnly}
                aria-label={'Remove ' + label + ' ' + (i + 1)}
                onClick={() =>
                  f.set(
                    path,
                    v.filter((_, j) => j !== i),
                  )
                }
              >
                Remove
              </button>
            </div>
          );
        })}
      </div>
      <div>
        <button type="button" className="btn small" disabled={f.readOnly} onClick={() => f.set(path, [...v, ''])}>
          {addLabel}
        </button>
      </div>
      <FieldErrors id={id + '-own'} list={own} />
    </fieldset>
  );
}

/** A list of small objects with the given text fields. */
export function ObjectList({
  path,
  label,
  fields,
  empty,
  addLabel = 'Add',
  make,
}: {
  path: string;
  label: string;
  fields: { key: string; label: string; mono?: boolean; options?: readonly string[]; type?: 'text' | 'checkbox' }[];
  empty?: string;
  addLabel?: string;
  make: () => Record<string, unknown>;
}) {
  const f = useForm();
  const v = (f.get(path) as Record<string, unknown>[] | undefined) ?? [];
  return (
    <fieldset className="field list-field">
      <legend className="field-label">{label}</legend>
      <div className="rows">
        {v.length === 0 && <span className="muted small">{empty ?? 'None.'}</span>}
        {v.map((item, i) => {
          const update = (k: string, val: unknown) =>
            f.set(
              path,
              v.map((x, j) => (j === i ? { ...x, [k]: val } : x)),
            );
          return (
            <div key={i} className="row-edit">
              <div className="row-fields">
                {fields.map((fd) => {
                  const p = path + '.' + i + '.' + fd.key;
                  const errs = errorsAt(f.errors, p, true);
                  if (fd.type === 'checkbox') {
                    return (
                      <label key={fd.key} className="check">
                        <input type="checkbox" checked={item[fd.key] === true} disabled={f.readOnly} onChange={(e) => update(fd.key, e.target.checked)} />
                        <span>{fd.label}</span>
                      </label>
                    );
                  }
                  return (
                    <div key={fd.key} className="field">
                      {fd.options ? (
                        <select className="select" aria-label={fd.label + ' ' + (i + 1)} value={String(item[fd.key] ?? '')} disabled={f.readOnly} onChange={(e) => update(fd.key, e.target.value)}>
                          {fd.options.map((o) => (
                            <option key={o}>{o}</option>
                          ))}
                        </select>
                      ) : (
                        <input
                          className={'input' + (fd.mono ? ' mono' : '')}
                          aria-label={fd.label + ' ' + (i + 1)}
                          placeholder={fd.label}
                          value={item[fd.key] === undefined ? '' : String(item[fd.key])}
                          disabled={f.readOnly}
                          aria-invalid={errs.length > 0}
                          data-path={p}
                          onChange={(e) => update(fd.key, e.target.value === '' ? undefined : e.target.value)}
                        />
                      )}
                      {errs.length > 0 && (
                        <span className="err" role="alert" data-testid="field-error">
                          {errs.join(' ')}
                        </span>
                      )}
                    </div>
                  );
                })}
                {errorsAt(f.errors, path + '.' + i).map((m) => (
                  <span key={m} className="err">
                    {m}
                  </span>
                ))}
              </div>
              <button
                type="button"
                className="btn small"
                disabled={f.readOnly}
                aria-label={'Remove ' + label + ' ' + (i + 1)}
                onClick={() =>
                  f.set(
                    path,
                    v.filter((_, j) => j !== i),
                  )
                }
              >
                Remove
              </button>
            </div>
          );
        })}
      </div>
      <div>
        <button type="button" className="btn small" disabled={f.readOnly} onClick={() => f.set(path, [...v, make()])}>
          {addLabel}
        </button>
      </div>
    </fieldset>
  );
}
