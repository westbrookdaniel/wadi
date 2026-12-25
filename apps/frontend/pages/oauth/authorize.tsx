import { useState } from "react";
import { useRouter } from "next/router";
import type { GetServerSideProps } from "next";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { AuthPage } from "@/features/auth/auth-pages";
import { AuthButton, AuthShell } from "@/features/auth/auth-shell";
import { apiRequest } from "@/api/client";
import { profilesQuery, scopedKey } from "@/api/queries";
import { useAppStore } from "@/store/app-store";
import { SettingsSelect } from "@/components/ui/settings-select";

function Consent() {
  const router = useRouter();
  const token = useAppStore((state) => state.token);
  const [mode, setMode] = useState<"login" | "register">("login");
  const [profile, setProfile] = useState("");
  const [busy, setBusy] = useState<"allow" | "cancel" | null>(null);
  const [error, setError] = useState("");
  const details = useQuery({
    queryKey: ["oauth-request", router.query],
    enabled: router.isReady,
    retry: false,
    queryFn: () =>
      apiRequest<{ client_name: string; redirect_uri: string; scope: string }>(
        "/api/oauth/request",
        { method: "POST", body: router.query },
      ),
  });
  const profiles = useQuery({ ...profilesQuery(), enabled: Boolean(token) });
  const account = useQuery({
    queryKey: scopedKey(["oauth-account"]),
    enabled: Boolean(token),
    queryFn: () => apiRequest<{ email: string }>("/api/auth/me"),
  });
  if (details.error)
    return (
      <AuthShell title="This link doesn’t work">
        <p role="alert" className="auth-copy">Return to your MCP client and start again.</p>
      </AuthShell>
    );
  if (!details.data)
    return (
      <AuthShell title="Connect to Wadi">
        <span role="status" className="sr-only">Loading</span>
      </AuthShell>
    );
  if (!token) return <AuthPage mode={mode} onModeChange={setMode} />;
  const authorize = async (approve: boolean) => {
    setBusy(approve ? "allow" : "cancel");
    setError("");
    try {
      const result = await apiRequest<{ redirect_uri: string }>(
        "/api/account/oauth/authorize",
        {
          method: "POST",
          body: {
            request: router.query,
            profile_id: profile || undefined,
            approve,
          },
        },
      );
      window.location.assign(result.redirect_uri);
    } catch (e) {
      // Signed out meanwhile: logging in again is the answer, not an error.
      if (useAppStore.getState().token)
        setError(
          e instanceof Error ? e.message : "Could not connect. Try again.",
        );
      setBusy(null);
    }
  };
  return (
    <AuthShell title={`Connect ${details.data.client_name}?`}>
      <div className="auth-copy grid gap-5">
        <p>Signed in as {account.data?.email ?? "…"}</p>
        <p>
          This app can search your installed catalogs and read saved lists
          {details.data.scope.includes("library:write")
            ? ", create lists, and add or remove saved shows and movies"
            : ""}{" "}
          in the profile below. It cannot access your other profiles or account
          settings.
        </p>
        <label className="grid gap-2">
          Allow access to profile
          <SettingsSelect
            aria-label="Connected profile"
            value={profile}
            onValueChange={setProfile}
          >
            <option value="" disabled>
              Choose a profile
            </option>
            {profiles.data?.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </SettingsSelect>
        </label>
        <p>
          The app name is supplied by its developer and is not verified by Wadi.
          After approval you will return to{" "}
          <strong>{new URL(details.data.redirect_uri).origin}</strong>. Continue only if you started this connection.
        </p>
        <p>
          Access expires in 90 days. Revoke it anytime in Settings → Account →
          Connected apps.
        </p>
      </div>
      {(error || profiles.error || account.error) && (
        <p role="alert" className="auth-problem">
          {error || profiles.error?.message || account.error?.message}
        </p>
      )}
      <AuthButton
        busy={busy === "allow"}
        disabled={
          busy === "cancel" || !profiles.data?.some((p) => p.id === profile)
        }
        onClick={() => void authorize(true)}
      >
        Allow access
      </AuthButton>
      <button
        type="button"
        className="auth-link"
        disabled={busy !== null}
        onClick={() => void authorize(false)}
      >
        Cancel
      </button>
    </AuthShell>
  );
}
export default function OAuthAuthorize() {
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <Consent />
    </QueryClientProvider>
  );
}
// Next.js page data export is required for consent security headers.
// eslint-disable-next-line react-refresh/only-export-components
export const getServerSideProps: GetServerSideProps = async ({ res }) => {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
  return { props: {} };
};
