"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { CloseIcon } from "@/components/icons";

/**
 * The Figma modal: centred, 20 px radius, Shadow xl, a title row with a close
 * button and a footer for the actions. Built on <dialog> so focus is trapped
 * and Escape closes it.
 */
export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  width = "max-w-[42rem]",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className={`m-auto w-[calc(100%-2rem)] ${width} overflow-visible rounded-modal bg-transparent p-0 text-gray-850 backdrop:bg-gray-850/50 backdrop:backdrop-blur-[2px]`}
    >
      {open ? (
        <div className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden rounded-modal bg-white shadow-xl">
          <div className="relative bg-linear-to-b from-gray-50 to-white px-6 pt-6 pb-4 text-center">
            <h2 id={titleId} className="text-xl font-semibold text-gray-850">
              {title}
            </h2>
            {description ? (
              <div id={descId} className="mt-1 text-sm text-gray-700">
                {description}
              </div>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="absolute top-5 right-5 rounded-lg p-1 text-gray-800 hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none"
            >
              <CloseIcon />
            </button>
          </div>
          <div className="overflow-y-auto px-6 pb-6">{children}</div>
          {footer ? <div className="border-t border-gray-100 px-6 py-5">{footer}</div> : null}
        </div>
      ) : null}
    </dialog>
  );
}

/** Labelled form field used inside modals. */
export function ModalField({ id, label, required, hint, error, children }: { id: string; label: string; required?: boolean; hint?: ReactNode; error?: string | null; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-gray-800">
        {label}
        {required ? <span aria-hidden="true"> *</span> : null}
      </label>
      {children}
      {hint ? (
        <div id={`${id}-hint`} className="text-sm text-gray-700">
          {hint}
        </div>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="text-sm text-danger-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Native select with the Figma chevron (see .select-chevron in globals.css). */
export const selectClass =
  "select-chevron w-full appearance-none rounded-xl border border-gray-200 bg-white px-4 py-3 pr-11 text-base text-gray-850 shadow-xs outline-none focus-visible:border-primary-500 focus-visible:ring-2 focus-visible:ring-primary-500/40 disabled:bg-gray-50";
