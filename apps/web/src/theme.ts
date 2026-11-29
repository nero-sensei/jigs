type Mode = "system" | "light" | "dark";

const NEXT: Record<Mode, Mode> = { system: "light", light: "dark", dark: "system" };

const isMode = (value: string | undefined): value is Mode =>
  value === "light" || value === "dark" || value === "system";

function apply(mode: Mode, button: HTMLButtonElement | null): void {
  const dark =
    mode === "dark" || (mode === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.documentElement.dataset.mode = mode;
  const label = `Theme: ${mode === "system" ? "auto" : mode}`;
  button?.setAttribute("aria-label", label);
  if (button) button.title = label;
}

export function initThemeToggle(): void {
  const button = document.querySelector<HTMLButtonElement>("[data-theme-toggle]");
  const current = document.documentElement.dataset.mode;
  let mode: Mode = isMode(current) ? current : "system";
  apply(mode, button);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => apply(mode, button));
  button?.addEventListener("click", () => {
    mode = NEXT[mode];
    localStorage.setItem("theme", mode);
    apply(mode, button);
  });
}
