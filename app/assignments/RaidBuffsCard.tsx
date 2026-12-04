"use client";

import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { matchesEligibility, type Eligibility } from "@/lib/assignments";
import {
  RAID_BUFF_COLUMNS,
  type RaidBuffColumn,
  type RaidBuffPick,
  type RaidBuffPicks,
  type RaidBuffRow,
} from "@/lib/raid-buffs";
import { ArrowRight, ChevronDown, Shield, TriangleAlert } from "@/app/components/ui/Icon";
import { Tooltip } from "@/app/components/ui/Tooltip";
import { CharacterChip, type AssignableCharacter } from "./CharacterChip";
import { CharacterPicker } from "./CharacterPicker";
import { EditOnly, useViewMode } from "./ViewModeContext";

const ICON_BASE = "https://wow.zamimg.com/images/wow/icons/medium/";

/**
 * Buffs, Debuffs & Cooldowns — three fixed lists (lib/raid-buffs.ts).
 * Each row is the spell plus a slot on the right; admins click the slot
 * to plug in a raider from the night's roster (the class that provides
 * it is listed first). Cooldown rows carry caster → target. Nothing is
 * auto-filled.
 */
export function RaidBuffsCard({
  picks,
  onChange,
  characters,
  charsById,
}: {
  picks: RaidBuffPicks;
  onChange: (next: RaidBuffPicks) => void;
  characters: AssignableCharacter[];
  charsById: Map<number, AssignableCharacter>;
}) {
  const [open, setOpen] = useState(true);

  const totalSlots = RAID_BUFF_COLUMNS.reduce(
    (n, c) => n + c.rows.reduce((m, r) => m + (r.target ? 2 : 1), 0),
    0,
  );
  const filledSlots = RAID_BUFF_COLUMNS.reduce(
    (n, c) => n + c.rows.reduce((m, r) => m + filledCount(r, picks[r.id], charsById), 0),
    0,
  );

  function setPick(rowId: string, patch: Partial<RaidBuffPick>) {
    const merged: RaidBuffPick = { ...picks[rowId], ...patch };
    const clean: RaidBuffPick = {};
    if (merged.casterId) clean.casterId = merged.casterId;
    if (merged.targetId) clean.targetId = merged.targetId;
    const next = { ...picks };
    if (clean.casterId || clean.targetId) next[rowId] = clean;
    else delete next[rowId];
    onChange(next);
  }

  function clearAll() {
    if (!confirm("Clear every buff, debuff, and cooldown assignment for this night?")) return;
    onChange({});
    toast.success("Buffs, debuffs & cooldowns cleared.");
  }

  return (
    <div id="buffs" className="sheet-panel scroll-mt-20 !p-0 overflow-visible">
      <div className="flex items-center gap-3 px-4 py-3">
        <button
          type="button"
          onClick={() => setOpen(o => !o)}
          className="flex flex-1 items-center gap-2.5 text-left min-w-0"
          aria-expanded={open}
        >
          <Shield size={18} className="text-amber-300 flex-shrink-0" aria-hidden />
          <span className="text-lg font-semibold tracking-tight text-neutral-100 truncate">
            Buffs, Debuffs &amp; Cooldowns
          </span>
          <span className="text-[11px] tabular-nums text-neutral-500 flex-shrink-0">
            {filledSlots}/{totalSlots} assigned
          </span>
        </button>
        <EditOnly>
          {filledSlots > 0 && (
            <button
              type="button"
              onClick={clearAll}
              className="text-[11px] text-neutral-500 hover:text-rose-300 transition"
            >
              Clear all
            </button>
          )}
        </EditOnly>
        <button
          type="button"
          onClick={() => setOpen(o => !o)}
          className="text-neutral-400 hover:text-white transition p-1 -m-1"
          aria-label={open ? "Collapse" : "Expand"}
        >
          <ChevronDown size={18} className={`transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
        </button>
      </div>

      {open && (
        <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-[1fr_1fr_1.35fr] gap-3 px-3 pb-3 items-start">
          {RAID_BUFF_COLUMNS.map(col => (
            <BuffColumn
              key={col.key}
              column={col}
              picks={picks}
              characters={characters}
              charsById={charsById}
              onSet={setPick}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function filledCount(row: RaidBuffRow, pick: RaidBuffPick | undefined, charsById: Map<number, AssignableCharacter>) {
  if (!pick) return 0;
  let n = pick.casterId && charsById.has(pick.casterId) ? 1 : 0;
  if (row.target && pick.targetId && charsById.has(pick.targetId)) n++;
  return n;
}

/* ──────────────────────────────────────────────────────────────────── */

function BuffColumn({
  column,
  picks,
  characters,
  charsById,
  onSet,
}: {
  column: RaidBuffColumn;
  picks: RaidBuffPicks;
  characters: AssignableCharacter[];
  charsById: Map<number, AssignableCharacter>;
  onSet: (rowId: string, patch: Partial<RaidBuffPick>) => void;
}) {
  const filled = column.rows.filter(r => {
    const id = picks[r.id]?.casterId;
    return !!id && charsById.has(id);
  }).length;
  // The cooldowns column sits at the right edge of the page — open its
  // pickers leftward so they stay on-screen.
  const align = column.key === "cooldowns" ? "right" : "left";

  return (
    <section
      className={`rounded-lg border border-white/[0.07] bg-[#161c2b] ${
        column.key === "cooldowns" ? "lg:col-span-2 2xl:col-span-1" : ""
      }`}
    >
      <header className="flex items-center justify-between gap-2 rounded-t-lg border-b border-white/[0.06] bg-white/[0.04] px-4 py-2.5">
        <h3 className="text-[15px] font-semibold text-neutral-100">{column.title}</h3>
        <span className="text-[11px] tabular-nums text-neutral-500">
          {filled}/{column.rows.length}
        </span>
      </header>
      <ul className="py-1.5">
        {column.rows.map(row => (
          <BuffRowItem
            key={row.id}
            row={row}
            pick={picks[row.id]}
            characters={characters}
            charsById={charsById}
            align={align}
            onSet={patch => onSet(row.id, patch)}
          />
        ))}
      </ul>
    </section>
  );
}

function BuffRowItem({
  row,
  pick,
  characters,
  charsById,
  align,
  onSet,
}: {
  row: RaidBuffRow;
  pick: RaidBuffPick | undefined;
  characters: AssignableCharacter[];
  charsById: Map<number, AssignableCharacter>;
  align: "left" | "right";
  onSet: (patch: Partial<RaidBuffPick>) => void;
}) {
  const { readOnly } = useViewMode();
  const caster = pick?.casterId ? charsById.get(pick.casterId) : undefined;
  const target = pick?.targetId ? charsById.get(pick.targetId) : undefined;

  // Warn on an empty row when nobody on tonight's roster can provide it.
  const nobodyEligible = useMemo(
    () => !characters.some(c => matchesEligibility(c, row.caster)),
    [characters, row.caster],
  );
  const providerClass = row.caster.classes?.join(" / ") ?? "provider";

  return (
    <li className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 px-3 py-1.5 hover:bg-white/[0.02]">
      <img
        src={`${ICON_BASE}${row.icon}.jpg`}
        alt=""
        width={24}
        height={24}
        loading="lazy"
        className="h-6 w-6 flex-shrink-0 rounded-[3px] ring-1 ring-black/50"
        onError={e => { (e.currentTarget as HTMLImageElement).style.visibility = "hidden"; }}
      />
      <span className="min-w-0 flex-1 text-[14px] leading-tight text-amber-100/90">{row.name}</span>
      {!caster && nobodyEligible && !readOnly && (
        <Tooltip content={`No ${providerClass} on this night's roster`} side="top">
          <span className="text-amber-400/80 flex-shrink-0" aria-label={`No ${providerClass} on roster`}>
            <TriangleAlert size={13} aria-hidden />
          </span>
        </Tooltip>
      )}
      <div className="ml-auto flex items-center gap-1.5">
        <Slot
          character={caster}
          eligibility={row.caster}
          eligibleLabel={providerClass}
          characters={characters}
          align={align}
          label={row.target ? "Caster" : "Assign"}
          onSet={id => onSet({ casterId: id })}
        />
        {row.target && (
          <>
            <ArrowRight size={12} className="text-neutral-500 flex-shrink-0" aria-hidden />
            <Slot
              character={target}
              eligibility={row.target}
              eligibleLabel="Suggested"
              characters={characters}
              align={align}
              label="Target"
              onSet={id => onSet({ targetId: id })}
            />
          </>
        )}
      </div>
    </li>
  );
}

