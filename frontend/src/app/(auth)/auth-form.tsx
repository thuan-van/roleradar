"use client";

import { useActionState, useState } from "react";

import type { AuthFormState } from "@/server/auth-actions";

const INPUT =
  "mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-neutral-900 outline-none focus:border-accent";

export function AuthForm({
  action,
  submitLabel,
  passwordAutoComplete,
  passwordHint,
  initialError,
}: {
  action: (state: AuthFormState, formData: FormData) => Promise<AuthFormState>;
  submitLabel: string;
  passwordAutoComplete: "current-password" | "new-password";
  passwordHint?: string;
  initialError?: string;
}) {
  const [state, formAction, pending] = useActionState(action, { error: initialError });
  const [isShown, setIsShown] = useState(false);

  return (
    <form action={formAction} className="space-y-4">
      {state.error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {state.error}
        </p>
      )}
      <label className="block text-sm font-medium text-neutral-700">
        Email
        <input
          name="email"
          type="email"
          autoComplete="email"
          required
          defaultValue={state.email}
          className={INPUT}
        />
      </label>
      <div>
        <label className="block text-sm font-medium text-neutral-700">
          Password
          <input
            name="password"
            type={isShown ? "text" : "password"}
            autoComplete={passwordAutoComplete}
            autoCapitalize="none"
            spellCheck={false}
            required
            className={INPUT}
          />
        </label>
        {/* Outside the label, so its text isn't part of the field's name. */}
        <button
          type="button"
          onClick={() => setIsShown(!isShown)}
          className="mt-1 text-sm text-neutral-600 underline hover:text-neutral-900"
        >
          {isShown ? "Hide password" : "Show password"}
        </button>
      </div>
      {passwordHint && <p className="text-xs text-neutral-500">{passwordHint}</p>}
      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-lg bg-accent px-4 py-2 font-medium text-white hover:bg-accent-dark disabled:opacity-60"
      >
        {pending ? "Please wait…" : submitLabel}
      </button>
    </form>
  );
}
