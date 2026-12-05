let canvas: CanvasRenderingContext2D | null | undefined;

/**
 * Turns any CSS colour into `#rrggbb`. Our colours are written with `var()`, `light-dark()` and `color-mix()`,
 * which the browser understands but some libraries (Mermaid's colour maths) do not. An element is asked what the
 * colour comes to on this page, then a pixel is read back so the result is plain hex.
 */
export function resolveColor(css: string): string {
  canvas ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const probe = document.createElement("span");
  probe.style.color = css;
  document.documentElement.appendChild(probe);
  const computed = getComputedStyle(probe).color;
  probe.remove();
  if (!canvas) return "#808080";
  canvas.clearRect(0, 0, 1, 1);
  canvas.fillStyle = computed;
  canvas.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0] = canvas.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}
