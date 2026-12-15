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
  importForTeam,
  parseRaidHelperExport,
  type ImportTeam,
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
import { Calendar, ChevronDown, HeartPulse, Inbox, Pencil, Plus, Search, Shield, Swords, Users, X } from "@/app/components/ui/Icon";
import { ClassIcon } from "@/app/components/ClassIcon";
import { RosterSpecsModal } from "./RosterSpecsModal";
import { classTextColor, type AssignableCharacter } from "./LiveChip";
import { LiveGroupSetup } from "./LiveGroupSetup";
import { RaidBuffsCard } from "./RaidBuffsCard";
import { LiveTankHealersCard } from "./LiveTankHealersCard";
import { LiveRosterSidebar } from "./LiveRosterSidebar";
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

  /** Create one raid, or one per team when a split comp is pasted. */
  async function createRaids(items: NewRaid[]) {
    const created: Array<{ slug: string; raid: RaidData }> = [];
    try {
      for (const { meta: next, parsed } of items) {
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
          throw new Error(j.error ?? `Couldn't create ${raidDisplayTitle(next)}.`);
        }
        const { slug } = await r.json() as { slug: string };
        lastSavedRef.current![slug] = JSON.stringify(raid);
        created.push({ slug, raid });
      }
    } finally {
      // Show whatever was created, even if a later one failed.
      if (created.length) {
        setDataBySlug(prev => ({ ...prev, ...Object.fromEntries(created.map(c => [c.slug, c.raid])) }));
      }
    }
    switchRaid(created[0].slug);
    setModal(null);
    const names = items.map(i => raidDisplayTitle(i.meta));
    const raiders = items.reduce((n, i) => n + (i.parsed?.members.length ?? 0), 0);
    const what = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
    toast.success(raiders ? `${what} created, ${raiders} raiders imported.` : `${what} created.`);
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
      {/* Break out of the site's 7xl column: the sheet wants the room. */}
      <div className="relative left-1/2 w-screen -translate-x-1/2 px-4 sm:px-6 lg:px-8">
      <div className="raid-sheet mx-auto max-w-[1680px] space-y-5 animate-fade-in">
        {/* Raid tabs + admin controls */}
        <div className="flex flex-wrap items-center gap-3">
          {tabs.length > 0 && (
            <RaidTabs tabs={tabs} active={active} today={today} onSwitch={switchRaid} />
          )}
          <EditOnly>
            <button
              type="button"
              onClick={() => setModal("create")}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-dashed border-[var(--rs-line-strong)] px-3.5 text-sm text-[var(--rs-muted)] transition hover:border-[var(--rs-gold)]/60 hover:text-[var(--rs-gold)]"
            >
              <Plus size={15} aria-hidden /> New raid
            </button>
            {past.length > 0 && <PastRaidsMenu past={past} onPick={switchRaid} />}
          </EditOnly>
          {data && (
            <div className="ml-auto inline-flex items-center gap-2 text-xs">
              {admin && <SaveIndicator state={savingState} />}
              <ViewModeToggle />
            </div>
          )}
        </div>

        {!data || !meta ? (
          <NoRaids admin={admin} onCreate={() => setModal("create")} />
        ) : (
          <>
            <RaidHeader
              meta={meta}
              today={today}
              characters={characters}
              importedStamp={importedStamp}
              actions={
                <EditOnly>
                  <div className="flex flex-wrap items-center gap-1">
                    <ToolbarButton onClick={() => setModal("import")} icon={<Plus size={13} aria-hidden />}>
                      {data.members.length ? "Re-import comp" : "Import comp"}
                    </ToolbarButton>
                    {data.members.length > 0 && (
                      <ToolbarButton onClick={() => setSpecsOpen(true)} icon={<Users size={13} aria-hidden />}>
                        Edit roster
                      </ToolbarButton>
                    )}
                    <ToolbarButton onClick={() => setModal("edit")} icon={<Pencil size={12} aria-hidden />}>
                      Edit details
                    </ToolbarButton>
                    <span className="mx-1 h-4 w-px bg-[var(--rs-line-strong)]" aria-hidden />
                    {data.members.length > 0 && (
                      <ToolbarButton onClick={resetRoster} tone="muted">Clear roster</ToolbarButton>
                    )}
                    <ToolbarButton onClick={deleteRaid} tone="danger" icon={<X size={13} aria-hidden />}>
                      Delete raid
                    </ToolbarButton>
                  </div>
                </EditOnly>
              }
            />

            {/* Keyed by raid: highlight locks and open pickers reset
                cleanly when switching raids. */}
            <HighlightProvider key={active} storageKey={`assignments.raid.${active}.lockedHighlight`}>
              {data.members.length === 0 ? (
                <EmptyRoster admin={admin} onImport={() => setModal("import")} />
              ) : (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-[19rem_minmax(0,1fr)]">
                  {/* Groups rail */}
                  <aside className="min-w-0">
                    <div className="space-y-3 lg:sticky lg:top-[4.5rem]">
                      <MemberSpotlightPicker characters={characters} />
                      <LiveGroupSetup
                        data={data}
                        setData={d => setData(d as PhaseAssignmentData)}
                        characters={characters}
                        charsById={charsById}
                        groupCount={groupCount}
                        title="Groups"
                      />
                      <LiveRosterSidebar teamRosterChars={characters} raidSize={meta.size} />
                    </div>
                  </aside>

                  <div className="min-w-0 space-y-4">
                    <RaidBuffsCard
                      picks={data.raidBuffs}
                      onChange={raidBuffs => setData({ ...data, raidBuffs })}
                      characters={characters}
                      charsById={charsById}
                    />
                    <LiveTankHealersCard
                      data={data}
                      setData={d => setData(d as PhaseAssignmentData)}
                      characters={characters}
                      teamRosterIds={rosterIds}
                      teamRosterChars={characters}
                      charsById={charsById}
                    />
                  </div>
                </div>
              )}
            </HighlightProvider>
          </>
        )}
      </div>
      </div>

      {modal === "create" && (
        <RaidModal mode="create" today={today} onClose={() => setModal(null)} onCreate={createRaids} />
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

function ToolbarButton({
  onClick,
  icon,
  tone = "default",
  children,
}: {
  onClick: () => void;
  icon?: React.ReactNode;
  tone?: "default" | "muted" | "danger";
  children: React.ReactNode;
}) {
  const color =
    tone === "danger" ? "text-rose-300/90 hover:bg-rose-500/10 hover:text-rose-200"
    : tone === "muted" ? "text-[var(--rs-muted)] hover:bg-white/5 hover:text-white"
    : "text-[var(--rs-text)] hover:bg-white/[0.06]";
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--rs-gold)] ${color}`}
    >
      {icon}
      {children}
    </button>
  );
}

const CLASS_ORDER = ["Warrior", "Paladin", "Druid", "Priest", "Shaman", "Rogue", "Hunter", "Mage", "Warlock"];

/**
 * The raid's name (Cinzel — the sheet's one display moment), its date
 * and size, and the comp at a glance: tanks / healers / DPS and a class
 * icon with a count for every class present.
 */
function RaidHeader({
  meta,
  today,
  characters,
  importedStamp,
  actions,
}: {
  meta: RaidMeta;
  today: string;
  characters: AssignableCharacter[];
  importedStamp: string | null;
  actions: React.ReactNode;
}) {
  const roles = {
    tank: characters.filter(c => c.role === "tank").length,
    heal: characters.filter(c => c.role === "heal").length,
    dps: characters.filter(c => c.role === "dps").length,
  };
  const classes = CLASS_ORDER
    .map(cls => ({ cls, n: characters.filter(c => c.class === cls).length }))
    .filter(x => x.n > 0);
  const past = !isUpcoming(meta, today);

  return (
    <header className="rs-panel !px-5 !py-4">
      <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-[28px] font-semibold leading-tight tracking-wide text-[var(--rs-text)] sm:text-[32px]">
            {raidDisplayTitle(meta)}
          </h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[13px] text-[var(--rs-muted)]">
            <span className="inline-flex items-center gap-1.5">
              <Calendar size={13} aria-hidden /> {raidLongDate(meta.date)}
            </span>
            <SizeBadge size={meta.size} label />
            {meta.date === today && (
              <span className="rounded-md bg-emerald-400/10 px-1.5 py-0.5 text-[11px] font-medium text-emerald-300">Today</span>
            )}
            {past && (
              <span className="rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[11px] font-medium text-[var(--rs-muted)]">Past raid</span>
            )}
            {importedStamp && <span className="text-[var(--rs-faint)]">Roster imported {importedStamp}</span>}
          </div>
        </div>
        <div className="flex-shrink-0">{actions}</div>
      </div>

      {characters.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2.5 border-t border-[var(--rs-line)] pt-3.5">
          <div className="flex items-center gap-3 text-[13px]">
            <RoleCount icon={<Shield size={14} aria-hidden />} n={roles.tank} label="Tanks" color="#9fb4ff" />
            <RoleCount icon={<HeartPulse size={14} aria-hidden />} n={roles.heal} label="Healers" color="#6ee7a8" />
            <RoleCount icon={<Swords size={14} aria-hidden />} n={roles.dps} label="DPS" color="#f0a3a3" />
          </div>
          <span className="hidden h-5 w-px bg-[var(--rs-line-strong)] sm:block" aria-hidden />
          <ul className="flex flex-wrap items-center gap-1.5" aria-label="Classes in this raid">
            {classes.map(({ cls, n }) => (
              <li
                key={cls}
                className="inline-flex items-center gap-1.5 rounded-lg border py-0.5 pl-0.5 pr-2 text-[12.5px] font-medium tabular-nums"
                style={{
                  color: classTextColor(cls),
                  borderColor: `color-mix(in srgb, ${CLASS_COLOR[cls]} 28%, transparent)`,
                  background: `color-mix(in srgb, ${CLASS_COLOR[cls]} 9%, transparent)`,
                }}
              >
                <ClassIcon cls={cls} size={20} />
                {n}
              </li>
            ))}
          </ul>
        </div>
      )}
    </header>
  );
}

function RoleCount({ icon, n, label, color }: { icon: React.ReactNode; n: number; label: string; color: string }) {
  return (
    <span className="inline-flex items-center gap-1.5" title={`${n} ${label.toLowerCase()}`}>
      <span style={{ color }}>{icon}</span>
      <span className="font-semibold tabular-nums text-[var(--rs-text)]">{n}</span>
      <span className="text-[var(--rs-muted)]">{label}</span>
    </span>
  );
}

function SizeBadge({ size, active, label }: { size: RaidSize; active?: boolean; label?: boolean }) {
  return (
    <span
      className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-semibold tabular-nums leading-none ${
        size === 40
          ? "bg-violet-400/12 text-violet-200 ring-1 ring-inset ring-violet-300/25"
          : active
            ? "bg-[var(--rs-gold)]/15 text-[var(--rs-gold)] ring-1 ring-inset ring-[var(--rs-gold)]/30"
            : "bg-white/[0.06] text-[var(--rs-muted)] ring-1 ring-inset ring-white/10"
      }`}
    >
      {label ? `${size}-man` : size}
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
    <div role="tablist" aria-label="Raids" className="flex flex-wrap gap-2">
      {tabs.map(t => {
        const isActive = t.slug === active;
        const isToday = t.meta.date === today;
        return (
          <button
            key={t.slug}
            role="tab"
            aria-selected={isActive}
            onClick={() => onSwitch(t.slug)}
            className={`group relative flex min-w-[9.5rem] flex-col gap-1 overflow-hidden rounded-xl border px-3.5 py-2 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--rs-gold)] ${
              isActive
                ? "border-[var(--rs-gold)]/45 bg-[var(--rs-raised)]"
                : "border-[var(--rs-line)] bg-[var(--rs-panel)] hover:border-[var(--rs-line-strong)] hover:bg-[var(--rs-raised)]"
            }`}
          >
            {isActive && <span className="absolute inset-x-0 top-0 h-0.5 bg-[var(--rs-gold)]" aria-hidden />}
            <span className="flex w-full items-center gap-2 text-[12px] leading-none">
              <span className={isToday ? "font-medium text-emerald-300" : "text-[var(--rs-muted)]"}>
                {isToday ? "Today" : raidWeekday(t.meta.date)}, {raidShortDate(t.meta.date)}
              </span>
              <span className="ml-auto"><SizeBadge size={t.meta.size} active={isActive} /></span>
            </span>
            <span className={`max-w-[13rem] truncate text-[14px] font-semibold leading-tight ${isActive ? "text-[var(--rs-text)]" : "text-[var(--rs-text)]/85"}`}>
              {raidDisplayTitle(t.meta)}
            </span>
            <span className="text-[11.5px] leading-none tabular-nums text-[var(--rs-faint)]">
              {t.count ? `${t.count} raiders` : "No roster yet"}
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
    <div className="rs-panel px-6 py-14 text-center">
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
    <div className="rs-panel px-6 py-14 text-center">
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

type NewRaid = { meta: RaidMeta; parsed: ParsedImport | null };

/** Size a team needs: up to 4 groups is a 20-man, more is a 40-man. */
function sizeForGroups(n: number): RaidSize {
  return n > 4 ? 40 : 20;
}

/** The team whose name the raid's title mentions, else the first. */
function teamForTitle(teams: ImportTeam[], title: string): number {
  const t = title.toLowerCase();
  const i = teams.findIndex(x => t.includes(x.name.toLowerCase()));
  return i >= 0 ? i : 0;
}

type RaidModalProps =
  | { mode: "create"; today: string; onClose: () => void; onCreate: (items: NewRaid[]) => Promise<void> }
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
  const [splitTeams, setSplitTeams] = useState(true);
  const [teamIdx, setTeamIdx] = useState<number | null>(null);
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

  // A comp split into teams by Raid-Helper dividers (Red Team / Blue
  // Team): one stand-alone import per team.
  const teams = parsed.ok?.teams ?? null;
  const teamImports = useMemo(
    () => (parsed.ok && teams ? teams.map(t => importForTeam(parsed.ok!, t)) : null),
    [parsed.ok, teams],
  );
  const splitting = mode === "create" && !!teamImports && splitTeams;
  // Re-import into one raid: which team goes in (defaults to the team
  // the raid is named after).
  const pickedTeam = teams ? (teamIdx ?? teamForTitle(teams, initial?.title ?? "")) : 0;
  const importParsed = mode === "import" && teamImports ? teamImports[Math.min(pickedTeam, teamImports.length - 1)] : parsed.ok;

  // A fresh paste suggests the size (from its group count) and title —
  // unless the admin already chose their own.
  useEffect(() => {
    if (mode !== "create" || !parsed.ok) return;
    const suggested: RaidSize = teams && splitTeams
      ? sizeForGroups(Math.max(...teams.map(t => t.groups.length)))
      : sizeForGroups(parsed.ok.groupCount);
    if (!sizeTouched) {
      setSize(suggested);
      if (!dateTouched) setDate(defaultRaidDate(suggested, today));
    }
    const t = usefulImportTitle(parsed.ok.raidTitle);
    if (!titleTouched && t) setTitle(t);
  }, [parsed.ok, teams, splitTeams, mode, sizeTouched, titleTouched, dateTouched, today]);

  const effectiveSize = mode === "import" ? initial!.size : size;
  const groupCount = groupCountFor(effectiveSize);
  const outsideGroups = splitting ? 0 : importParsed ? importParsed.members.filter(m => m.group > groupCount).length : 0;
  const shrinkingDrops = mode === "edit"
    ? props.memberGroups.filter(g => g > groupCount).length
    : 0;
  const dateOk = isRaidDate(date);
  const canSubmit =
    mode === "import" ? !!importParsed
    : mode === "edit" ? dateOk
    : dateOk && !parsed.error;

  async function submit() {
    if (!canSubmit || busy) return;
    const meta: RaidMeta = { ...initial, title: title.trim().slice(0, 80), date, size };
    if (props.mode === "import") { props.onImport(importParsed!); return; }
    if (props.mode === "edit") { props.onSave(meta); return; }
    const items: NewRaid[] = splitting
      ? teamImports!.map((p, i) => ({
          meta: { title: p.raidTitle ?? `Team ${i + 1}`, date, size: sizeForGroups(p.groupCount), seq: i },
          parsed: p,
        }))
      : [{ meta, parsed: parsed.ok }];
    setBusy(true);
    try {
      await props.onCreate(items);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't create the raid.");
      setBusy(false);
    }
  }

  const heading = mode === "create" ? "New raid" : mode === "edit" ? "Edit raid details" : "Import Raid-Helper comp";
  const submitLabel =
    mode === "create" ? (
      busy ? "Creating…"
      : splitting ? `Create ${teamImports!.length} raids · ${parsed.ok!.members.length} raiders`
      : parsed.ok ? `Create raid · ${parsed.ok.members.length} raiders`
      : "Create raid")
    : mode === "edit" ? "Save details"
    : importParsed ? `Import ${importParsed.members.length} raiders` : "Import";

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
              <div className={`grid grid-cols-1 gap-3 items-end ${splitting ? "sm:grid-cols-[auto]" : "sm:grid-cols-[auto_1fr_auto]"}`}>
                {!splitting && (<>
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
                </>)}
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
                {parsed.ok && teamImports && teams && mode === "create" && (
                  <TeamSplitChoice
                    teams={teams}
                    imports={teamImports}
                    split={splitTeams}
                    onSplit={setSplitTeams}
                  />
                )}
                {parsed.ok && teamImports && teams && mode === "import" && (
                  <TeamPicker
                    teams={teams}
                    imports={teamImports}
                    picked={pickedTeam}
                    onPick={setTeamIdx}
                  />
                )}
                {splitting
                  ? teamImports!.map((p, i) => (
                      <div key={i} className="space-y-2">
                        <div className="text-sm font-semibold text-neutral-200">{teams![i].name}</div>
                        <ImportPreview parsed={p} groupCount={p.groupCount} />
                      </div>
                    ))
                  : importParsed && <ImportPreview parsed={importParsed} groupCount={groupCount} />}
                {outsideGroups > 0 && (
                  <p className="text-[11px] text-amber-300/90">
                    {outsideGroups} raider{outsideGroups === 1 ? " is" : "s are"} in groups {groupCount + 1}-8 — a {effectiveSize}-man has {groupCount} groups, so they&rsquo;ll be on the roster but ungrouped.
                    {mode === "create" && " Switch to 40-man if this is a 40-man comp."}
                  </p>
                )}
                {mode === "import" && props.existingCount > 0 && importParsed && (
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

/** "This comp has 2 teams" — one raid per team, or keep it as one. */
function TeamSplitChoice({
  teams,
  imports,
  split,
  onSplit,
}: {
  teams: ImportTeam[];
  imports: ParsedImport[];
  split: boolean;
  onSplit: (v: boolean) => void;
}) {
  return (
    <div className="rounded-lg border border-white/10 bg-white/[0.03] p-3 text-sm">
      <div className="text-neutral-200">
        This comp is split into {teams.length} teams:{" "}
        {teams.map((t, i) => (
          <span key={t.name}>
            {i > 0 && (i === teams.length - 1 ? " and " : ", ")}
            <span className="font-semibold">{t.name}</span>{" "}
            <span className="text-neutral-500">({imports[i].members.length} raiders)</span>
          </span>
        ))}
        .
      </div>
      <div className="mt-2 inline-flex rounded-lg border border-white/10 bg-black/30 p-0.5 gap-0.5">
        {[true, false].map(v => (
          <button
            key={String(v)}
            type="button"
            onClick={() => onSplit(v)}
            className={`rounded-md px-3 py-1 text-xs font-semibold transition ${
              split === v ? "bg-white/10 text-white" : "text-neutral-400 hover:text-neutral-100"
            }`}
          >
            {v ? `Create ${teams.length} raids, one per team` : "Keep as one raid"}
          </button>
        ))}
      </div>
      {split && (
        <p className="mt-2 text-[11px] text-neutral-500">
          Each team gets its own tab on this date, named after the team.
        </p>
      )}
    </div>
  );
}

/** Re-importing a split comp into one raid: pick the team. */
function TeamPicker({
  teams,
  imports,
  picked,
  onPick,
}: {
  teams: ImportTeam[];
  imports: ParsedImport[];
  picked: number;
  onPick: (i: number) => void;
}) {
  return (
    <div className="rounded-lg border border-white/10 bg-white/[0.03] p-3 text-sm">
      <div className="text-neutral-200">This comp has {teams.length} teams. Import which one into this raid?</div>
      <div className="mt-2 inline-flex flex-wrap rounded-lg border border-white/10 bg-black/30 p-0.5 gap-0.5">
        {teams.map((t, i) => (
          <button
            key={t.name}
            type="button"
            onClick={() => onPick(i)}
            className={`rounded-md px-3 py-1 text-xs font-semibold transition ${
              picked === i ? "bg-white/10 text-white" : "text-neutral-400 hover:text-neutral-100"
            }`}
          >
            {t.name} <span className="font-normal text-neutral-500">({imports[i].members.length})</span>
          </button>
        ))}
      </div>
    </div>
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
