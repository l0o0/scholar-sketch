// Pure vector artwork shared by the host and the isolated editors. Only the
// preset id travels through the bridge, never markup or a remote image.
export const agentPointers = [
  "cat",
  "rabbit",
  "fox",
  "panda",
  "owl",
  "robot",
  "classic",
  "none",
] as const;
export type AgentPointer = (typeof agentPointers)[number];

export function isAgentPointer(value: unknown): value is AgentPointer {
  return agentPointers.some((id) => value === id);
}

const ink = "#25263e";
const white = "#ffffff";
const path = (d: string, fill: string, stroke = "none", strokeWidth = 0) => ({
  d,
  fill,
  stroke,
  strokeWidth,
});
function dot(x: number, y: number, r: number, fill = ink) {
  return path(
    `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`,
    fill,
  );
}
function outline(d: string, fill: string) {
  return [path(d, white, white, 4), path(d, fill, ink, 1.65)];
}
const face = (y: number) => [
  dot(20, y, 1.55),
  dot(30, y, 1.55),
  dot(17.6, y + 2.8, 1.4, "#ff97a0"),
  dot(32.4, y + 2.8, 1.4, "#ff97a0"),
  path(`M23 ${y + 2}q2 3 4 0`, "none", ink, 1.35),
];
const arrow = (color: string) => [
  path("M2 2 20 9 12 12 9 20Z", color, white, 3.6),
  path("M2 2 20 9 12 12 9 20Z", color, ink, 1.5),
];
const artwork = {
  cat: [
    ...arrow("#ffad45"),
    ...outline(
      "M13 23 13 13Q13 11 15 12L21 16Q25 15 29 16L35 12Q37 11 37 14V23C42 42 8 42 13 23Z",
      "#ffc170",
    ),
    path("M16 16 19 18 16 20ZM34 16 31 18 34 20Z", "#f97778"),
    path("M22 16v3m6-3v3", "#0000", "#cc6a33", 1.9),
    ...face(25),
    path("M14 26 11 25M14 29H11M36 26 39 25M36 29H39", "none", ink, 1.4),
  ],
  rabbit: [
    ...arrow("#f787ae"),
    ...outline(
      "M17 21C12 7 21 4 24 18H26C30 0 39 7 33 21 43 29 34 37 25 37S7 29 17 21Z",
      "#fff2f6",
    ),
    path("M19 13 21 19M32 11 30 18", "none", "#ff92ac", 2.6),
    ...face(27),
  ],
  fox: [
    ...arrow("#ff7449"),
    ...outline(
      "M15 22 13 12Q13 10 15 11L22 16H28L35 11Q37 10 37 12L35 22 38 27Q39 29 36 30L26 36Q25 37 24 36L14 30Q11 29 12 27Z",
      "#ff8252",
    ),
    path("M14 28Q19 25 25 31Q31 25 36 28L25 35Z", white),
    path("M16 15 20 18 17 20ZM34 15 30 18 33 20Z", ink),
    dot(20, 24, 1.65),
    dot(30, 24, 1.65),
    dot(25, 30, 1.95),
  ],
  panda: [
    ...arrow("#46d7b5"),
    ...outline(
      "M14 22C5 16 16 8 20 16Q25 14 30 16C34 8 45 16 36 22 44 42 6 42 14 22Z",
      white,
    ),
    dot(15.5, 17, 4.1),
    dot(34.5, 17, 4.1),
    dot(19, 25, 4),
    dot(31, 25, 4),
    dot(20, 24, 1.3, white),
    dot(30, 24, 1.3, white),
    path("M23.5 29Q25 32 26.5 29Z", ink, ink, 1.3),
  ],
  owl: [
    ...arrow("#9a8af8"),
    ...outline(
      "M13 23 13 13 20 16Q25 14 30 16L37 13V25C37 41 12 41 13 23Z",
      "#ae9afb",
    ),
    dot(19.6, 24, 5.6, white),
    dot(30.4, 24, 5.6, white),
    dot(20, 24, 2),
    dot(30, 24, 2),
    path("M22.3 28 25 26 27.7 28 25 31Z", "#ffbb44", ink, 1),
  ],
  robot: [
    ...arrow("#5eaefa"),
    ...outline(
      "M25 16V11M18 16H32Q37 16 37 22V30Q37 36 31 36H19Q13 36 13 30V22Q13 16 18 16Z",
      "#91daff",
    ),
    dot(25, 11, 3.1, white),
    dot(25, 11, 2.5, ink),
    dot(25, 11, 1.25, "#78ffdd"),
    path("M21 20H29Q35 20 35 26T29 32H21Q15 32 15 26T21 20Z", ink),
    path("M21 24.5v3M29 24.5v3", "none", "#73ffe0", 2.8),
  ],
  classic: [path("M2 2 30 13 18 17 13 29Z", "#3265e4", white, 2.4)],
  none: [
    path(
      "M32 8 8 32M36 20a16 16 0 1 0-32 0 16 16 0 1 0 32 0",
      "none",
      "currentColor",
      2.5,
    ),
  ],
} satisfies Record<AgentPointer, ReturnType<typeof path>[]>;
export function agentPointerPaths(id: AgentPointer) {
  return artwork[id];
}

export function createAgentPointer(doc: Document, id: AgentPointer) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = doc.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 40 40");
  svg.setAttribute("width", "32");
  svg.setAttribute("height", "32");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("data-agent-pointer", id);
  svg.style.pointerEvents = "none";
  for (const { d, fill, stroke, strokeWidth } of agentPointerPaths(id)) {
    const p = doc.createElementNS(ns, "path");
    p.setAttribute("d", d);
    p.setAttribute("fill", fill);
    p.setAttribute("stroke", stroke);
    p.setAttribute("stroke-width", String(strokeWidth));
    svg.append(p);
  }
  return svg;
}
