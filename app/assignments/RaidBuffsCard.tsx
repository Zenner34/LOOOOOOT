"use client";

import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { matchesEligibility, type Eligibility } from "@/lib/assignments";
import {
  raidBuffColumns,
  type RaidBuffColumn,
  type RaidBuffPick,
  type RaidBuffPicks,
  type RaidBuffRow,
} from "@/lib/raid-buffs";
import { ArrowRight, ChevronDown, Shield, TriangleAlert } from "@/app/components/ui/Icon";
import { Tooltip } from "@/app/components/ui/Tooltip";
import { CharacterChip, EmptySlot, type AssignableCharacter } from "./LiveChip";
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
  // Cooldown rows follow the roster: one per druid / priest / warlock.
  const columns = useMemo(() => raidBuffColumns(characters.map(c => c.class)), [characters]);

  const totalSlots = columns.reduce(
    (n, c) => n + c.rows.reduce((m, r) => m + (r.target ? 2 : 1), 0),
    0,
  );
  const filledSlots = columns.reduce(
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
    <section id="buffs" aria-labelledby="buffs-title" className="rs-panel scroll-mt-20">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => setOpen(o => !o)}
          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
          aria-expanded={open}
        >
          <Shield size={17} className="flex-shrink-0 text-[var(--rs-gold)]" aria-hidden />
          <h2 id="buffs-title" className="rs-title">Buffs, debuffs &amp; cooldowns</h2>
          <Progress done={filledSlots} total={totalSlots} />
        </button>
        <EditOnly>
          {filledSlots > 0 && (
            <button
              type="button"
              onClick={clearAll}
              className="rounded-md px-2 py-1 text-[12px] text-[var(--rs-muted)] transition hover:bg-white/5 hover:text-rose-300"
            >
              Clear all
            </button>
          )}
        </EditOnly>
        <button
          type="button"
          onClick={() => setOpen(o => !o)}
          className="rounded-md p-1 text-[var(--rs-muted)] transition hover:bg-white/5 hover:text-white"
          aria-label={open ? "Collapse buffs, debuffs and cooldowns" : "Expand buffs, debuffs and cooldowns"}
        >
          <ChevronDown size={18} className={`transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
        </button>
      </div>

      {open && (
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 min-[1400px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.35fr)]">
          {columns.map(col => (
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
    </section>
  );
}

/** "12 / 36" with a slim bar — how much of the sheet is filled in. */
function Progress({ done, total }: { done: number; total: number }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <span className="ml-1 hidden flex-shrink-0 items-center gap-2 sm:inline-flex" title={`${done} of ${total} slots assigned`}>
      <span className="h-1 w-16 overflow-hidden rounded-full bg-white/[0.07]">
        <span className="block h-full rounded-full bg-[var(--rs-gold)]/80 transition-[width] duration-300" style={{ width: `${pct}%` }} />
      </span>
      <span className="text-[12px] tabular-nums text-[var(--rs-muted)]">{done}/{total}</span>
    </span>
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
    <section className={`min-w-0 rounded-xl border border-[var(--rs-line)] bg-[var(--rs-raised)] ${column.key === "cooldowns" ? "md:col-span-2 min-[1400px]:col-span-1" : ""}`}>
      <header className="flex items-center justify-between gap-2 border-b border-[var(--rs-line)] px-3.5 py-2.5">
        <h3 className="text-[14px] font-semibold text-[var(--rs-text)]">{column.title}</h3>
        <span className={`rounded-md px-1.5 py-0.5 text-[11px] tabular-nums ${
          column.rows.length > 0 && filled === column.rows.length ? "bg-emerald-400/10 text-emerald-300" : "bg-white/[0.05] text-[var(--rs-muted)]"
        }`}>
          {filled}/{column.rows.length}
        </span>
      </header>
      <ul className="divide-y divide-[var(--rs-line)]/60 px-1.5 py-1">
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
        {column.notes?.map(note => (
          <li key={note} className="px-2 py-2 text-[12px] text-[var(--rs-faint)]">{note}</li>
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

  const paired = !!row.target;
  return (
    <li
      className={`grid items-center gap-2 px-1 py-1.5 sm:px-2 ${
        paired
          ? "grid-cols-[22px_minmax(0,1fr)] sm:grid-cols-[22px_5.75rem_minmax(0,1fr)_10px_minmax(0,1fr)]"
          : "grid-cols-[22px_minmax(0,1fr)_minmax(0,9.25rem)] sm:grid-cols-[22px_minmax(0,1fr)_minmax(0,9.5rem)]"
      }`}
    >
      <img
        src={`${ICON_BASE}${row.icon}.jpg`}
        alt=""
        width={22}
        height={22}
        loading="lazy"
        className="h-[22px] w-[22px] rounded-[5px] ring-1 ring-black/60"
        onError={e => { (e.currentTarget as HTMLImageElement).style.visibility = "hidden"; }}
      />
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="text-[13px] leading-tight text-[var(--rs-text)]" title={row.name}>{row.name}</span>
        {!caster && nobodyEligible && !readOnly && (
          <Tooltip content={`No ${providerClass} on this raid's roster`} side="top">
            <span className="flex-shrink-0 text-amber-400/80" aria-label={`No ${providerClass} on roster`}>
              <TriangleAlert size={12} aria-hidden />
            </span>
          </Tooltip>
        )}
      </span>
      {/* Phones: caster → target drops to its own line under the spell. */}
      <div className={paired ? "col-span-2 grid grid-cols-[minmax(0,1fr)_8px_minmax(0,1fr)] items-center gap-1 sm:contents" : "contents"}>
      <Slot
        character={caster}
        eligibility={row.caster}
        eligibleLabel={providerClass}
        characters={characters}
        align={align}
        label={paired ? "Caster" : "Assign"}
        onSet={id => onSet({ casterId: id })}
      />
      {paired && (
        <>
          <ArrowRight size={10} className="text-[var(--rs-faint)]" aria-hidden />
          <Slot
            character={target}
            eligibility={row.target!}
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
    <div ref={anchorRef} className="relative min-w-0">
      {character ? (
        <CharacterChip
          character={character}
          size="sm"
          onClick={() => setOpen(o => !o)}
          onRemove={() => onSet(undefined)}
        />
      ) : readOnly ? (
        <span className="flex h-7 items-center justify-center text-[12px] text-[var(--rs-faint)]" aria-label="Unassigned">—</span>
      ) : (
        <EmptySlot size="sm" label={label} onClick={() => setOpen(o => !o)} />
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
