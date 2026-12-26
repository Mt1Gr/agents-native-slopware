import { Button, Heading, IconButton } from "@earendil-works/elanor-react";
import { BACKGROUND_CONTEXT, defineFacet, type FolderPath, mayMake, Pi, PI_WORKSPACE, sessionOf, type WorkspaceId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { type LocationChoice, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { CloseIcon, Components, componentOf, FolderIcon, KeyboardArrowDownIcon, PiMark, useHeld, useLinks, useRolePlaces, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { StartComposer, type StartComposerProps } from "@earendil-works/pi-roam/v1/web/coding";
import { CommandItem, useCommandMenuQuery, useOpenCommandMenu } from "@earendil-works/pi-roam/v1/web/commands";
import { firstOffered, ModelCommands, ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { FirstLogin, LocationCommand, LocationPage, LocationPicker, MakeDefaultCommand, useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { AttachDrop, Composer, type ComposerHandle, TranscriptColumn } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useRef, useState } from "react";
import { Worktrees } from "./contract.ts";
import { registerPicker, type Row, WorktreePicker } from "./picker.tsx";
import styles from "./start.module.css";

export default defineFacet((_host, self) => {
  registerPicker(self);
  self.contribute(Components, [componentOf(StartComposer, props => <Start key={props.place} {...props} />, { replaces: true })]);
});

function Projects({ pick, folder }: { pick: (workspace: WorkspaceId) => void; folder: React.ReactNode }) {
  const places = useRolePlaces(PI_WORKSPACE, { makes: SessionWorkspace });
  const query = useCommandMenuQuery().toLowerCase();
  if (places.kind !== "ready") return null;
  return <>{places.rows.map(row => {
    const name = row.kind === Pi.name ? "No project" : row.name;
    if (!name.toLowerCase().includes(query)) return null;
    return <CommandItem key={row.workspace} icon={FolderIcon} title={name} hint={row.path.slice(1, -1).map(p => p.name).join(" › ")} onPick={() => pick(row.workspace)} />;
  })}{"choose a folder".includes(query) && <CommandItem title="Choose a folder…" icon={FolderIcon} onPick={() => ({ page: folder })} />}</>;
}

type Choice = { kind: "ready" | "plain" | "offline" | "failed" | "pending"; root?: string; folder?: string; label?: string; message?: string };
type Selection = Choice & { key: string };
const makes = ["info", "makes"] as const;
const empty = [] as const;

function Start({ place, onStarted }: StartComposerProps) {
  const [where, setWhere] = useState(place);
  const [picked, setPicked] = useState<LocationChoice>();
  const [model, setModel] = useState<ModelChoice | null>();
  const [login, setLogin] = useState(false);
  const [selection, setSelection] = useState<Selection>();
  const [rows, setRows] = useState<Row[]>([]);
  const composer = useRef<ComposerHandle>(null);
  const loading = useRef<AbortController | undefined>(undefined);
  const sending = useRef(false);
  const links = useLinks();
  const open = useOpenCommandMenu();
  const held = useWorkspace(where, makes);
  const nearest = useNearestDefaults(where);
  const offered = useSessionModels(where, "new");
  const models = offered.kind === "ready" ? offered.rows : undefined;
  const defaults = nearest.kind === "ready" ? nearest.defaults : undefined;
  const shown = model === undefined ? defaults?.model ?? firstOffered(models) : model;
  const choice = picked ?? defaults?.location ?? null;
  const base = choice?.kind === "folder" ? choice.location : undefined;
  const cwd = base?.folder ?? "";
  const key = JSON.stringify([where, base?.machine, cwd]);
  const allowed = held.kind === "ready" && !!held.held.can.make && mayMake(held.held.data.makes, SessionWorkspace);
  const remote = useHeld(Worktrees, allowed && base && nearest.kind === "ready" ? { workspace: where, machine: base.machine } : undefined, empty);
  const api = remote.kind === "ready" ? remote.held.plain : undefined;
  const selected = selection?.key === key ? selection : undefined;
  const request = useCallback(async (action: string, paths: string[] = [], name = "", signal?: AbortSignal) => {
    if (!api) throw Error("Worktrees unavailable");
    const result = await api.request({ action, cwd, paths, name, task: "" }, signal ? withAbortSignal(signal, BACKGROUND_CONTEXT) : BACKGROUND_CONTEXT);
    return JSON.parse(result.json) as Choice & { rows: Row[] };
  }, [api, cwd]);
  const select = useCallback((root: string) => {
    loading.current?.abort();
    if (root === "current") {
      setSelection({ key, kind: "ready", folder: cwd, label: "Current folder" });
      return;
    }
    const controller = new AbortController();
    loading.current = controller;
    setSelection({ key, kind: "pending" });
    const action = root === "new" ? "prepare" : root === "local" ? "local" : "select";
    void request(action, [root], "", controller.signal).then(result => {
      if (!controller.signal.aborted) setSelection({ ...result, key });
    }, error => {
      if (!controller.signal.aborted) setSelection({ key, kind: "failed", message: String(error) });
    });
  }, [key, request, cwd]);
  useEffect(() => {
    if (api && cwd) select("new");
    return () => loading.current?.abort();
  }, [api, cwd, select]);
  const folder = base && selected?.folder ? { ...base, folder: selected.folder as FolderPath } : base;
  const ready = !base || (api && (selected?.kind === "ready" || selected?.kind === "plain"));
  const refresh = async () => setRows((await request("rows")).rows.filter(row => selected?.label || row.root !== selected?.root));
  const info = held.kind === "ready" ? held.held.data.info : undefined;
  const project = info && info.kind !== Pi.name;
  const pick = (workspace: WorkspaceId, location?: LocationChoice) => {
    setPicked(location);
    setWhere(workspace);
  };
  const places = useRolePlaces(PI_WORKSPACE, { makes: SessionWorkspace });
  const root = places.kind === "ready" ? places.rows.find(row => row.kind === Pi.name)?.workspace ?? place : place;
  return <AttachDrop to={composer}><TranscriptColumn><div className={styles.start} data-coding-start-composer={place}>
    <ModelCommands models={models} onChange={setModel} value={shown ?? null} />
    <MakeDefaultCommand models={models} value={shown} workspace={where} />
    <PiMark size={52} /><Heading level={2}>What do you want to do?</Heading>
    <div className={styles.places} data-coding-start-places="">
      <LocationCommand kind="start" workspace={where} value={choice} onChange={setPicked} />
      <span className={styles.part}>Work {project ? "on" : base ? "in" : ""}
        <Button hierarchy="tertiary" density="compact" data-coding-where={where} className={styles.project} iconStart={project ? <FolderIcon /> : undefined} iconEnd={<KeyboardArrowDownIcon />}
          onClick={() => open?.({ title: "Change project", page: <Projects pick={pick} folder={<LocationPage workspace={root} value={choice} onChange={value => pick(root, value)} />} /> })}>
          {project ? info.name : base ? cwd : "without a project"}
        </Button>
      </span>
      <span className={styles.part}>
        {base && api && selected?.kind !== "plain" ? <WorktreePicker cwd={cwd} label={selected?.label ?? "New worktree"} rows={rows} refresh={refresh} select={select}
          manage={async (action, row, name) => {
            const result = await request(action, [row.root, row.branch], name);
            if (selected?.root === row.root) setSelection(action === "remove" ? { key, kind: "failed", message: "Worktree removed" } : { ...selected, label: result.label });
            await refresh();
          }} /> : project && !picked ? <Button hierarchy="tertiary" density="compact" onClick={() => open?.({ title: "Change folder", page: <LocationPage workspace={where} value={choice} onChange={setPicked} /> })}>Change folder</Button>
          : project && <LocationPicker takes="choice" look="phrase" workspace={where} value={choice} onChange={setPicked} />}
        {(project || picked) && <IconButton density="compact" hierarchy="tertiary" aria-label="Start over with no project" onClick={() => pick(root)}><CloseIcon /></IconButton>}
      </span>
    </div>
    {login && !shown && <FirstLogin workspace={where} />}
    <div className={styles.field}><Composer ref={composer} draft={`start/${place}`} where={{ workspace: where }} location={folder ?? null}
      header={base && !ready ? <output className={styles.status}>
        {selected?.message ?? (remote.kind === "failed" || remote.kind === "unavailable" ? "Machine unavailable" : "Preparing worktree…")}
        {selected?.kind === "pending" ? <Button hierarchy="tertiary" onClick={() => { loading.current?.abort(); setSelection({ key, kind: "failed", message: "Worktree creation canceled" }); }}>Cancel</Button> : api && <Button hierarchy="tertiary" onClick={() => select("new")}>Retry</Button>}
        {selected?.kind === "offline" && <Button hierarchy="tertiary" onClick={() => select("local")}>Use local base</Button>}
      </output> : null}
      footer={<ModelPicker addProvidersAt={where} models={models} onChange={setModel} value={shown} variant="ghost" />}
      send={async (_, _how, ctx, handOver) => {
        if (!ready || nearest.kind !== "ready" || !allowed || held.kind !== "ready" || !held.held.can.make || sending.current) throw Error("Wait for the selected workspace to be ready.");
        if (!shown) { setLogin(true); throw Error("Choose a model first."); }
        sending.current = true;
        try {
          if (selected?.root) {
            const signal = loading.current?.signal;
            const checked = await request("select", [selected.root], "", signal);
            if (checked.folder !== folder?.folder || signal?.aborted) throw Error("Select the worktree again.");
          }
          const { workspace } = await held.held.can.make.makeWorkspace({ kind: SessionWorkspace.name, name: "New session", input: {
            model: shown, ...(defaults?.shared === false ? { shared: false } : {}), nameFromFirstMessage: true,
            ...(folder ? { location: { kind: "folder", location: folder } } : picked ? { location: picked } : {}),
          } }, ctx);
          const session = sessionOf(workspace);
          handOver?.(session);
          if (onStarted) onStarted(session);
          else links.open({ kind: "workspace", workspace });
        } catch (error) { sending.current = false; throw error; }
      }} /></div>
  </div></TranscriptColumn></AttachDrop>;
}
