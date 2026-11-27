"use client";

import { startTransition, type FormHTMLAttributes, type Ref } from "react";

type Props = Omit<FormHTMLAttributes<HTMLFormElement>, "action" | "onSubmit"> & {
  action: (data: FormData) => unknown;
  ref?: Ref<HTMLFormElement>;
};

/**
 * A form that runs its action without React 19's automatic reset. `<form action={fn}>` clears every
 * field after submitting, even when the action came back with an error, so people lose what they typed.
 * Forms that should clear on success reset themselves.
 */
export function KeepForm({ action, ref, ...rest }: Props) {
  return (
    <form
      ref={ref}
      {...rest}
      onSubmit={(e) => {
        e.preventDefault();
        const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLElement | null;
        const data = new FormData(e.currentTarget, submitter);
        startTransition(() => {
          void action(data);
        });
      }}
    />
  );
}
