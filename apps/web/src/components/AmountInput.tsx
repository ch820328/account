import React, { InputHTMLAttributes, forwardRef, useRef } from "react";

export interface AmountInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> {
  value: string;
  onChange: (value: string) => void;
}

const formatWithCommas = (val: string) => {
  if (!val) return "";
  const parts = val.split(".");
  if (parts[0]) parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return parts.join(".");
};

/**
 * Formatted decimal amount input that preserves caret position across comma
 * reformatting and prevents standalone ".", "-", or "-." from causing NaN.
 */
export const AmountInput = forwardRef<HTMLInputElement, AmountInputProps>(
  ({ value, onChange, onBlur, ...props }, ref) => {
    const innerRef = useRef<HTMLInputElement | null>(null);

    const setCombinedRef = (el: HTMLInputElement | null) => {
      innerRef.current = el;
      if (typeof ref === "function") ref(el);
      else if (ref) ref.current = el;
    };

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      const inputEl = e.target;
      const prevCursor = inputEl.selectionStart ?? inputEl.value.length;
      const nonCommasBeforeCursor = inputEl.value.slice(0, prevCursor).replace(/,/g, "").length;
      const raw = inputEl.value.replace(/,/g, "");
      if (raw === "" || /^-?\d*\.?\d*$/.test(raw)) {
        onChange(raw);
        const formattedNext = formatWithCommas(raw);
        let nextPos = 0;
        let seen = 0;
        while (nextPos < formattedNext.length && seen < nonCommasBeforeCursor) {
          if (formattedNext[nextPos] !== ",") seen++;
          nextPos++;
        }
        requestAnimationFrame(() => {
          const el = innerRef.current;
          if (el && document.activeElement === el) {
            el.setSelectionRange(nextPos, nextPos);
          }
        });
      }
    };

    const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
      const trimmed = value.trim();
      if (trimmed === "." || trimmed === "-" || trimmed === "-.") {
        onChange("");
      }
      onBlur?.(e);
    };

    return (
      <input
        ref={setCombinedRef}
        type="text"
        inputMode="decimal"
        value={formatWithCommas(value)}
        onChange={handleChange}
        onBlur={handleBlur}
        {...props}
      />
    );
  },
);
AmountInput.displayName = "AmountInput";
