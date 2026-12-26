import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { CanvasNode } from "../model/academic";
import { searchCanvasNodes } from "../whiteboard/selection";
import { nodeSummary, NodeKindIcon } from "./NodeSummary";

export interface CanvasSearchLabels {
  search: string;
  close: string;
  all: string;
  literature: string;
  quote: string;
  note: string;
  frame: string;
  other: string;
  filter: string;
  results: string;
  empty: string;
  prompt: string;
}

const FILTERS = ["all", "literature", "quote", "note", "frame"] as const;
type SearchFilter = (typeof FILTERS)[number];

export function CanvasSearch(props: {
  nodes: readonly CanvasNode[];
  query: string;
  onQueryChange: (query: string) => void;
  onFocusNode: (id: string) => void;
  onClose: () => void;
  labels: CanvasSearchLabels;
}) {
  const { nodes, query, labels } = props;
  const [filter, setFilter] = useState<SearchFilter>("all");
  const [cursor, setCursor] = useState<{
    query: string;
    filter: SearchFilter;
    id: string;
  } | null>(null);
  const id = useId();
  const activeRef = useRef<HTMLButtonElement | null>(null);
  const matches = useMemo(() => {
    const ids = new Set(searchCanvasNodes(nodes, query));
    return nodes.filter((node) => ids.has(node.id));
  }, [nodes, query]);
  const results = matches.filter(
    (node) => filter === "all" || node.kind === filter,
  );
  const activeIndex =
    cursor?.query === query && cursor.filter === filter
      ? results.findIndex((node) => node.id === cursor.id)
      : -1;

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [cursor]);

  const focusResult = (node: CanvasNode) => {
    setCursor({ query, filter, id: node.id });
    props.onFocusNode(node.id);
  };

  return (
    <section
      className="zmd-board-search"
      role="search"
      aria-label={labels.search}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          event.preventDefault();
          props.onClose();
        }
        if (
          results.length &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.altKey &&
          ["ArrowDown", "ArrowUp", "Enter"].includes(event.key) &&
          (event.target instanceof HTMLInputElement ||
            (event.target as HTMLElement).getAttribute("role") === "option")
        ) {
          event.preventDefault();
          const reverse =
            event.key === "ArrowUp" ||
            (event.key === "Enter" && event.shiftKey);
          const next =
            activeIndex < 0
              ? reverse
                ? results.length - 1
                : 0
              : (activeIndex + (reverse ? -1 : 1) + results.length) %
                results.length;
          focusResult(results[next]);
        }
      }}
    >
      <div className="zmd-board-search-heading">
        <input
          autoFocus
          type="search"
          role="combobox"
          aria-label={labels.search}
          aria-autocomplete="list"
          aria-controls={`${id}-results`}
          aria-expanded="true"
          aria-activedescendant={
            activeIndex < 0 ? undefined : `${id}-result-${activeIndex}`
          }
          placeholder={labels.search}
          value={query}
          onChange={(event) => props.onQueryChange(event.target.value)}
        />
        <button
          type="button"
          className="zmd-board-search-close"
          aria-label={labels.close}
          title={labels.close}
          onClick={props.onClose}
        >
          ×
        </button>
      </div>
      <div
        className="zmd-board-search-filters"
        role="group"
        aria-label={labels.filter}
      >
        {FILTERS.map((kind) => (
          <button
            key={kind}
            type="button"
            aria-pressed={filter === kind}
            onClick={() => setFilter(kind)}
          >
            {labels[kind]}
          </button>
        ))}
      </div>
      <div className="zmd-board-search-count" role="status">
        {labels.results} ({results.length})
      </div>
      <ul
        id={`${id}-results`}
        className="zmd-board-search-results"
        role="listbox"
        aria-label={labels.results}
      >
        {results.map((node, index) => {
          const text = nodeSummary(node);
          const kindLabel =
            node.kind === "literature" ||
            node.kind === "quote" ||
            node.kind === "note" ||
            node.kind === "frame"
              ? labels[node.kind]
              : labels.other;
          const title = text.title.replace(/\s+/g, " ").trim() || kindLabel;
          const summary = text.summary.replace(/\s+/g, " ").trim();
          return (
            <li key={node.id} role="presentation">
              <button
                ref={index === activeIndex ? activeRef : undefined}
                id={`${id}-result-${index}`}
                type="button"
                role="option"
                aria-selected={index === activeIndex}
                tabIndex={-1}
                onClick={() => focusResult(node)}
              >
                <span className="zmd-board-search-icon" title={kindLabel}>
                  <NodeKindIcon node={node} />
                </span>
                <span className="zmd-board-search-text">
                  <span className="zmd-board-search-title" title={title}>
                    {title}
                  </span>
                  <span className="zmd-board-search-summary" title={summary}>
                    {summary || kindLabel}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {!results.length ? (
        <p className="zmd-board-search-empty">
          {query.trim() ? labels.empty : labels.prompt}
        </p>
      ) : null}
    </section>
  );
}
