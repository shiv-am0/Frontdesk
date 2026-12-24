"use client";

/**
 * A string kept in this browser's localStorage that React components can
 * subscribe to. Changing it re-renders every component that reads it, in this
 * tab (listeners) and in other tabs (the "storage" event).
 */
import { useSyncExternalStore } from "react";

export function createStoredValue(storageKey: string) {
  const listeners = new Set<() => void>();

  function get(): string | null {
    if (typeof window === "undefined") return null;
    try {
      return window.localStorage.getItem(storageKey);
    } catch {
      return null; // storage blocked (private mode, browser policy)
    }
  }

  function set(value: string | null): void {
    try {
      if (value) window.localStorage.setItem(storageKey, value);
      else window.localStorage.removeItem(storageKey);
    } finally {
      listeners.forEach((notify) => notify());
    }
  }

  function subscribe(notify: () => void): () => void {
    listeners.add(notify);
    window.addEventListener("storage", notify);
    return () => {
      listeners.delete(notify);
      window.removeEventListener("storage", notify);
    };
  }

  /** Current value; null on the server and while storage is unavailable. */
  function useValue(): string | null {
    return useSyncExternalStore(subscribe, get, () => null);
  }

  return { get, set, useValue };
}
