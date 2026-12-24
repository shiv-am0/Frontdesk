"use client";

/**
 * The visitor's own OpenRouter key (BYOK), kept only in this browser's
 * localStorage. Components read it with useStoredKey(); saving or removing it
 * updates every component at once.
 */
import { createStoredValue } from "@/lib/stored-value";
import { OPENROUTER_KEY_STORAGE } from "./contracts";

const storedKey = createStoredValue(OPENROUTER_KEY_STORAGE);

export const getStoredKey = storedKey.get;
export const setStoredKey = storedKey.set;
export const useStoredKey = storedKey.useValue;

/** "sk-or-v1-abc…wxyz": enough to recognise a key without showing it. */
export function maskKey(key: string): string {
  return key.length <= 12 ? "••••" : `${key.slice(0, 9)}…${key.slice(-4)}`;
}
