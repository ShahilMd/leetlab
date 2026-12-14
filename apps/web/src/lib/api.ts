import { createApiClient } from "@leetlab/sdk";

/**
 * Single gateway client for the browser.
 *
 * Cookies (`ll_at`, `ll_rt`, `ll_csrf`) are always sent; the client bootstraps
 * the CSRF token itself and refreshes the session once on 401 before retrying.
 */
export const api = createApiClient({
  baseUrl: process.env.NEXT_PUBLIC_GATEWAY_URL ?? "http://localhost:8080",
  refresh: async () => {
    try {
      await api.request("post", "/api/v1/auth/refresh", { skipRefresh: true });
      return true;
    } catch {
      return false;
    }
  },
});
