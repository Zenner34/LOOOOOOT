"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { isMeleeSpec } from "@/lib/assignments";
import {
  applyImport,
  applyRosterEdits,
  emptyPhaseData,
  hydratePhaseData,
  parseRaidHelperExport,
  type ParsedImport,
  type PhaseAssignmentData,
} from "@/lib/raid-helper";
import {
  compareRaids,
  defaultRaidDate,
  GROUP_KEYS,
  groupCountFor,
  isRaidDate,
  isUpcoming,
  raidDisplayTitle,
  raidLongDate,
  raidShortDate,
  raidWeekday,
  usefulImportTitle,
  type GroupKey,
  type RaidMeta,
  type RaidSize,
} from "@/lib/raids";
import { PageHeader } from "@/app/components/ui/PageHeader";
import { Calendar, ChevronDown, Inbox, Pencil, Plus, Search, X } from "@/app/components/ui/Icon";
import { RosterSpecsModal } from "./RosterSpecsModal";
import { type AssignableCharacter } from "./CharacterChip";
import { GroupSetup } from "./GroupSetup";
import { RaidBuffsCard } from "./RaidBuffsCard";
import { TankHealersCard } from "./TankHealersCard";
import { RosterSidebar } from "./RosterSidebar";
import { SaveIndicator, ViewModeToggle, type SavingState } from "./SheetChrome";
import { HighlightProvider, useHighlight } from "./HighlightContext";
import { ViewModeProvider, EditOnly } from "./ViewModeContext";
import { CLASS_COLOR } from "@/lib/specs";
import type { RaidRecord } from "./loadRaids";

type RaidData = PhaseAssignmentData & { meta: RaidMeta };

/**
 * The live assignment sheet — one tab per raid. Admins create a raid
 * (20- or 40-man, title, date), usually straight from a pasted
 * Raid-Helper composition export. Each raid saves to its own PhaseSheet
 * row; upcoming raids are tabs, past ones sit under "Past raids"
 * (admins only — the server never sends them to anyone else).
 */
