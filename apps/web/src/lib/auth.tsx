"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, getToken, setToken } from "./api";

interface Me {
  user: { id: string; name: string; email: string };
  business: { id: string; name: string; minutesBalance: number };
}

interface AuthState {
  me: Me | null;
  loading: boolean;
  login(email: string, password: string): Promise<void>;
  register(input: { name: string; businessName: string; email: string; password: string }): Promise<void>;
  logout(): void;
  refresh(): Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!getToken()) {
      setMe(null);
      setLoading(false);
      return;
    }
    try {
      setMe(await api<Me>("/auth/me"));
    } catch {
      setToken(null);
      setMe(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <Ctx.Provider
      value={{
        me,
        loading,
        async login(email, password) {
          const r = await api<{ token: string }>("/auth/login", { method: "POST", json: { email, password } });
          setToken(r.token);
          await refresh();
        },
        async register(input) {
          const r = await api<{ token: string }>("/auth/register", { method: "POST", json: input });
          setToken(r.token);
          await refresh();
        },
        logout() {
          setToken(null);
          setMe(null);
        },
        refresh,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useAuth outside AuthProvider");
  return ctx;
}

export function useRequireAuth() {
  const auth = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (!auth.loading && !auth.me) router.replace("/login");
  }, [auth.loading, auth.me, router]);
  return auth;
}
