"use client";

import { useActionState, useEffect, useRef } from "react";
import { addMember, type ActionResult } from "@/app/actions";
import { KeepForm } from "@/components/KeepForm";

export function AddMemberForm() {
  const [state, action, pending] = useActionState<ActionResult, FormData>(addMember, undefined);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!pending && !state) form.current?.reset();
  }, [pending, state]);

  return (
    <KeepForm ref={form} action={action} className="mt-4 flex flex-col gap-3 sm:flex-row">
      <label className="sr-only" htmlFor="email">Friend&apos;s Google email</label>
      <input id="email" name="email" type="email" required autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} inputMode="email" enterKeyHint="go" placeholder="friend@gmail.com" className="field min-w-0 sm:flex-1" />
      <label className="sr-only" htmlFor="role">Role</label>
      <select id="role" name="role" className="field min-h-13 sm:w-32">
        <option value="crew">Crew</option>
        <option value="admin">Admin</option>
      </select>
      <button disabled={pending} className="min-h-12 rounded-full bg-maize px-6 font-bold text-night hover:bg-ink disabled:opacity-60">
        {pending ? "Adding…" : "Add to crew"}
      </button>
      {state?.error && <p role="alert" className="text-sm text-maize sm:basis-full">{state.error}</p>}
    </KeepForm>
  );
}
