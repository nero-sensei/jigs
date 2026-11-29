type Mode = "system" | "light" | "dark";

const NEXT: Record<Mode, Mode> = { system: "light", light: "dark", dark: "system" };
const LABEL: Record<Mode, string> = {
  system: "Theme: auto",
  light: "Theme: light",
  dark: "Theme: dark",
};

const isMode = (value: string | null | undefined): value is Mode =>
  value === "light" || value === "dark" || value === "system";

function apply(mode: Mode, button: HTMLButtonElement | null): void {
  const dark =
    mode === "dark" || (mode === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.documentElement.dataset.mode = mode;
  if (!button) return;
  button.setAttribute("aria-label", LABEL[mode]);
  button.title = LABEL[mode];
}

export function initThemeToggle(): void {
  const button = document.querySelector<HTMLButtonElement>("[data-theme-toggle]");
  const saved = localStorage.getItem("theme");
  let mode: Mode = isMode(saved) ? saved : "system";
  apply(mode, button);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => apply(mode, button));
  button?.addEventListener("click", () => {
    mode = NEXT[mode];
    localStorage.setItem("theme", mode);
    apply(mode, button);
  });
}
