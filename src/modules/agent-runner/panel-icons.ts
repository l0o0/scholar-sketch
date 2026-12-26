const paths = {
  down: "m6 9 6 6 6-6",
  close: "M6 6l12 12M18 6 6 18",
  settings:
    "M3 7h5m4 0h9M3 17h10m4 0h4M8 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0m5 10a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
  document:
    "M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 13h8m-8 4h5",
  refresh: "M20 10a8 8 0 1 0-.7 6M20 4v6h-6",
  info: "M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M12 16v-5m0-3v.1",
  send: "M12 19V5m-7 7 7-7 7 7",
  stop: "M5 5h14v14H5z",
  copy: "M9 9h11v12H9zM15 6V3H4v12h2",
  check: "m5 12 4 4L19 6",
  add: "M5 12h14M12 5v14",
  edit: "m4 16 12-12a2.8 2.8 0 0 1 4 4L8 20l-5 1zM14 6l4 4",
  eye: "M2 12q10-16 20 0-10 16-20 0zm7 0a3 3 0 1 0 6 0 3 3 0 1 0-6 0",
};

export function taskIcon(doc: Document, name: keyof typeof paths) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = doc.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "ss-task-icon");
  const path = doc.createElementNS(ns, "path");
  path.setAttribute("d", paths[name]);
  path.setAttribute("fill", name === "stop" ? "currentColor" : "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.8");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  svg.append(path);
  return svg;
}