export default function PhaseAssignmentsClient({
  raids,
  today,
  admin,
  initialSlug,
}: {
  raids: RaidRecord[];
  today: string;
  admin: boolean;
  initialSlug: string | null;
}) {
  const [dataBySlug, setDataBySlug] = useState<Record<string, RaidData>>(() => {
    const out: Record<string, RaidData> = {};
    for (const r of raids) out[r.slug] = { ...hydratePhaseData(r.data), meta: r.meta };
    return out;
  });
  const [active, setActive] = useState<string | null>(
    initialSlug && dataBySlug[initialSlug] ? initialSlug : null,
  );
  const [savingState, setSavingState] = useState<SavingState>("idle");
  const [modal, setModal] = useState<null | "create" | "edit" | "import">(null);
  const [specsOpen, setSpecsOpen] = useState(false);

  // Per-raid snapshots of the last persisted state — seeded from the
  // hydrated initial states, so hydration diffs don't save until the
  // admin actually edits something.
  const lastSavedRef = useRef<Record<string, string> | null>(null);
  if (lastSavedRef.current === null) {
    const snap: Record<string, string> = {};
    for (const [slug, d] of Object.entries(dataBySlug)) snap[slug] = JSON.stringify(d);
    lastSavedRef.current = snap;
  }

  // Debounced coarse save, one PUT per dirty raid. Saves are serialized
  // through a promise chain and each run re-reads the LATEST state via
  // the ref, so a slow earlier PUT can never land after a newer one.
  const dataRef = useRef(dataBySlug);
  dataRef.current = dataBySlug;
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    if (!admin) return;
    const snaps = lastSavedRef.current!;
    const isDirty = (slug: string, d: RaidData) => JSON.stringify(d) !== snaps[slug];
    if (!Object.entries(dataBySlug).some(([k, d]) => isDirty(k, d))) { setSavingState("idle"); return; }
    setSavingState("saving");
    const t = setTimeout(() => {
      saveChainRef.current = saveChainRef.current.then(async () => {
        const dirtyNow = Object.entries(dataRef.current).filter(([k, d]) => isDirty(k, d));
        if (dirtyNow.length === 0) return;
        try {
          for (const [slug, d] of dirtyNow) {
            const json = JSON.stringify(d);
            const r = await fetch("/api/phase-sheets", {
              method: "PUT",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ slug, data: d }),
            });
            if (r.status === 404) {
              // Deleted in another tab/browser — stop retrying it.
              snaps[slug] = json;
              toast.error(`"${raidDisplayTitle(d.meta)}" was deleted elsewhere — reload to refresh the tabs.`);
              continue;
            }
            if (!r.ok) throw new Error("save failed");
            snaps[slug] = json;
          }
          setSavingState("saved");
          setTimeout(() => setSavingState(curr => (curr === "saved" ? "idle" : curr)), 1200);
        } catch {
          setSavingState("error");
          toast.error("Failed to save assignments.");
        }
      });
    }, 600);
    return () => clearTimeout(t);
  }, [dataBySlug, admin]);

  // Tabs: upcoming raids in date order. Past raids (admins only) go in a
  // menu — but the one being viewed stays visible as a tab.
  const ordered = useMemo(
    () => Object.entries(dataBySlug)
      .map(([slug, d]) => ({ slug, meta: d.meta, count: d.members.length }))
      .sort((a, b) => compareRaids(a.meta, b.meta)),
    [dataBySlug],
  );
  const upcoming = ordered.filter(r => isUpcoming(r.meta, today));
  const past = ordered.filter(r => !isUpcoming(r.meta, today)).reverse();
  const tabs = active && !upcoming.some(r => r.slug === active)
    ? [...ordered.filter(r => r.slug === active), ...upcoming]
    : upcoming;

  const data = active ? dataBySlug[active] ?? null : null;
  const meta = data?.meta ?? null;
  const groupCount = meta ? groupCountFor(meta.size) : 4;

  function switchRaid(slug: string) {
    setActive(slug);
    // Each raid owns its URL; swap the path without a server round-trip.
    try { window.history.replaceState(null, "", `/assignments/${slug}`); } catch {}
  }

  function setData(next: PhaseAssignmentData) {
    if (!active) return;
    setDataBySlug(prev => ({ ...prev, [active]: { ...next, meta: prev[active].meta } }));
  }

  const characters = useMemo<AssignableCharacter[]>(
    () => (data?.members ?? []).map(m => ({
      id: m.id,
      name: m.name,
      class: m.className,
      spec: m.spec,
      role: m.role,
      isMain: true,
      playerId: null,
      playerName: null,
      group: m.group,
    })),
    [data?.members],
  );
  const charsById = useMemo(() => new Map(characters.map(c => [c.id, c])), [characters]);
  const rosterIds = useMemo(() => characters.map(c => c.id), [characters]);

  async function createRaid(next: RaidMeta, parsed: ParsedImport | null) {
    const base = { ...emptyPhaseData(), meta: next };
    const raid: RaidData = parsed
      ? { ...applyImport(base, parsed, groupCountFor(next.size)), meta: next }
      : base;
    const r = await fetch("/api/phase-sheets", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ data: raid }),
    });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      throw new Error(j.error ?? "Couldn't create the raid.");
    }
    const { slug } = await r.json() as { slug: string };
    lastSavedRef.current![slug] = JSON.stringify(raid);
    setDataBySlug(prev => ({ ...prev, [slug]: raid }));
    switchRaid(slug);
    setModal(null);
    toast.success(
      parsed
        ? `${raidDisplayTitle(next)} created — ${parsed.members.length} raiders imported.`
        : `${raidDisplayTitle(next)} created.`,
    );
  }

  function saveDetails(next: RaidMeta) {
    if (!active || !data) return;
    setDataBySlug(prev => ({ ...prev, [active]: resizeRaid({ ...prev[active], meta: next }) }));
    setModal(null);
    toast.success("Raid details saved.");
  }

  function reimport(parsed: ParsedImport) {
    if (!active || !data) return;
    setDataBySlug(prev => ({
      ...prev,
      [active]: { ...applyImport(prev[active], parsed, groupCount), meta: prev[active].meta },
    }));
    setModal(null);
    toast.success(`Imported ${parsed.members.length} raiders — tanks set; assign buffs, debuffs & cooldowns below.`);
  }

  async function deleteRaid() {
    if (!active || !meta) return;
    if (!confirm(`Delete "${raidDisplayTitle(meta)}" (${raidLongDate(meta.date)})? Its roster and every assignment go with it. This can't be undone.`)) return;
    const r = await fetch(`/api/phase-sheets?slug=${encodeURIComponent(active)}`, { method: "DELETE" });
    if (!r.ok) { toast.error("Couldn't delete the raid."); return; }
    const gone = active;
    delete lastSavedRef.current![gone];
    const nextSlug = upcoming.find(x => x.slug !== gone)?.slug ?? null;
    setDataBySlug(prev => {
      const copy = { ...prev };
      delete copy[gone];
      return copy;
    });
    if (nextSlug) switchRaid(nextSlug);
    else { setActive(null); try { window.history.replaceState(null, "", "/"); } catch {} }
    toast.success("Raid deleted.");
  }

  function resetRoster() {
    if (!data || !meta) return;
    const count = data.members.length;
    if (!confirm(
      `Clear "${raidDisplayTitle(meta)}"? This removes its roster${count ? ` (${count} raiders)` : ""}, buffs, debuffs, cooldowns, and tank assignments. The raid tab itself stays. This can't be undone.`,
    )) return;
    setData({ ...emptyPhaseData(), memberIdSeq: data.memberIdSeq });
    toast.success("Roster cleared.");
  }

  const importedStamp = data?.importedAt
    ? new Date(data.importedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })
    : null;

  return (
    <ViewModeProvider forceReadOnly={!admin}>
      <div
        className="relative left-1/2 -translate-x-1/2 w-screen px-4 sm:px-6 -my-6 md:-my-8 py-6 md:py-8 min-h-screen"
        style={{
          backgroundImage:
            "radial-gradient(ellipse 60% 40% at 20% 0%, rgba(80, 60, 160, .08), transparent 60%), " +
            "radial-gradient(ellipse 70% 50% at 100% 30%, rgba(20, 130, 200, .07), transparent 60%), " +
            "radial-gradient(ellipse 80% 60% at 50% 100%, rgba(212, 175, 55, .04), transparent 60%)",
        }}
      >
        <div className="mx-auto max-w-[1800px]">
          <div className="space-y-5 animate-fade-in">
            <PageHeader
              eyebrow="Raid"
              title="Assignments"
              subtitle="Pick your raid below to find your group, your buffs, and your tank assignments."
            />

            {/* Raid tabs + view controls */}
            <div className="flex flex-wrap items-center gap-3 justify-between">
              <div className="flex flex-wrap items-center gap-2">
                {tabs.length > 0 && (
                  <RaidTabs tabs={tabs} active={active} today={today} onSwitch={switchRaid} />
                )}
                <EditOnly>
                  <button
                    type="button"
                    onClick={() => setModal("create")}
                    className="btn inline-flex items-center gap-1.5"
                  >
                    <Plus size={14} aria-hidden /> New raid
                  </button>
                  {past.length > 0 && <PastRaidsMenu past={past} onPick={switchRaid} />}
                </EditOnly>
              </div>
              {data && (
                <div className="inline-flex items-center gap-2 text-xs flex-wrap justify-end">
                  <ViewModeToggle />
                  {admin && <SaveIndicator state={savingState} />}
                </div>
              )}
            </div>

            {!data || !meta ? (
              <NoRaids admin={admin} onCreate={() => setModal("create")} />
            ) : (
              <>
                {/* Raid title + per-raid actions */}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 -mt-1">
                  <h2 className="text-xl font-semibold tracking-tight text-neutral-100">
                    {raidDisplayTitle(meta)}
                  </h2>
                  <span className="inline-flex items-center gap-1.5 text-sm text-neutral-400">
                    <Calendar size={13} aria-hidden /> {raidLongDate(meta.date)}
                  </span>
                  <SizeBadge size={meta.size} />
                  {!isUpcoming(meta, today) && (
                    <span className="rounded-md bg-white/5 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
                      Past
                    </span>
                  )}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs ml-auto">
                    {importedStamp && (
                      <span className="text-neutral-500">Roster imported {importedStamp}</span>
                    )}
                    <EditOnly>
                      <button type="button" onClick={() => setModal("edit")} className="btn-ghost btn-xs inline-flex items-center gap-1">
                        <Pencil size={11} aria-hidden /> Edit details
                      </button>
                      <button type="button" onClick={() => setModal("import")} className="btn-ghost btn-xs inline-flex items-center gap-1">
                        <Plus size={11} aria-hidden /> {data.members.length ? "Re-import comp" : "Import comp"}
                      </button>
                      {data.members.length > 0 && (
                        <button type="button" onClick={() => setSpecsOpen(true)} className="btn-ghost btn-xs inline-flex items-center gap-1">
                          <Pencil size={11} aria-hidden /> Edit roster
                        </button>
                      )}
                      {data.members.length > 0 && (
                        <button type="button" onClick={resetRoster} className="text-neutral-500 hover:text-rose-200 transition">
                          Clear roster
                        </button>
                      )}
                      <button type="button" onClick={deleteRaid} className="inline-flex items-center gap-1 text-rose-300/80 hover:text-rose-200 transition">
                        <X size={11} aria-hidden /> Delete raid
                      </button>
                    </EditOnly>
                  </div>
                </div>

                {/* Keyed by raid: highlight locks and open pickers reset
                    cleanly when switching raids. */}
                <HighlightProvider key={active} storageKey={`assignments.raid.${active}.lockedHighlight`}>
                  {data.members.length === 0 ? (
                    <EmptyRoster admin={admin} onImport={() => setModal("import")} />
                  ) : (
                    <div className="grid grid-cols-12 gap-3">
                      {/* LEFT rail — group setup (from the Discord comp) + role tallies */}
                      <aside className="col-span-12 lg:col-span-2">
                        <div className="space-y-3 lg:sticky lg:top-[4.5rem]">
                          <div className="flex justify-end lg:justify-start">
                            <MemberSpotlightPicker characters={characters} />
                          </div>
                          <GroupSetup
                            data={data}
                            setData={d => setData(d as PhaseAssignmentData)}
                            characters={characters}
                            charsById={charsById}
                            groupCount={groupCount}
                            title="Groups"
                          />
                          <RosterSidebar teamRosterChars={characters} raidSize={meta.size} />
                        </div>
                      </aside>

                      {/* MAIN — buffs + tank/heal */}
                      <section className="col-span-12 lg:col-span-10 space-y-4 min-w-0">
                        <RaidBuffsCard
                          picks={data.raidBuffs}
                          onChange={raidBuffs => setData({ ...data, raidBuffs })}
                          characters={characters}
                          charsById={charsById}
                        />

                        <TankHealersCard
                          data={data}
                          setData={d => setData(d as PhaseAssignmentData)}
                          characters={characters}
                          teamRosterIds={rosterIds}
                          teamRosterChars={characters}
                          charsById={charsById}
                        />
                      </section>
                    </div>
                  )}
                </HighlightProvider>
              </>
            )}
          </div>
        </div>
      </div>

      {modal === "create" && (
        <RaidModal mode="create" today={today} onClose={() => setModal(null)} onCreate={createRaid} />
      )}
      {modal === "edit" && meta && (
        <RaidModal mode="edit" today={today} initial={meta} memberGroups={data?.members.map(m => m.group) ?? []} onClose={() => setModal(null)} onSave={saveDetails} />
      )}
      {modal === "import" && meta && data && (
        <RaidModal mode="import" today={today} initial={meta} existingCount={data.members.length} onClose={() => setModal(null)} onImport={reimport} />
      )}

      {specsOpen && data && meta && (
        <RosterSpecsModal
          members={data.members}
          dayLabel={raidDisplayTitle(meta)}
          onClose={() => setSpecsOpen(false)}
          onSave={edits => {
            setData(applyRosterEdits(data, edits));
            setSpecsOpen(false);
            const bits = [
              Object.keys(edits.specChanges).length > 0 ? "specs updated" : "",
              edits.additions.length > 0 ? `${edits.additions.length} added` : "",
              edits.removals.length > 0 ? `${edits.removals.length} removed` : "",
            ].filter(Boolean).join(", ");
            toast.success(`${bits || "Roster updated"} — tank assignments recomputed.`);
          }}
        />
      )}
    </ViewModeProvider>
  );
}

