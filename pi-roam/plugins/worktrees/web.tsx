import { Button, Heading, IconButton } from "@earendil-works/elanor-react";
import {
  BACKGROUND_CONTEXT,
  defineFacet,
  type FolderPath,
  mayMake,
  Pi,
  PI_WORKSPACE,
  sessionOf,
  type WorkspaceId,
  withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { type LocationChoice, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
  CheckIcon,
  CloseIcon,
  Components,
  componentOf,
  ErrorLine,
  FolderIcon,
  KeyboardArrowDownIcon,
  PickRow,
  PiMark,
  PiSettings,
  RowList,
  SwitchRow,
  useCommand,
  useHeld,
  useLinks,
  useMe,
  useRolePlaces,
  useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { StartComposer, type StartComposerProps } from "@earendil-works/pi-roam/v1/web/coding";
import { CommandItem, useCommandMenuQuery, useOpenCommandMenu } from "@earendil-works/pi-roam/v1/web/commands";
import { firstOffered, ModelCommands, ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import {
  FirstLogin,
  LocationCommand,
  LocationPage,
  LocationPicker,
  MakeDefaultCommand,
  useNearestDefaults,
} from "@earendil-works/pi-roam/v1/web/sessions";
import { ShareParts, type SharePartProps } from "@earendil-works/pi-roam/v1/web/things";
import { AttachDrop, Composer, type ComposerHandle, TranscriptColumn } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useRef, useState } from "react";
import { Worktrees, WorktreeSettings } from "./contract.ts";
import { projectMode, registerPicker, type Row, WorktreePicker } from "./picker.tsx";
import { worktrees } from "./plugin.ts";
import styles from "./start.module.css";

export default defineFacet((_host, self) => {
  registerPicker(self);
  self.contribute(PiSettings, [
    {
      slot: "this-pi",
      part: worktrees.id("defaults"),
      order: 20,
      component: () => <SettingsRows workspace={PI_WORKSPACE} />,
    },
  ]);
  self.contribute(ShareParts, [
    { slot: "share", part: worktrees.id("project"), order: 10, component: ProjectSettings },
  ]);
  self.contribute(Components, [
    componentOf(StartComposer, (props) => <Start key={props.place} {...props} />, { replaces: true }),
  ]);
});

function Projects({ pick, folder }: { pick: (workspace: WorkspaceId) => void; folder: React.ReactNode }) {
  const places = useRolePlaces(PI_WORKSPACE, { makes: SessionWorkspace });
  const query = useCommandMenuQuery().toLowerCase();
  if (places.kind !== "ready") return null;
  return (
    <>
      {places.rows.map((row) => {
        const name = row.kind === Pi.name ? "No project" : row.name;
        if (!name.toLowerCase().includes(query)) return null;
        return (
          <CommandItem
            key={row.workspace}
            icon={FolderIcon}
            title={name}
            hint={row.path
              .slice(1, -1)
              .map((p) => p.name)
              .join(" › ")}
            onPick={() => pick(row.workspace)}
          />
        );
      })}
      {"choose a folder".includes(query) && (
        <CommandItem title="Choose a folder…" icon={FolderIcon} onPick={() => ({ page: folder })} />
      )}
    </>
  );
}

const modes = {
  auto: "Use worktrees in Git folders",
  enabled: "Require a Git folder",
  disabled: "Always use the selected folder",
};
type Mode = keyof typeof modes;
const options = (Object.keys(modes) as Mode[]).map((value) => ({
  value,
  label: value[0].toUpperCase() + value.slice(1),
}));
const days = Array.from({ length: 30 }, (_, i) => ({ value: String(i + 1), label: i ? `${i + 1} days` : "1 day" }));

function ProjectSettings({ workspace, thing }: SharePartProps) {
  const me = useMe();
  const held = useWorkspace(workspace, ["info"]);
  if (thing || me?.kind !== "person" || !me.owner || held.kind !== "ready" || held.held.data.info.kind !== Project.name)
    return null;
  return (
    <RowList>
      <SettingsRows key={workspace} workspace={workspace} />
    </RowList>
  );
}

function SettingsRows({ workspace }: { workspace: WorkspaceId }) {
  const remote = useHeld(WorktreeSettings, { workspace }, empty);
  const api = remote.kind === "ready" ? remote.held.plain : undefined;
  const [value, setValue] = useState<{ mode: string; defaults: { days: number; setup: boolean } }>();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (!api) return;
    const controller = new AbortController();
    const { signal } = controller;
    void api.read({}, withAbortSignal(signal, BACKGROUND_CONTEXT)).then(
      (result) => {
        if (!signal.aborted) setValue(result);
      },
      (reason) => {
        if (!signal.aborted) setError(String(reason));
      },
    );
    return () => controller.abort();
  }, [api]);
  if (!api || !value) return <ErrorLine text={remote.kind === "failed" ? remote.error : error} />;
  const save = async (write: Promise<unknown>) => {
    setPending(true);
    setError(undefined);
    try {
      await write;
      setValue(await api.read({}, BACKGROUND_CONTEXT));
    } catch (reason) {
      setError(String(reason));
    } finally {
      setPending(false);
    }
  };
  return (
    <>
      {workspace ? (
        <PickRow
          label="Worktrees"
          description={`${modes[value.mode as Mode]}. Applies to everyone in this project.`}
          presentation="dropdown"
          pending={pending}
          options={options}
          value={value.mode}
          onPick={(mode) => void save(api.setMode({ mode }, BACKGROUND_CONTEXT))}
        />
      ) : (
        <>
          <SwitchRow
            label="Worktree setup"
            description="Run repository setup scripts automatically when creating worktrees. Only use with trusted repositories."
            checked={value.defaults.setup}
            disabled={pending}
            onChange={(setup) => void save(api.setSetup({ setup }, BACKGROUND_CONTEXT))}
          />
          <PickRow
            label="Worktree cleanup"
            description="Delete managed worktrees and local branches after this period without code changes. Uncommitted edits and unpushed commits will be lost."
            options={days}
            value={String(value.defaults.days)}
            onPick={pending ? undefined : (n) => void save(api.setDays({ days: Number(n) }, BACKGROUND_CONTEXT))}
          />
        </>
      )}
      <ErrorLine text={error} />
    </>
  );
}

