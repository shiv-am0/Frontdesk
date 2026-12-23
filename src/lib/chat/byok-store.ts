"use client";

/**
 * The visitor's own OpenRouter key (BYOK), kept only in this browser's
 * localStorage. Components read it with useStoredKey(); saving or removing it
 * notifies every component at once (useSyncExternalStore).
 */
import { useSyncExternalStore } from "react";

import { OPENROUTER_KEY_STORAGE } from "./contracts";

const listeners = new Set<() => void>();

export function getStoredKey(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(OPENROUTER_KEY_STORAGE);
  } catch {
    return null; // storage blocked (private mode, browser policy)
  }
}

export function setStoredKey(key: string | null): void {
  try {
    if (key) window.localStorage.setItem(OPENROUTER_KEY_STORAGE, key);
    else window.localStorage.removeItem(OPENROUTER_KEY_STORAGE);
  } finally {
    listeners.forEach((notify) => notify());
  }
}

function subscribe(notify: () => void): () => void {
  listeners.add(notify);
  window.addEventListener("storage", notify); // changes made in other tabs
  return () => {
    listeners.delete(notify);
    window.removeEventListener("storage", notify);
  };
}

export function useStoredKey(): string | null {
  return useSyncExternalStore(subscribe, getStoredKey, () => null);
}

/** "sk-or-v1-abc…wxyz": enough to recognise a key without showing it. */
export function maskKey(key: string): string {
  return key.length <= 12 ? "••••" : `${key.slice(0, 9)}…${key.slice(-4)}`;
}