/**
 * Shrinking a 40-man to a 20-man: raiders in groups 5-8 leave the group
 * grid (they stay on the roster, ungrouped) so nobody sits in a group
 * the raid no longer shows.
 */
function resizeRaid(d: RaidData): RaidData {
  const count = groupCountFor(d.meta.size);
  const dropped = new Set(GROUP_KEYS.slice(count).flatMap(k => d.groups[k] ?? []));
  if (dropped.size === 0) return d;
  const groups = { ...d.groups };
  for (const k of GROUP_KEYS.slice(count)) groups[k as GroupKey] = [];
  return {
    ...d,
    groups,
    members: d.members.map(m => (m.group > count ? { ...m, group: 0, slot: 0 } : m)),
  };
}

/* ──────────────────────────────────────────────────────────────────── */

function SizeBadge({ size, active }: { size: RaidSize; active?: boolean }) {
  return (
    <span
      className={`rounded px-1.5 py-px text-[10px] font-bold tabular-nums leading-tight ${
        size === 40
          ? "bg-violet-400/15 text-violet-200 ring-1 ring-violet-300/25"
          : active
            ? "bg-amber-300/15 text-amber-100 ring-1 ring-amber-200/30"
            : "bg-white/[0.06] text-neutral-300 ring-1 ring-white/10"
      }`}
    >
      {size}
    </span>
  );
}