function Modes({ value, change }: { value: Mode; change: (mode: Mode) => void }) {
  const query = useCommandMenuQuery().toLowerCase();
  return (
    <>
      {options
        .filter((option) => option.value.includes(query))
        .map(({ value: mode, label }) => (
          <CommandItem
            key={mode}
            title={label}
            hint={modes[mode]}
            icon={value === mode ? CheckIcon : undefined}
            onPick={() => change(mode)}
          />
        ))}
    </>
  );
}

type Choice = {
  kind: "git" | "ready" | "plain" | "offline" | "unborn" | "failed" | "pending" | "required";
  root?: string;
  folder?: string;
  label?: string;
  message?: string;
};
type Selection = Choice & { key: string };
const makes = ["info", "makes"] as const;
const empty = [] as const;

function Start({ place, onStarted }: StartComposerProps) {
  const [where, setWhere] = useState(place);
  const [picked, setPicked] = useState<LocationChoice>();
  const [model, setModel] = useState<ModelChoice | null>();
  const [login, setLogin] = useState(false);
  const [selection, setSelection] = useState<Selection>();
  const [preference, setPreference] = useState<{ key: string; mode: Mode }>();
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
  const shown = model === undefined ? (defaults?.model ?? firstOffered(models)) : model;
  const choice = picked ?? defaults?.location ?? null;
  const base = choice?.kind === "folder" ? choice.location : undefined;
  const cwd = base?.folder ?? "";
  const key = JSON.stringify([where, base?.machine, cwd]);
  const allowed = held.kind === "ready" && !!held.held.can.make && mayMake(held.held.data.makes, SessionWorkspace);
  const remote = useHeld(
    Worktrees,
    allowed && base && nearest.kind === "ready" ? { workspace: where, machine: base.machine } : undefined,
    empty,
  );
  const api = remote.kind === "ready" ? remote.held.plain : undefined;
  const selected = selection?.key === key ? selection : undefined;
  const request = useCallback(
    async (action: string, paths: string[] = [], name = "", signal?: AbortSignal) => {
      if (!api) throw Error("Worktrees unavailable");
      const result = await api.request(
        { action, cwd, paths, name, task: "" },
        signal ? withAbortSignal(signal, BACKGROUND_CONTEXT) : BACKGROUND_CONTEXT,
      );
      return JSON.parse(result.json) as Choice & { rows: Row[]; mode: Mode; canSet: boolean };
    },
    [api, cwd],
  );
  const select = useCallback(
    async (root: string) => {
      loading.current?.abort();
      if (root === "new") {
        setSelection({ key, kind: "git" });
        return;
      }
      if (root === "current") {
        setSelection({ key, kind: "ready", folder: cwd, label: "Current folder" });
        return;
      }
      const controller = new AbortController();
      loading.current = controller;
      setSelection({ key, kind: "pending" });
      const action = root === "prepare" || root === "local" ? root : "select";
      try {
        const result = await request(action, [root], "", controller.signal);
        if (controller.signal.aborted) return;
        if (result.kind === "plain")
          setSelection({ key, kind: "failed", message: "Worktree unavailable. Check the selected folder." });
        else setSelection({ ...result, key });
        if (result.kind === "ready") return result;
      } catch (error) {
        if (!controller.signal.aborted) setSelection({ key, kind: "failed", message: String(error) });
      }
    },
    [key, request, cwd],
  );
  const detect = useCallback(
    (mode?: Mode) => {
      loading.current?.abort();
      const controller = new AbortController();
      loading.current = controller;
      setSelection(undefined);
      const { signal } = controller;
      void (async () => {
        if (mode) await request("mode", [], mode, signal);
        if (signal.aborted) return;
        const result = await request("probe", [], "", signal);
        if (signal.aborted) return;
        setPreference(result.canSet ? { key, mode: result.mode } : undefined);
        if (result.kind === "git") setSelection({ key, kind: "git" });
        else if (result.mode === "enabled")
          setSelection({ key, kind: "required", message: "Choose a Git folder or change the project worktree mode." });
        else setSelection({ key, kind: "plain" });
      })().catch((error) => {
        if (!signal.aborted) setSelection({ key, kind: "required", message: String(error) });
      });
    },
    [key, request],
  );
  useEffect(() => {
    if (api && cwd) detect();
    return () => loading.current?.abort();
  }, [api, cwd, detect]);
  useCommand(
    projectMode,
    api && preference?.key === key
      ? () => ({
          page: (
            <Modes
              value={preference.mode}
              change={(mode) => {
                if (mode !== preference.mode) detect(mode);
              }}
            />
          ),
        })
      : undefined,
  );
  const folder = base && selected?.folder ? { ...base, folder: selected.folder as FolderPath } : base;
  const ready =
    !base || (api && (selected?.kind === "git" || selected?.kind === "ready" || selected?.kind === "plain"));
  const refresh = async () =>
    setRows((await request("rows")).rows.filter((row) => selected?.label || row.root !== selected?.root));
  const info = held.kind === "ready" ? held.held.data.info : undefined;
  const project = info && info.kind !== Pi.name;
  const pick = (workspace: WorkspaceId, location?: LocationChoice) => {
    setPicked(location);
    setWhere(workspace);
  };
  const places = useRolePlaces(PI_WORKSPACE, { makes: SessionWorkspace });
  const root = places.kind === "ready" ? (places.rows.find((row) => row.kind === Pi.name)?.workspace ?? place) : place;
  return (
    <AttachDrop to={composer}>
      <TranscriptColumn>
        <div className={styles.start} data-coding-start-composer={place}>
          <ModelCommands models={models} onChange={setModel} value={shown ?? null} />
          <MakeDefaultCommand models={models} value={shown} workspace={where} />
          <PiMark size={52} />
          <Heading level={2}>What do you want to do?</Heading>
          <div className={styles.places} data-coding-start-places="">
            <LocationCommand kind="start" workspace={where} value={choice} onChange={setPicked} />
            <span className={styles.part}>
              Work {project ? "on" : base ? "in" : ""}
              <Button
                hierarchy="tertiary"
                density="compact"
                data-coding-where={where}
                className={styles.project}
                iconStart={project ? <FolderIcon /> : undefined}
                iconEnd={<KeyboardArrowDownIcon />}
                onClick={() =>
                  open?.({
                    title: "Change project",
                    page: (
                      <Projects
                        pick={pick}
                        folder={
                          <LocationPage workspace={root} value={choice} onChange={(value) => pick(root, value)} />
                        }
                      />
                    ),
                  })
                }
              >
                {project ? info.name : base ? cwd : "without a project"}
              </Button>
            </span>
            <span className={styles.part}>
              {base && api && selected && selected.kind !== "plain" && selected.kind !== "required" ? (
                <WorktreePicker
                  cwd={cwd}
                  label={selected.label ?? "New worktree"}
                  rows={rows}
                  refresh={refresh}
                  select={select}
                  manage={async (action, row, name) => {
                    const result = await request(action, [row.root, row.branch], name);
                    if (selected?.root === row.root)
                      setSelection(
                        action === "remove"
                          ? { key, kind: "failed", message: "Worktree removed" }
                          : { ...selected, label: result.label },
                      );
                    await refresh();
                  }}
                />
              ) : project && !picked ? (
                <Button
                  hierarchy="tertiary"
                  density="compact"
                  onClick={() =>
                    open?.({
                      title: "Change folder",
                      page: <LocationPage workspace={where} value={choice} onChange={setPicked} />,
                    })
                  }
                >
                  Change folder
                </Button>
              ) : (
                project && (
                  <LocationPicker takes="choice" look="phrase" workspace={where} value={choice} onChange={setPicked} />
                )
              )}
              {(project || picked) && (
                <IconButton
                  density="compact"
                  hierarchy="tertiary"
                  aria-label="Start over with no project"
                  onClick={() => pick(root)}
                >
                  <CloseIcon />
                </IconButton>
              )}
            </span>
          </div>
          {login && !shown && <FirstLogin workspace={where} />}
          <div className={styles.field}>
            <Composer
              ref={composer}
              draft={`start/${place}`}
              where={{ workspace: where }}
              location={folder ?? null}
              header={
                base && !ready && (selected || remote.kind === "failed" || remote.kind === "unavailable") ? (
                  <output className={styles.status}>
                    {selected?.message ??
                      (remote.kind === "failed" || remote.kind === "unavailable"
                        ? "Machine unavailable"
                        : "Preparing worktree…")}
                    {selected?.kind === "pending" ? (
                      <Button
                        hierarchy="tertiary"
                        onClick={() => {
                          loading.current?.abort();
                          setSelection({ key, kind: "failed", message: "Worktree creation canceled" });
                        }}
                      >
                        Cancel
                      </Button>
                    ) : (
                      api && (
                        <Button
                          hierarchy="tertiary"
                          onClick={() => (selected && selected.kind !== "required" ? select("prepare") : detect())}
                        >
                          Retry
                        </Button>
                      )
                    )}
                    {selected?.kind === "offline" && (
                      <Button hierarchy="tertiary" onClick={() => select("local")}>
                        Use local base
                      </Button>
                    )}
                    {selected?.kind === "unborn" && (
                      <Button hierarchy="tertiary" onClick={() => select("current")}>
                        Use current folder
                      </Button>
                    )}
                  </output>
                ) : null
              }
              footer={
                <ModelPicker addProvidersAt={where} models={models} onChange={setModel} value={shown} variant="ghost" />
              }
              send={async (_, _how, ctx, handOver) => {
                if (selected?.kind === "unborn" || selected?.kind === "failed")
                  throw Error("Message not sent. No worktree was selected.");
                if (
                  !ready ||
                  nearest.kind !== "ready" ||
                  !allowed ||
                  held.kind !== "ready" ||
                  !held.held.can.make ||
                  sending.current
                )
                  throw Error("Wait for the selected workspace to be ready.");
                if (!shown) {
                  setLogin(true);
                  throw Error("Choose a model first.");
                }
                sending.current = true;
                try {
                  const target = selected?.kind === "git" ? await select("prepare") : selected;
                  if (selected?.kind === "git" && !target?.folder)
                    throw Error("Message not sent. No worktree was selected.");
                  if (target?.root) {
                    const signal = loading.current?.signal;
                    const checked = await request("select", [target.root], "", signal);
                    if (checked.folder !== target.folder || signal?.aborted) throw Error("Select the worktree again.");
                  }
                  const location = base && target?.folder ? { ...base, folder: target.folder as FolderPath } : base;
                  const { workspace } = await held.held.can.make.makeWorkspace(
                    {
                      kind: SessionWorkspace.name,
                      name: "New session",
                      input: {
                        model: shown,
                        ...(defaults?.shared === false ? { shared: false } : {}),
                        nameFromFirstMessage: true,
                        ...(location ? { location: { kind: "folder", location } } : picked ? { location: picked } : {}),
                      },
                    },
                    ctx,
                  );
                  const session = sessionOf(workspace);
                  handOver?.(session);
                  if (onStarted) onStarted(session);
                  else links.open({ kind: "workspace", workspace });
                } catch (error) {
                  sending.current = false;
                  throw error;
                }
              }}
            />
          </div>
        </div>
      </TranscriptColumn>
    </AttachDrop>
  );
}
