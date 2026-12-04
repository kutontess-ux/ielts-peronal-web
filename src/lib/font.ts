"use client";

import { useLayoutEffect, useSyncExternalStore } from "react";

export type AppFont = "nunito" | "jakarta" | "be-vietnam" | "inter";

export const FONT_STORAGE_KEY = "ielts_font_v1";
const FONT_EVENT = "ielts-font-change";
const DEFAULT_FONT: AppFont = "nunito";

export const FONT_OPTIONS: Array<{
  id: AppFont;
  label: string;
  desc: string;
  previewFamily: string;
}> = [
  {
    id: "nunito",
    label: "Nunito",
    desc: "Bo tròn thân thiện",
    previewFamily: "var(--font-nunito), sans-serif",
  },
  {
    id: "jakarta",
    label: "Plus Jakarta Sans",
    desc: "Hiện đại, hình học",
    previewFamily: "var(--font-jakarta), sans-serif",
  },
  {
    id: "be-vietnam",
    label: "Be Vietnam Pro",
    desc: "Chuẩn tiếng Việt",
    previewFamily: "var(--font-be-vietnam), sans-serif",
  },
  {
    id: "inter",
    label: "Inter",
    desc: "Sắc nét, tối giản",
    previewFamily: "var(--font-inter), sans-serif",
  },
];

function isValidFont(v: string | null): v is AppFont {
  return v === "nunito" || v === "jakarta" || v === "be-vietnam" || v === "inter";
}

export function applyFontToDom(font: AppFont) {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-font", font);
}

export function getSavedFont(): AppFont {
  if (typeof window === "undefined") return DEFAULT_FONT;
  try {
    const saved = localStorage.getItem(FONT_STORAGE_KEY);
    if (isValidFont(saved)) return saved;
  } catch {
    // bỏ qua nếu trình duyệt chặn localStorage
  }
  return DEFAULT_FONT;
}

export function setAppFont(next: AppFont) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(FONT_STORAGE_KEY, next);
  } catch {
    // bỏ qua nếu trình duyệt chặn localStorage
  }
  applyFontToDom(next);
  window.dispatchEvent(new Event(FONT_EVENT));
}

function getSnapshot(): AppFont {
  if (typeof document === "undefined") return DEFAULT_FONT;
  const attr = document.documentElement.getAttribute("data-font");
  return isValidFont(attr) ? attr : DEFAULT_FONT;
}

function getServerSnapshot(): AppFont {
  return DEFAULT_FONT;
}

function subscribe(callback: () => void) {
  if (typeof window === "undefined") return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === FONT_STORAGE_KEY && isValidFont(e.newValue)) {
      applyFontToDom(e.newValue);
      callback();
    }
  };
  window.addEventListener(FONT_EVENT, callback);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(FONT_EVENT, callback);
    window.removeEventListener("storage", onStorage);
  };
}

export function useAppFont() {
  const font = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useLayoutEffect(() => {
    const saved = getSavedFont();
    if (document.documentElement.getAttribute("data-font") !== saved) {
      applyFontToDom(saved);
      window.dispatchEvent(new Event(FONT_EVENT));
    }
  }, []);

  return { font, setAppFont };
}
