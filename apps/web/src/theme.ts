type Mode = "light" | "dark" | "system";

const isMode = (value: string | null | undefined): value is Mode =>
  value === "light" || value === "dark" || value === "system";

function apply(mode: Mode): void {
  const dark =
    mode === "dark" || (mode === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-mode]")) {
    button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
  }
}

export function initThemeSwitch(): void {
  const saved = localStorage.getItem("theme");
  let mode: Mode = isMode(saved) ? saved : "system";
  apply(mode);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => apply(mode));
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-mode]")) {
    button.addEventListener("click", () => {
      if (!isMode(button.dataset.mode)) return;
      mode = button.dataset.mode;
      localStorage.setItem("theme", mode);
      apply(mode);
    });
  }
}
