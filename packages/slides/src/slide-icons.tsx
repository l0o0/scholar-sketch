const paths = {
  plus: "M12 5v14 M5 12h14",
  comment: "M4 4h16v12H9l-5 4z",
  panel: "M3 4h18v16H3z M9 4v16",
  rail: "M3 4h18v16H3z M3 15h18",
  previous: "m15 6-6 6 6 6",
  next: "m9 6 6 6-6 6",
  history: "M3 10a9 9 0 1 1 1 7 M3 4v6h6 M12 7v6l4 2",
  reset: "M3 11a9 9 0 1 1 2.5 7.2 M3 5v6h6",
  present: "m7 4 13 8-13 8z",
  speaker: "M3 4h18v12H3z M12 16v4m-5 1 5-2 5 2",
  heading: "M4 5v14 M14 5v14 M4 12h10 M18 12l2-1v8",
  math: "M18 4H6l7 8-7 8h12",
  table: "M3 4h18v16H3z M3 10h18 M10 10v10",
  addPage: "M13 20H3V4h18v8 M18 14v8m-4-4h8",
  split: "M3 5h7v14H3z M14 5h7v14h-7z",
  section: "M5 21V3m0 1h14l-3 4 3 4H5",
  earlier: "m6 10 6-6 6 6 M12 4v16",
  later: "m6 14 6 6 6-6 M12 4v16",
  close: "m6 6 12 12M18 6 6 18",
  warning: "m12 3 10 18H2L12 3z M12 9v5 M12 17h.01",
};

export function SlideIcon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
