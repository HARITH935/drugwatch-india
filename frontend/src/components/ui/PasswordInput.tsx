"use client";

import { type InputHTMLAttributes, useEffect, useRef, useState } from "react";

import { Input } from "./Input";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "type">;

/**
 * A password box with an eye button that shows or hides what was typed - so a reader on a phone
 * can check a long password before submitting it.
 *
 * Without JavaScript it is an ordinary password box; the button only works once the page has
 * loaded its script, and nothing else depends on it.
 */
export function PasswordInput({ className = "", ...props }: Props) {
  const [visible, setVisible] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  // Hide it again the moment the form is sent: a browser may otherwise remember a password that
  // was showing as plain text in its ordinary form history. Set on the element directly, because
  // the page navigates away before React would re-render.
  useEffect(() => {
    const element = input.current;
    const form = element?.form;
    if (!element || !form) return;
    const hide = () => {
      element.type = "password";
      setVisible(false);
    };
    form.addEventListener("submit", hide);
    return () => form.removeEventListener("submit", hide);
  }, []);

  return (
    <div className="relative">
      <Input
        ref={input}
        {...props}
        type={visible ? "text" : "password"}
        className={`pr-11 ${className}`} // room for the button, so text never runs under it
      />
      <button
        type="button" // not "submit": pressing it must never send the form
        onClick={() => setVisible((shown) => !shown)}
        // The label says what pressing it will do, and changes with it.
        aria-label={visible ? "Hide password" : "Show password"}
        aria-controls={props.id}
        className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-(--radius-md) text-muted-foreground hover:text-foreground"
      >
        {visible ? <EyeOffIcon /> : <EyeIcon />}
      </button>
    </div>
  );
}

function EyeIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function EyeOffIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M10.6 5.1A10.4 10.4 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.2" />
      <path d="M6.6 6.6C3.8 8.4 2 12 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6" />
      <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
      <path d="m2 2 20 20" />
    </svg>
  );
}
