"use client";

import { signIn } from "@/lib/auth-client";
import { normalizeUsername } from "@/lib/auth-credentials";
import { sanitizeReturnTo } from "@/lib/auth-redirect";
import { useEffect, useState } from "react";

const REMEMBER_ME_KEY = "acc:login-remember-me";
const SAVED_USERNAME_KEY = "acc:login-username";

export default function LoginPage() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    try {
      const savedRemember = localStorage.getItem(REMEMBER_ME_KEY);
      const shouldRemember = savedRemember === null ? true : savedRemember === "1";
      setRememberMe(shouldRemember);
      if (shouldRemember) {
        const savedUser = localStorage.getItem(SAVED_USERNAME_KEY);
        if (savedUser) setUsername(savedUser);
      }
    } catch {
      // Ignore storage access errors in private browsing modes.
    }
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const id = normalizeUsername(username);
      const res = await signIn.username({ username: id, password, rememberMe });
      if (res.error) {
        setError(res.error.message ?? "帳號或密碼錯誤");
        return;
      }

      try {
        localStorage.setItem(REMEMBER_ME_KEY, rememberMe ? "1" : "0");
        if (rememberMe) {
          localStorage.setItem(SAVED_USERNAME_KEY, id);
        } else {
          localStorage.removeItem(SAVED_USERNAME_KEY);
        }
      } catch {
        // Ignore storage errors.
      }

      // Prompt browser credential manager to save password when supported (Chromium).
      if (rememberMe && typeof window !== "undefined" && "PasswordCredential" in window && navigator.credentials?.store) {
        try {
          const PasswordCredentialCtor = (window as unknown as {
            PasswordCredential: new (data: { id: string; password: string; name?: string }) => Credential;
          }).PasswordCredential;
          const cred = new PasswordCredentialCtor({ id, password, name: id });
          await navigator.credentials.store(cred);
        } catch {
          // Non-fatal: standard form autoComplete attributes still allow native password saving.
        }
      }

      const rawReturnTo =
        typeof window !== "undefined"
          ? new URLSearchParams(window.location.search).get("returnTo")
          : null;
      window.location.href = sanitizeReturnTo(rawReturnTo);
    } catch (err) {
      setError(err instanceof Error ? err.message : "發生錯誤");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="container center">
      <form className="card auth-card" method="post" action="/login" onSubmit={submit}>
        <h1 className="brand" style={{ margin: "0 0 16px", textAlign: "center", fontSize: 22 }}>
          登入
        </h1>

        <label htmlFor="login-username">
          帳號
          <input
            id="login-username"
            name="username"
            type="text"
            required
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="請輸入帳號"
            pattern="[a-zA-Z0-9_-]{3,32}"
            title="3–32 字元，僅限英文、數字、底線、連字號"
          />
        </label>
        <label htmlFor="login-password">
          密碼
          <input
            id="login-password"
            name="password"
            type="password"
            required
            autoComplete="current-password"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="至少 6 碼"
          />
        </label>

        <label
          htmlFor="login-remember"
          style={{
            display: "flex",
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            marginTop: 2,
            marginBottom: 4,
            cursor: "pointer",
            fontSize: 13,
            color: "var(--muted)",
            userSelect: "none",
          }}
        >
          <input
            id="login-remember"
            name="rememberMe"
            type="checkbox"
            checked={rememberMe}
            onChange={(e) => setRememberMe(e.target.checked)}
            style={{ width: "auto", margin: 0, cursor: "pointer" }}
          />
          <span>記住帳號與密碼（保持登入 30 天）</span>
        </label>

        {error && <div className="error">{error}</div>}

        <button type="submit" className="btn" disabled={loading} style={{ marginTop: 8 }}>
          {loading ? "處理中…" : "登入"}
        </button>
      </form>
    </div>
  );
}
