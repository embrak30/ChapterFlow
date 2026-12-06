"use client";

import { useTransition } from "react";
import { createClient } from "@/lib/supabase/browser";
import { contributorLink } from "@/lib/contributor-links";

type AuthButtonsProps = {
  isSignedIn: boolean;
  email?: string | null;
  projectId?: string;
};

export function AuthButtons({ isSignedIn, email, projectId }: AuthButtonsProps) {
  const [isPending, startTransition] = useTransition();

  function signInWithGoogle() {
    startTransition(async () => {
      const supabase = createClient();
      await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${window.location.origin}/auth/callback?${new URLSearchParams({ next: projectId ? contributorLink(projectId, true) : '/?view=author' })}`
        }
      });
    });
  }

  if (isSignedIn) {
    return (
      <form action="/auth/sign-out" method="post" className="auth-box">
        <span>{email}</span>
        <button type="submit">Sign out</button>
      </form>
    );
  }

  return (
    <button className="primary" disabled={isPending} onClick={signInWithGoogle}>
      {isPending ? "Opening Google..." : "Sign in with Google"}
    </button>
  );
}
