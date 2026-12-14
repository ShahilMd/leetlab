"use client";

import { isApiError, type User } from "@leetlab/sdk";
import {
  QueryClient,
  QueryClientProvider,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { ReactNode } from "react";
import { api } from "./api";

export const sessionQueryKey = ["session"] as const;

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    },
    mutations: {
      retry: false,
    },
  },
});

export function Providers({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

/**
 * Current session, or `null` when nobody is signed in.
 *
 * A 401 (after the client's single refresh attempt) is a normal answer, not an
 * error, so logged-out visitors render the marketing shell instead of a toast.
 */
export function useSession() {
  return useQuery<User | null>({
    queryKey: sessionQueryKey,
    queryFn: async () => {
      try {
        const response = await api.request("get", "/api/v1/auth/me");
        return response.data.user;
      } catch (error) {
        if (isApiError(error) && (error.status === 401 || error.status === 403)) return null;
        throw error;
      }
    },
  });
}

export function useLogin() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: async (input: { email: string; password: string }) => {
      const response = await api.request("post", "/api/v1/auth/login", { body: input });
      return response.data.user;
    },
    onSuccess: (user) => {
      client.setQueryData(sessionQueryKey, user);
    },
  });
}

export function useRegister() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: async (input: { email: string; name: string; password: string }) => {
      const response = await api.request("post", "/api/v1/auth/register", { body: input });
      return response.data;
    },
    onSuccess: () => {
      // Unverified: the session query stays null until the email is confirmed.
      client.setQueryData(sessionQueryKey, null);
    },
  });
}

export function useLogout() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: async () => {
      await api.request("post", "/api/v1/auth/logout");
    },
    onSettled: () => {
      client.setQueryData(sessionQueryKey, null);
    },
  });
}

/** Drives the verify-email screen; never throws for a bad/expired token. */
export function useVerifyEmail(token: string) {
  return useQuery({
    queryKey: ["verify-email", token],
    queryFn: async () => {
      try {
        const response = await api.request("get", "/api/v1/auth/verify-email/{token}", {
          params: { token },
        });
        return { ok: true as const, userId: response.data.userId };
      } catch (error) {
        if (isApiError(error)) return { ok: false as const, message: error.message };
        throw error;
      }
    },
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
  });
}
