"use client";

import { CLASS_COLOR, SPEC_ICON } from "@/lib/specs";
import { useHighlight } from "./HighlightContext";
import { useViewMode } from "./ViewModeContext";

const SPEC_ICON_BASE = "https://wow.zamimg.com/images/wow/icons/medium/";

export type AssignableCharacter = {
  id: number;
  name: string;
  class: string;
  spec: string;
  role: string;
  isMain: boolean;
  playerId: number | null;
  playerName: string | null;
  /** Discord comp group (phase sheet only) — drives the group-based
   *  tank hierarchy in slot auto-fill. */
  group?: number;
};

/** Class colour tuned for text on the dark sheet (Shaman's #0070DE is
 *  too dark to read as text, so it's lifted). */
export function classTextColor(cls: string): string {
  if (cls === "Shaman") return "#4aa3ff";
  return CLASS_COLOR[cls] ?? "#c9cedb";
}

/**
 * The "this raider is assigned here" chip: a dark pill tinted with the
 * class colour, spec icon on the left, name in class colour. Fills its
 * slot's width (pass `inline` for a content-width pill).
 *
 * Reads HighlightContext: hovering sets the hover focus; matching chips
 * get a gold ring and everyone else dims.
 */
export function CharacterChip({
  character,
  onRemove,
  onClick,
  size = "md",
  inline,
}: {
  character: AssignableCharacter;
  onRemove?: () => void;
  onClick?: () => void;
  size?: "sm" | "md";
  inline?: boolean;
}) {
  const { isHighlighted, anyHighlight, setHover } = useHighlight();
  const { readOnly } = useViewMode();
  const highlighted = isHighlighted(character.id);
  const dimmed = anyHighlight && !highlighted;
  const showRemove = !!onRemove && !readOnly;
  // Raider view: hover/highlight still works, but no swap picker.
  const handleClick = readOnly ? undefined : onClick;

  const base = CLASS_COLOR[character.class] ?? "#8a93ab";
  const text = classTextColor(character.class);
  const layoutCls = inline ? "inline-flex" : "flex w-full";
  const h = size === "sm" ? "h-7 text-[12.5px]" : "h-8 text-[13px]";
  const iconSize = size === "sm" ? 16 : 18;
  const iconKey = SPEC_ICON[character.spec];
  const iconSrc = iconKey ? `${SPEC_ICON_BASE}${iconKey}.jpg` : null;

  return (
    <button
      type="button"
      onClick={handleClick}
      onMouseEnter={() => setHover(character.id)}
      onMouseLeave={() => setHover(null)}
      onFocus={() => setHover(character.id)}
      onBlur={() => setHover(null)}
      title={`${character.name} — ${character.spec}`}
      className={`chip group items-center gap-2 rounded-lg border pl-1.5 pr-2 font-medium ${h} ${layoutCls} min-w-0 select-none text-left transition duration-150 ${
        readOnly ? "cursor-default" : "cursor-pointer"
      } ${dimmed ? "opacity-35 saturate-50" : ""} ${
        highlighted ? "ring-2 ring-[var(--rs-gold)] ring-offset-1 ring-offset-[var(--rs-panel)]" : ""
      } focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--rs-gold)]`}
      style={{
        "--c": base,
        background: `color-mix(in srgb, ${base} 13%, #121826)`,
        borderColor: `color-mix(in srgb, ${base} 32%, transparent)`,
        color: text,
      } as React.CSSProperties}
    >
      {iconSrc ? (
        <img
          src={iconSrc}
          alt=""
          width={iconSize}
          height={iconSize}
          loading="lazy"
          className="flex-shrink-0 rounded-[4px] ring-1 ring-black/50"
          style={{ width: iconSize, height: iconSize }}
          onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = "hidden"; }}
        />
      ) : (
        <span className="flex-shrink-0 rounded-[4px]" style={{ width: iconSize, height: iconSize, background: base, opacity: 0.6 }} aria-hidden />
      )}
      <span className="truncate min-w-0 flex-1">{character.name}</span>
      {showRemove && (
        <span
          role="button"
          aria-label={`Remove ${character.name}`}
          onClick={(e) => { e.stopPropagation(); onRemove?.(); }}
          className="-mr-0.5 flex-shrink-0 rounded px-0.5 text-[13px] leading-none text-[var(--rs-muted)] opacity-0 transition group-hover:opacity-100 hover:text-white"
        >
          ×
        </span>
      )}
    </button>
  );
}

/**
 * Empty slot: a quiet dashed outline that brightens on hover. Hidden in
 * raider (read-only) view.
 */
export function EmptySlot({
  onClick,
  label = "Assign",
  size = "md",
}: {
  onClick: () => void;
  label?: string;
  size?: "sm" | "md";
}) {
  const { readOnly } = useViewMode();
  const h = size === "sm" ? "h-7 text-[12px]" : "h-8 text-[12.5px]";
  if (readOnly) {
    return <span className={`flex w-full items-center justify-center text-[var(--rs-faint)] ${h}`} aria-label="Empty">—</span>;
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-center justify-center gap-1 rounded-lg border border-dashed border-[var(--rs-line-strong)] text-[var(--rs-faint)] transition hover:border-[var(--rs-gold)]/60 hover:bg-[var(--rs-gold)]/[0.06] hover:text-[var(--rs-gold)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--rs-gold)] ${h}`}
    >
      <span aria-hidden className="text-[13px] leading-none">+</span>
      {label.replace(/^\+\s*/, "")}
    </button>
  );
}
