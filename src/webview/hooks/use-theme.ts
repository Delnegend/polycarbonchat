import { useEffect, useState } from "react";

/** VS Code marks the page body with its theme kind; mirror that onto <html> for the CSS. */
function detect(): "light" | "dark" {
  const classes = document.body.classList;
  if (classes.contains("vscode-light") || classes.contains("vscode-high-contrast-light"))
    return "light";
  if (classes.contains("vscode-dark") || classes.contains("vscode-high-contrast")) return "dark";
  const forced = new URLSearchParams(location.search).get("theme");
  if (forced === "light" || forced === "dark") return forced;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/** Whether the page is light or dark right now, kept up to date as VS Code's theme changes. */
export function useThemeKind(): "light" | "dark" {
  const [kind, setKind] = useState(detect);
  useEffect(() => {
    const apply = () => setKind(detect());
    const observer = new MutationObserver(apply);
    observer.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", apply);
    apply();
    return () => {
      observer.disconnect();
      media.removeEventListener("change", apply);
    };
  }, []);
  return kind;
}

export function useTheme(): void {
  useEffect(() => {
    const apply = () => {
      document.documentElement.dataset.theme = detect();
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", apply);
    return () => {
      observer.disconnect();
      media.removeEventListener("change", apply);
    };
  }, []);
}
