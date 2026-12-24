"use client";

import { useState, useTransition } from "react";
import { deleteAccountAction } from "./account-actions";

const WORD = "DELETE";

/** Type-to-confirm account deletion. */
export function DeleteAccount() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!open)
    return (
      <button className="danger" type="button" onClick={() => setOpen(true)}>
        Delete Account
      </button>
    );

  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          setErr(null);
          const r = await deleteAccountAction(text.trim());
          if (!r.ok) setErr(r.error);
        });
      }}
    >
      <p className="note">
        This deletes your plans, days, tasks, notes, settings, and everything else Switchboard
        stores for you, and disconnects Google. It cannot be undone. Download your data first if you
        want a copy.
      </p>
      <label className="f" htmlFor="del-confirm" style={{ margin: 0 }}>
        Type {WORD} to confirm
      </label>
      <input
        id="del-confirm"
        className="field"
        autoComplete="off"
        autoCapitalize="characters"
        value={text}
        onChange={(e) => setText(e.currentTarget.value)}
      />
      <button className="danger" type="submit" disabled={pending || text.trim() !== WORD}>
        {pending ? "Deleting..." : "Delete My Account For Good"}
      </button>
      <button className="ghost" type="button" disabled={pending} onClick={() => setOpen(false)}>
        Cancel
      </button>
      {err ? (
        <p className="error" role="alert">
          {err}
        </p>
      ) : null}
    </form>
  );
}
