import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { IconCheck, IconChevronDown } from "../../whiteboard/src/chrome";
import { SlideIcon } from "./slide-icons";

export interface MenuAnchor {
  trigger: HTMLButtonElement;
  point?: { x: number; y: number };
  last?: boolean;
  focusId?: string;
}

function enabledItems(menu: HTMLElement) {
  return Array.from(
    menu.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
  );
}

export function MenuPanel({
  anchor,
  children,
  className,
  id,
  label,
  onBack,
  onClose,
}: {
  anchor: MenuAnchor;
  children: ReactNode;
  className: string;
  id: string;
  label: string;
  onBack?: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const menu = ref.current!;
    function place() {
      const rect = anchor.trigger.getBoundingClientRect();
      const x = anchor.point?.x ?? rect.left;
      const top = anchor.point?.y ?? rect.top;
      const below = anchor.point?.y ?? rect.bottom + 4;
      const { width, height } = menu.getBoundingClientRect();
      const gutter = 6;
      menu.style.left =
        Math.max(gutter, Math.min(x, window.innerWidth - width - gutter)) +
        "px";
      menu.style.top =
        Math.max(
          gutter,
          Math.min(
            below + height <= window.innerHeight - gutter
              ? below
              : top - height - 4,
            window.innerHeight - height - gutter,
          ),
        ) + "px";
    }
    place();
    const items = enabledItems(menu);
    const focusTarget =
      items.find((item) => item.id === anchor.focusId) ??
      items.at(anchor.last ? -1 : 0) ??
      menu;
    // ArrowUp can open a scrollable menu on its last command.
    focusTarget.focus();
    const observer = new ResizeObserver(place);
    observer.observe(menu);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [anchor]);
  useEffect(() => {
    const dismissOutside = (event: Event) => {
      const node = event.target as Node;
      if (!anchor.trigger.contains(node) && !ref.current?.contains(node))
        onClose();
    };
    document.addEventListener("pointerdown", dismissOutside, true);
    document.addEventListener("focusin", dismissOutside);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside, true);
      document.removeEventListener("focusin", dismissOutside);
    };
  }, [anchor, onClose]);
  return createPortal(
    <div
      id={id}
      ref={ref}
      role="menu"
      tabIndex={-1}
      aria-label={label}
      className={`zmd-editor-menu ${className}`}
      onClick={(event) => {
        if (!(event.target as Element).closest("button:not(:disabled)")) return;
        if (ref.current?.contains(document.activeElement))
          anchor.trigger.focus({ preventScroll: true });
        onClose();
      }}
      onKeyDown={(event) => {
        if (event.ctrlKey || event.metaKey) return;
        event.stopPropagation();
        if (onBack && (event.key === "ArrowLeft" || event.key === "Escape")) {
          event.preventDefault();
          onBack();
          return;
        }
        if (event.key === "Escape" || event.key === "Tab") {
          if (event.key === "Escape") event.preventDefault();
          anchor.trigger.focus({ preventScroll: true });
          onClose();
          return;
        }
        const items = enabledItems(event.currentTarget);
        if (!items.length) return;
        const index = items.indexOf(
          document.activeElement as HTMLButtonElement,
        );
        let next: number;
        switch (event.key) {
          case "Home":
            next = 0;
            break;
          case "End":
            next = items.length - 1;
            break;
          case "ArrowDown":
            next = (index + 1) % items.length;
            break;
          case "ArrowUp":
            next = (index - 1 + items.length) % items.length;
            break;
          default:
            return;
        }
        event.preventDefault();
        items[next].focus();
      }}
    >
      {children}
    </div>,
    anchor.trigger.closest(".ss-app")!,
  );
}

export function SlideMenu({
  icon,
  iconOnly = false,
  label,
  children,
  sections,
  className = "",
}: {
  icon: ReactNode;
  iconOnly?: boolean;
  label: string;
  children: ReactNode;
  sections?: ReadonlyArray<{
    id: string;
    icon: ReactNode;
    label: string;
    children: ReactNode;
  }>;
  className?: string;
}) {
  const id = useId();
  const [anchor, setAnchor] = useState<
    (MenuAnchor & { section?: string }) | null
  >(null);
  const section = sections?.find((entry) => entry.id === anchor?.section);
  if (anchor?.section && !section) {
    setAnchor({ trigger: anchor.trigger });
  }
  const back =
    anchor && section
      ? () => setAnchor({ trigger: anchor.trigger, focusId: id + section.id })
      : undefined;
  return (
    <div className={`ss-menu ${className}`.trimEnd()}>
      <button
        type="button"
        title={label}
        className="zmd-editor-tool"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={!!anchor}
        aria-controls={anchor ? id : undefined}
        onClick={(event) =>
          setAnchor(anchor ? null : { trigger: event.currentTarget })
        }
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          event.stopPropagation();
          setAnchor({
            trigger: event.currentTarget,
            last: event.key === "ArrowUp",
          });
        }}
      >
        {icon}
        {!iconOnly && (
          <>
            <span className="ss-tool-label">{label}</span>
            <span className="ss-caret">
              <IconChevronDown />
            </span>
          </>
        )}
      </button>
      {anchor && (
        <MenuPanel
          anchor={anchor}
          className="ss-dropdown"
          id={id}
          label={section?.label ?? label}
          onBack={back}
          onClose={() => setAnchor(null)}
        >
          {section ? (
            <>
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                onClick={(event) => {
                  event.stopPropagation();
                  back?.();
                }}
              >
                <SlideIcon name="previous" />
                <span>{label}</span>
              </button>
              <hr />
              {section.children}
            </>
          ) : (
            <>
              {sections?.map((entry) => {
                const open = () =>
                  setAnchor({ trigger: anchor.trigger, section: entry.id });
                return (
                  <button
                    key={entry.id}
                    id={id + entry.id}
                    type="button"
                    role="menuitem"
                    aria-haspopup="menu"
                    tabIndex={-1}
                    onClick={(event) => {
                      event.stopPropagation();
                      open();
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "ArrowRight") {
                        event.preventDefault();
                        open();
                      }
                    }}
                  >
                    {entry.icon}
                    <span>{entry.label}</span>
                    <SlideIcon name="next" />
                  </button>
                );
              })}
              {!!sections?.length && <hr />}
              {children}
            </>
          )}
        </MenuPanel>
      )}
    </div>
  );
}

export function MenuItem({
  icon,
  children,
  checked,
  checkRole = "menuitemradio",
  disabled,
  onClick,
}: {
  icon: ReactNode;
  children: ReactNode;
  checked?: boolean;
  checkRole?: "menuitemradio" | "menuitemcheckbox";
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role={checked === undefined ? "menuitem" : checkRole}
      tabIndex={-1}
      aria-checked={checked}
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
      <span>{children}</span>
      {checked && <IconCheck />}
    </button>
  );
}
