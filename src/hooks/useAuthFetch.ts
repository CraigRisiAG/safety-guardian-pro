import { useCallback } from "react";
import { useAuth, useOptionalAuth } from "@/contexts/AuthContext";

interface FetchOptions extends RequestInit {
  headers?: Record<string, string>;
}

export const useAuthFetch = () => {
  const { user } = useAuth();
  const apiBaseUrl = import.meta.env.VITE_API_URL?.trim();

  const resolveUrl = useCallback((url: string): string => {
    if (!apiBaseUrl) {
      return url;
    }

    if (/^(?:[a-z][a-z\d+\-.]*:)?\/\//i.test(url)) {
      return url;
    }

    const base = apiBaseUrl.endsWith("/") ? apiBaseUrl.slice(0, -1) : apiBaseUrl;
    const path = url.startsWith("/") ? url : `/${url}`;

    return `${base}${path}`;
  }, [apiBaseUrl]);

  const authFetch = useCallback(
    async (url: string, options: FetchOptions = {}) => {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        ...options.headers,
      };

      // Add auth token if user is logged in
      if (user) {
        const token = localStorage.getItem("auth_token");
        if (token) {
          headers.Authorization = `Bearer ${token}`;
        }
      }

      const response = await fetch(resolveUrl(url), {
        ...options,
        headers,
      });

      if (!response.ok) {
        if (response.status === 401) {
          // Token expired or invalid
          localStorage.removeItem("auth_user");
          localStorage.removeItem("auth_token");
          window.location.href = "/login";
        }

        let errorMessage = `API Error: ${response.statusText}`;
        try {
          const payload = (await response.json()) as { message?: string };
          if (typeof payload?.message === "string" && payload.message.trim().length > 0) {
            errorMessage = payload.message;
          }
        } catch {
          // Keep default status text message when no JSON body is available.
        }

        throw new Error(errorMessage);
      }

      return response.json();
    },
    [resolveUrl, user]
  );

  return authFetch;
};

export const useAuthFetchOptional = () => {
  const authContext = useOptionalAuth();
  const user = authContext?.user;
  const apiBaseUrl = import.meta.env.VITE_API_URL?.trim();

  const resolveUrl = useCallback((url: string): string => {
    if (!apiBaseUrl) {
      return url;
    }

    if (/^(?:[a-z][a-z\d+\-.]*:)?\/\//i.test(url)) {
      return url;
    }

    const base = apiBaseUrl.endsWith("/") ? apiBaseUrl.slice(0, -1) : apiBaseUrl;
    const path = url.startsWith("/") ? url : `/${url}`;

    return `${base}${path}`;
  }, [apiBaseUrl]);

  const authFetch = useCallback(
    async (url: string, options: FetchOptions = {}) => {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        ...options.headers,
      };

      // Add auth token if user is logged in
      if (user) {
        const token = localStorage.getItem("auth_token");
        if (token) {
          headers.Authorization = `Bearer ${token}`;
        }
      }

      const response = await fetch(resolveUrl(url), {
        ...options,
        headers,
      });

      if (!response.ok) {
        if (response.status === 401) {
          // Token expired or invalid
          localStorage.removeItem("auth_user");
          localStorage.removeItem("auth_token");
          window.location.href = "/login";
        }

        let errorMessage = `API Error: ${response.statusText}`;
        try {
          const payload = (await response.json()) as { message?: string };
          if (typeof payload?.message === "string" && payload.message.trim().length > 0) {
            errorMessage = payload.message;
          }
        } catch {
          // Keep default status text message when no JSON body is available.
        }

        throw new Error(errorMessage);
      }

      return response.json();
    },
    [resolveUrl, user]
  );

  return authFetch;
};