function Slot({
  character,
  eligibility,
  eligibleLabel,
  characters,
  align,
  label,
  onSet,
}: {
  character: AssignableCharacter | undefined;
  eligibility: Eligibility;
  eligibleLabel: string;
  characters: AssignableCharacter[];
  align: "left" | "right";
  label: string;
  onSet: (id: number | undefined) => void;
}) {
  const { readOnly } = useViewMode();
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement>(null);

  return (
    <div ref={anchorRef} className="relative w-[8.5rem] flex-shrink-0">
      {character ? (
        <CharacterChip
          character={character}
          size="sm"
          onClick={() => setOpen(o => !o)}
          onRemove={() => onSet(undefined)}
        />
      ) : readOnly ? (
        <span className="block text-center text-[12px] text-neutral-600">—</span>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(o => !o)}
          className="flex w-full items-center justify-center rounded-[4px] border border-dashed border-white/15 px-2 py-1 text-[12px] text-neutral-500 transition hover:border-amber-300/50 hover:text-amber-200"
        >
          + {label}
        </button>
      )}
      {open && !readOnly && (
        <CharacterPicker
          characters={characters}
          eligibility={eligibility}
          eligibleLabel={eligibleLabel}
          align={align}
          anchorRef={anchorRef}
          onClose={() => setOpen(false)}
          onPick={c => { onSet(c.id); setOpen(false); }}
        />
      )}
    </div>
  );
}