/**
 * Raid switcher. Each tab: weekday + date, the raid's title, a 20/40
 * size badge, and the raider count — so two Tuesday 20-mans read as
 * two clearly different tabs.
 */
function RaidTabs({
  tabs,
  active,
  today,
  onSwitch,
}: {
  tabs: Array<{ slug: string; meta: RaidMeta; count: number }>;
  active: string | null;
  today: string;
  onSwitch: (slug: string) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Raid"
      className="inline-flex flex-wrap rounded-xl border border-white/10 bg-black/30 p-1 gap-1"
    >
      {tabs.map(t => {
        const isActive = t.slug === active;
        const isToday = t.meta.date === today;
        return (
          <button
            key={t.slug}
            role="tab"
            aria-selected={isActive}
            onClick={() => onSwitch(t.slug)}
            className={`group flex flex-col items-start gap-1 rounded-lg px-3.5 py-1.5 transition min-w-[7.5rem] text-left ${
              isActive
                ? "text-white shadow-inner border border-[#2c5494]"
                : "text-neutral-400 hover:text-neutral-100 hover:bg-white/[0.04] border border-transparent"
            }`}
            style={isActive ? { background: "linear-gradient(180deg, #234876, #1e3a5f)", textShadow: "0 1px 0 rgba(0,0,0,0.4)" } : undefined}
          >
            <span className="flex w-full items-center gap-1.5 text-[11px] leading-none">
              <span className={isActive ? "text-amber-200/90" : isToday ? "text-emerald-300/90" : "text-neutral-500"}>
                {isToday ? "Today" : raidWeekday(t.meta.date)} · {raidShortDate(t.meta.date)}
              </span>
              <span className="ml-auto"><SizeBadge size={t.meta.size} active={isActive} /></span>
            </span>
            <span className="text-[13px] font-semibold leading-none truncate max-w-[11rem]">
              {raidDisplayTitle(t.meta)}
            </span>
            <span className={`text-[10px] leading-none tabular-nums ${t.count ? "text-neutral-500" : "text-neutral-600 italic"}`}>
              {t.count ? `${t.count} raiders` : "no roster yet"}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function PastRaidsMenu({
  past,
  onPick,
}: {
  past: Array<{ slug: string; meta: RaidMeta; count: number }>;
  onPick: (slug: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) { if (!ref.current?.contains(e.target as Node)) setOpen(false); }
    function onKey(e: KeyboardEvent) { if (e.key === "Escape") setOpen(false); }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDoc); document.removeEventListener("keydown", onKey); };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen(o => !o)} className="btn-ghost inline-flex items-center gap-1 text-sm">
        Past raids <ChevronDown size={14} aria-hidden />
      </button>
      {open && (
        <ul className="absolute z-40 mt-1 w-72 max-h-80 overflow-y-auto rounded-xl border border-white/10 bg-[var(--surface-2)] p-1 shadow-2xl animate-fade-in">
          {past.map(p => (
            <li key={p.slug}>
              <button
                type="button"
                onClick={() => { onPick(p.slug); setOpen(false); }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm text-neutral-200 hover:bg-white/5"
              >
                <span className="text-neutral-500 text-xs tabular-nums w-20 flex-shrink-0">{raidWeekday(p.meta.date)} {raidShortDate(p.meta.date)}</span>
                <span className="truncate flex-1">{raidDisplayTitle(p.meta)}</span>
                <SizeBadge size={p.meta.size} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ──────────────────────────────────────────────────────────────────── */

function NoRaids({ admin, onCreate }: { admin: boolean; onCreate: () => void }) {
  return (
    <div className="rounded-xl border border-white/[0.07] bg-[var(--surface)] px-6 py-14 text-center">
      <Inbox size={28} className="mx-auto mb-3 text-neutral-600" aria-hidden />
      <h2 className="text-lg font-semibold text-neutral-100">
        {admin ? "No upcoming raids — create one" : "No raids posted yet"}
      </h2>
      <p className="mx-auto mt-1.5 max-w-md text-sm text-neutral-400">
        {admin
          ? "Make a 20- or 40-man raid with a title and date, and paste the Raid-Helper comp to fill the roster and groups in one go."
          : "Assignments show up here once the officers post the next raid — check back soon."}
      </p>
      {admin && (
        <button type="button" onClick={onCreate} className="btn mt-5 inline-flex items-center gap-1.5">
          <Plus size={14} aria-hidden /> New raid
        </button>
      )}
    </div>
  );
}

function EmptyRoster({ admin, onImport }: { admin: boolean; onImport: () => void }) {
  return (
    <div className="rounded-xl border border-white/[0.07] bg-[var(--surface)] px-6 py-14 text-center">
      <Inbox size={28} className="mx-auto mb-3 text-neutral-600" aria-hidden />
      <h2 className="text-lg font-semibold text-neutral-100">
        {admin ? "Import the Raid-Helper comp to fill this raid" : "This raid's roster isn't posted yet"}
      </h2>
      <p className="mx-auto mt-1.5 max-w-md text-sm text-neutral-400">
        {admin
          ? "Paste the composition export and the roster, groups, and tank assignments fill themselves in. Other raids stay exactly as they are."
          : "Check back once the roster is posted, or look at another raid above."}
      </p>
      {admin && (
        <button type="button" onClick={onImport} className="btn mt-5 inline-flex items-center gap-1.5">
          <Plus size={14} aria-hidden /> Import Raid-Helper comp
        </button>
      )}
    </div>
  );
}

/* ──────────────────────────────────────────────────────────────────── */

type RaidModalProps =
  | { mode: "create"; today: string; onClose: () => void; onCreate: (meta: RaidMeta, parsed: ParsedImport | null) => Promise<void> }
  | { mode: "edit"; today: string; initial: RaidMeta; memberGroups: number[]; onClose: () => void; onSave: (meta: RaidMeta) => void }
  | { mode: "import"; today: string; initial: RaidMeta; existingCount: number; onClose: () => void; onImport: (parsed: ParsedImport) => void };

/**
 * One modal for the three raid actions:
 *  - create: size, title, date, and (optionally) the Raid-Helper paste.
 *    The paste suggests the size (its group count) and title.
 *  - edit:   size, title, date.
 *  - import: the paste only, into the current raid (wipes its sheet).
 */
function RaidModal(props: RaidModalProps) {
  const { mode, onClose, today } = props;
  const initial = mode === "create" ? null : props.initial;
  const [size, setSize] = useState<RaidSize>(initial?.size ?? 20);
  const [sizeTouched, setSizeTouched] = useState(mode !== "create");
  const [title, setTitle] = useState(initial?.title ?? "");
  const [titleTouched, setTitleTouched] = useState(mode !== "create");
  const [date, setDate] = useState(initial?.date ?? defaultRaidDate(20, today));
  const [dateTouched, setDateTouched] = useState(mode !== "create");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(e: KeyboardEvent) { if (e.key === "Escape") onClose(); }
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const parsed = useMemo<{ ok: ParsedImport | null; error: string | null }>(() => {
    if (mode === "edit" || !text.trim()) return { ok: null, error: null };
    try {
      return { ok: parseRaidHelperExport(text), error: null };
    } catch (e) {
      return { ok: null, error: e instanceof Error ? e.message : "Couldn't parse that." };
    }
  }, [text, mode]);

  // A fresh paste suggests the size (from its group count) and title —
  // unless the admin already chose their own.
  useEffect(() => {
    if (mode !== "create" || !parsed.ok) return;
    const suggested: RaidSize = parsed.ok.groupCount > 4 ? 40 : 20;
    if (!sizeTouched) {
      setSize(suggested);
      if (!dateTouched) setDate(defaultRaidDate(suggested, today));
    }
    const t = usefulImportTitle(parsed.ok.raidTitle);
    if (!titleTouched && t) setTitle(t);
  }, [parsed.ok, mode, sizeTouched, titleTouched, dateTouched, today]);

  const effectiveSize = mode === "import" ? initial!.size : size;
  const groupCount = groupCountFor(effectiveSize);
  const outsideGroups = parsed.ok ? parsed.ok.members.filter(m => m.group > groupCount).length : 0;
  const shrinkingDrops = mode === "edit"
    ? props.memberGroups.filter(g => g > groupCount).length
    : 0;
  const dateOk = isRaidDate(date);
  const canSubmit =
    mode === "import" ? !!parsed.ok
    : mode === "edit" ? dateOk
    : dateOk && !parsed.error;

  async function submit() {
    if (!canSubmit || busy) return;
    const meta: RaidMeta = { title: title.trim().slice(0, 80), date, size };
    if (props.mode === "import") { props.onImport(parsed.ok!); return; }
    if (props.mode === "edit") { props.onSave(meta); return; }
    setBusy(true);
    try {
      await props.onCreate(meta, parsed.ok);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't create the raid.");
      setBusy(false);
    }
  }

  const heading = mode === "create" ? "New raid" : mode === "edit" ? "Edit raid details" : "Import Raid-Helper comp";
  const submitLabel =
    mode === "create" ? (busy ? "Creating…" : parsed.ok ? `Create raid · ${parsed.ok.members.length} raiders` : "Create raid")
    : mode === "edit" ? "Save details"
    : parsed.ok ? `Import ${parsed.ok.members.length} raiders` : "Import";

  if (!mounted) return null;
  return createPortal(
    <div className="fixed inset-0 z-[100]" role="dialog" aria-modal="true" aria-label={heading}>
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm animate-fade-in" onClick={onClose} />
      <div className="relative h-full flex items-center justify-center p-4 pointer-events-none">
        <form
          onSubmit={e => { e.preventDefault(); void submit(); }}
          className="pointer-events-auto w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl border border-white/10 bg-[var(--surface)] shadow-2xl animate-fade-in"
        >
          <div className="px-5 py-4 border-b border-white/[0.06] flex items-start justify-between gap-3">
            <div>
              <div className="font-semibold">{heading}</div>
              <p className="mt-1 text-xs text-neutral-500 max-w-md">
                {mode === "create" && "Pick the size and date, give it a name, and paste the Raid-Helper comp (optional — you can import it later)."}
                {mode === "edit" && "Change the raid's name, date, or size. Assignments stay as they are."}
                {mode === "import" && "Raid-Helper → your comp → Export → JSON. Groups come across as set in Discord and tanks fill in automatically."}
              </p>
            </div>
            <button type="button" onClick={onClose} className="text-neutral-500 hover:text-neutral-200 p-1 -m-1" aria-label="Close">
              <X size={16} />
            </button>
          </div>

          <div className="px-5 py-4 space-y-4">
            {mode !== "import" && (
              <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr_auto] gap-3 items-end">
                <label className="block">
                  <span className="label">Size</span>
                  <div className="inline-flex rounded-lg border border-white/10 bg-black/30 p-0.5 gap-0.5">
                    {([20, 40] as const).map(s => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => {
                          setSize(s);
                          setSizeTouched(true);
                          if (mode === "create" && !dateTouched) setDate(defaultRaidDate(s, today));
                        }}
                        className={`rounded-md px-3.5 py-1.5 text-sm font-semibold transition ${
                          size === s ? "text-white border border-[#2c5494]" : "text-neutral-400 hover:text-neutral-100 border border-transparent"
                        }`}
                        style={size === s ? { background: "linear-gradient(180deg, #234876, #1e3a5f)" } : undefined}
                      >
                        {s}-man
                      </button>
                    ))}
                  </div>
                </label>
                <label className="block min-w-0">
                  <span className="label">Name</span>
                  <input
                    value={title}
                    onChange={e => { setTitle(e.target.value); setTitleTouched(true); }}
                    placeholder={`e.g. Team 1 — ${size}-man`}
                    maxLength={80}
                    className="input w-full"
                    autoFocus={mode !== "create"}
                  />
                </label>
                <label className="block">
                  <span className="label">Date</span>
                  <input
                    type="date"
                    value={date}
                    onChange={e => { setDate(e.target.value); setDateTouched(true); }}
                    required
                    className="input"
                  />
                </label>
              </div>
            )}

            {mode === "edit" && shrinkingDrops > 0 && (
              <p className="text-[11px] text-amber-300/90">
                {shrinkingDrops} raider{shrinkingDrops === 1 ? " is" : "s are"} in groups 5-8 — a 20-man only has 4 groups, so they&rsquo;ll move out of the group grid (they stay on the roster).
              </p>
            )}

            {mode !== "edit" && (
              <div className="space-y-2">
                {mode === "create" && (
                  <span className="label">Raid-Helper comp <span className="normal-case font-normal text-neutral-600">(optional)</span></span>
                )}
                <textarea
                  autoFocus={mode === "import"}
                  value={text}
                  onChange={e => setText(e.target.value)}
                  placeholder='Raid-Helper → your comp → Export → JSON, then paste here: {"slots":[…'
                  rows={mode === "create" ? 4 : 6}
                  spellCheck={false}
                  className="w-full resize-y rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-[11px] leading-relaxed text-neutral-200 placeholder:text-neutral-600 outline-none focus:border-white/25"
                />
                {parsed.error && <p className="text-sm text-rose-300">{parsed.error}</p>}
                {parsed.ok && <ImportPreview parsed={parsed.ok} groupCount={groupCount} />}
                {outsideGroups > 0 && (
                  <p className="text-[11px] text-amber-300/90">
                    {outsideGroups} raider{outsideGroups === 1 ? " is" : "s are"} in groups {groupCount + 1}-8 — a {effectiveSize}-man has {groupCount} groups, so they&rsquo;ll be on the roster but ungrouped.
                    {mode === "create" && " Switch to 40-man if this is a 40-man comp."}
                  </p>
                )}
                {mode === "import" && props.existingCount > 0 && parsed.ok && (
                  <p className="text-[11px] text-amber-300/90">
                    This raid already has {props.existingCount} raiders — importing WIPES its roster, buffs, cooldowns, and tank rows and rebuilds them from this paste. The raid&rsquo;s name and date stay. Other raids are untouched.
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="px-5 py-3 border-t border-white/[0.06] flex items-center justify-end gap-2">
            <button type="button" onClick={onClose} className="btn-ghost">Cancel</button>
            <button type="submit" disabled={!canSubmit || busy} className="btn">
              {submitLabel}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}

function ImportPreview({ parsed, groupCount }: { parsed: ParsedImport; groupCount: number }) {
  const tanks = parsed.members.filter(m => m.role === "tank");
  const heals = parsed.members.filter(m => m.role === "heal");
  const melee = parsed.members.filter(m => m.role === "dps" && isMeleeSpec(m.spec));
  const ranged = parsed.members.filter(m => m.role === "dps" && !isMeleeSpec(m.spec));
  const byId = new Map(parsed.members.map(m => [m.id, m]));
  const shown = GROUP_KEYS.slice(0, groupCount);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="rounded-md bg-white/5 px-2 py-1 font-semibold text-neutral-200 tabular-nums">
          {parsed.members.length} raiders
        </span>
        <span className="rounded-md bg-white/5 px-2 py-1 text-neutral-400 tabular-nums">{tanks.length} tanks</span>
        <span className="rounded-md bg-white/5 px-2 py-1 text-neutral-400 tabular-nums">{heals.length} healers</span>
        <span className="rounded-md bg-white/5 px-2 py-1 text-neutral-400 tabular-nums">{melee.length} melee</span>
        <span className="rounded-md bg-white/5 px-2 py-1 text-neutral-400 tabular-nums">{ranged.length} ranged</span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {shown.map(g => {
          const ids = (parsed.groups[g] ?? []).filter(id => id > 0);
          return (
            <div key={g} className="rounded-md border border-white/[0.07] bg-black/20 overflow-hidden">
              <div className="bg-white/[0.07] text-center text-[9px] font-bold uppercase tracking-[0.14em] text-neutral-300 py-0.5">
                Group {g}
              </div>
              <ul className="p-1 space-y-0.5">
                {ids.map(id => {
                  const m = byId.get(id)!;
                  return (
                    <li
                      key={id}
                      className="truncate rounded-sm px-1 py-0.5 text-[10px] font-semibold italic"
                      style={{ background: CLASS_COLOR[m.className] ?? "#888", color: "#1a1a1a" }}
                      title={`${m.name} — ${m.spec}${m.confirmed ? "" : " (unconfirmed)"}`}
                    >
                      {m.name}
                    </li>
                  );
                })}
                {ids.length === 0 && (
                  <li className="px-1 py-0.5 text-[10px] text-neutral-600 italic text-center">empty</li>
                )}
              </ul>
            </div>
          );
        })}
      </div>

      {parsed.warnings.length > 0 && (
        <ul className="space-y-1">
          {parsed.warnings.map((w, i) => (
            <li key={i} className="flex items-start gap-1.5 text-[11px] text-amber-300/90">
              <span aria-hidden className="mt-px">⚠</span> {w}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ──────────────────────────────────────────────────────────────────── */

/**
 * "Highlight me" picker over the active night's imported members. Locks
 * the gold highlight on one raider — every chip of theirs lights up
 * across the sheet, everyone else dims. Persists per-browser, per-night.
 */
function MemberSpotlightPicker({ characters }: { characters: AssignableCharacter[] }) {
  const { lockedIds, setLocked } = useHighlight();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const anchorRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const locked = useMemo(
    () => characters.find(c => lockedIds.has(c.id)) ?? null,
    [characters, lockedIds],
  );

  // Self-heal a stale lock left over from an older import: its id no
  // longer exists in the roster, so every chip would dim while nothing
  // gets the gold ring — and the pill would offer no way to clear it.
  useEffect(() => {
    if (lockedIds.size === 0 || characters.length === 0) return;
    const valid = [...lockedIds].filter(id => characters.some(c => c.id === id));
    if (valid.length !== lockedIds.size) setLocked(valid);
  }, [lockedIds, characters, setLocked]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return characters
      .filter(c => q === "" || c.name.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [characters, query]);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus({ preventScroll: true });
    function onDoc(e: MouseEvent) {
      if (popoverRef.current?.contains(e.target as Node)) return;
      if (anchorRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    }
    function onKey(e: KeyboardEvent) { if (e.key === "Escape") setOpen(false); }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (characters.length === 0) return null;

  return (
    <span className="relative inline-flex items-center gap-1">
      <button
        ref={anchorRef}
        type="button"
        onClick={() => setOpen(o => !o)}
        className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[var(--surface)] px-3 py-1 text-xs text-neutral-200 hover:border-white/20 hover:bg-white/[0.03] transition min-h-[28px]"
        title="Lock the highlight on a raider — every chip of theirs across the sheet lights up. Persists in this browser."
      >
        <span aria-hidden className="inline-block w-2 h-2 rounded-full" style={{ background: locked ? "#d4af37" : "#444" }} />
        <span className="font-medium">
          {locked ? `Highlighting: ${locked.name}` : "Highlight me"}
        </span>
      </button>
      {locked && (
        <button
          type="button"
          onClick={() => setLocked(null)}
          className="text-neutral-500 hover:text-vermillion-200 transition text-xs"
          title="Clear highlight"
        >
          <X size={12} aria-hidden />
        </button>
      )}
      {open && (
        <div
          ref={popoverRef}
          role="dialog"
          aria-label="Pick a raider to highlight"
          className="absolute z-40 mt-1 top-full left-0 lg:left-auto lg:right-0 w-64 rounded-xl border border-white/10 bg-[var(--surface-2)] shadow-2xl animate-fade-in overflow-hidden"
        >
          <div className="relative p-2 border-b border-white/5">
            <Search size={12} className="absolute left-4 top-1/2 -translate-y-1/2 text-neutral-500 pointer-events-none" aria-hidden />
            <input
              ref={inputRef}
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Search raiders…"
              className="input pl-7 text-xs h-8 w-full"
              aria-label="Search raiders"
            />
          </div>
          <ul className="max-h-72 overflow-y-auto p-1">
            {visible.length === 0 ? (
              <li className="px-2 py-3 text-center text-xs text-neutral-500">No raiders</li>
            ) : visible.map(c => {
              const isLocked = locked?.id === c.id;
              return (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => { setLocked([c.id]); setOpen(false); setQuery(""); }}
                    className={`flex items-center justify-between w-full text-left px-2.5 py-1.5 rounded-md text-sm transition ${
                      isLocked
                        ? "bg-[#d4af37]/15 text-[#d4af37]"
                        : "text-neutral-200 hover:bg-vermillion-500/12 hover:text-vermillion-100"
                    }`}
                  >
                    <span className="font-medium truncate" style={isLocked ? undefined : { color: CLASS_COLOR[c.class] ?? undefined }}>
                      {c.name}
                    </span>
                    <span className="text-[10px] text-neutral-500 ml-2 flex-shrink-0 truncate max-w-[8rem]">
                      {c.spec}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </span>
  );
}
