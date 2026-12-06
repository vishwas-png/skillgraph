// Field.tsx — a labelled input. Every input has a real <label> (clickable, read by screen readers).
import { useId, type InputHTMLAttributes, type TextareaHTMLAttributes } from "react";

const INPUT =
  "mt-1 w-full rounded-md border border-slate-300 px-3 py-2 focus:outline-2 focus:outline-indigo-500";

export function Field({
  label,
  ...props
}: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-slate-700">
        {label}
      </label>
      <input id={id} className={INPUT} {...props} />
    </div>
  );
}

export function TextArea({
  label,
  ...props
}: { label: string } & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-slate-700">
        {label}
      </label>
      <textarea id={id} className={`${INPUT} min-h-32`} {...props} />
    </div>
  );
}

export const BUTTON =
  "rounded-md bg-indigo-600 px-4 py-2 font-medium text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50";
