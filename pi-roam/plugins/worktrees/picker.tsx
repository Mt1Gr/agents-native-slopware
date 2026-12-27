import { Button, Heading, IconButton, Input, Search } from "@earendil-works/elanor-react";
import { type FacetSelf, Translations } from "@earendil-works/pi-roam/v1";
import {
  CheckIcon,
  CloseIcon,
  type Command,
  command,
  FolderIcon,
  MoreHorizIcon,
  PickerShell,
  useCommand,
  useNarrowViewport,
} from "@earendil-works/pi-roam/v1/web";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import styles from "./picker.module.css";
import { worktrees } from "./plugin.ts";

export type Row = { root: string; branch: string; dirty: boolean; managed: boolean; busy: boolean; time: number };
type Props = {
  cwd: string;
  label: string;
  rows: readonly Row[];
  refresh: () => Promise<void>;
  select: (root: string) => void;
  manage: (action: "remove" | "rename", row: Row, name: string) => Promise<void>;
};

// Roam's host icon exports don't include the account tree. Keep copy installs self-contained.
function AccountTreeIcon() {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
    >
      <path d="M2.75 3.75h4v5h-4zM13.25 3.75h4v5h-4zM13.25 11.75h4v5h-4zM6.75 6.25h6.5M10 6.25v8h3.25" />
    </svg>
  );
}

const messages = worktrees.messages({ en: { open: "Worktrees", mode: "Project worktree mode" } });
const open: Command = { id: worktrees.id("open"), title: messages.message("open"), icon: AccountTreeIcon };
export const projectMode: Command = {
  id: worktrees.id("mode"),
  title: messages.message("mode"),
  icon: AccountTreeIcon,
};

export function registerPicker(self: FacetSelf) {
  self.contribute(Translations, messages.translations);
  command(self, open);
  command(self, projectMode);
}

export function WorktreePicker(props: Props) {
  const trigger = useRef<HTMLButtonElement>(null);
  useCommand(open, () => {
    // Let the command palette restore focus before the picker takes it.
    const palette = document.activeElement?.closest('[role="dialog"], dialog');
    function afterClose() {
      if (!trigger.current) return;
      if (palette?.isConnected && palette.contains(document.activeElement)) requestAnimationFrame(afterClose);
      else trigger.current.click();
    }
    requestAnimationFrame(() => requestAnimationFrame(afterClose));
  });
  const current = props.label === "Current folder";
  const title = `Worktrees · ${props.cwd.split(/[\\/]/).filter(Boolean).at(-1) || props.cwd}`;
  return (
    <PickerShell
      key={props.cwd}
      title={title}
      trigger={
        <Button
          ref={trigger}
          className={styles.trigger}
          hierarchy="tertiary"
          density="compact"
          aria-label={current ? `Current folder: ${props.cwd}` : props.label}
          iconStart={current ? <FolderIcon /> : <AccountTreeIcon />}
        >
          <span className={styles.name}>{current ? props.cwd : props.label}</span>
        </Button>
      }
    >
      {(close) => <Choices {...props} title={title} close={close} />}
    </PickerShell>
  );
}

function age(time: number) {
  const minutes = Math.max(0, Math.floor((Date.now() - time) / 60000));
  if (minutes < 60) return minutes ? `${minutes}m` : "now";
  return minutes < 1440 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 1440)}d`;
}

function navigate(event: KeyboardEvent<HTMLElement>) {
  if (event.nativeEvent.isComposing || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
  const picker = event.currentTarget.closest("[data-worktree-picker]");
  const buttons = Array.from(picker?.querySelectorAll<HTMLElement>("[data-choice]") ?? []);
  if (!buttons.length) return;
  event.preventDefault();
  const index = buttons.indexOf(event.currentTarget);
  const next = event.key === "ArrowDown" ? index + 1 : index <= 0 ? buttons.length - 1 : index - 1;
  buttons[next % buttons.length].focus();
}

type Step = { row: Row; page: "actions" | "share" | "rename" | "remove" };

function Choices({
  cwd,
  label,
  rows,
  refresh,
  select,
  manage,
  title,
  close,
}: Props & { title: string; close: () => void }) {
  const narrow = useNarrowViewport();
  const [query, setQuery] = useState("");
  const [step, setStep] = useState<Step>();
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(true);
  const search = useRef<HTMLInputElement>(null);
  const rename = useRef<HTMLInputElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const firstRefresh = useRef(refresh);
  useEffect(() => {
    void firstRefresh
      .current()
      .catch((reason) => setError(String(reason)))
      .finally(() => setPending(false));
  }, []);
  useEffect(() => {
    if (step?.page === "rename") rename.current?.select();
    else if (step) cancel.current?.focus();
    else if (!narrow) search.current?.focus();
  }, [step, narrow]);

  const filter = query.trim().toLowerCase();
  const found = rows.filter((row) => (row.branch || row.root).toLowerCase().includes(filter));
  function pick(root: string) {
    select(root);
    close();
  }
  function choose(row: Row) {
    if (row.busy && label !== row.branch) setStep({ row, page: "share" });
    else pick(row.root);
  }
  async function apply(action: "remove" | "rename", row: Row) {
    setPending(true);
    setError("");
    try {
      await manage(action, row, action === "rename" ? name : row.dirty ? "dirty" : "");
      setStep(undefined);
      setQuery("");
    } catch (reason) {
      setError(String(reason));
    } finally {
      setPending(false);
    }
  }

  const valid = /^[a-z0-9]+(-[a-z0-9]+)*$/.test(name);
  const page = step?.page;
  return (
    <div className={styles.picker} data-worktree-picker="">
      {!narrow && (
        <div className={styles.row}>
          <Heading level={2}>{title}</Heading>
          <IconButton aria-label="Close" onClick={close}>
            <CloseIcon />
          </IconButton>
        </div>
      )}
      {error && (
        <div role="alert" className={styles.error}>
          {error}
        </div>
      )}
      {!step ? (
        <>
          <Search
            ref={search}
            aria-label="Search worktrees"
            placeholder="Search worktrees…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              navigate(event);
              if (
                event.key === "Enter" &&
                !event.nativeEvent.isComposing &&
                filter &&
                !pending &&
                !error &&
                found.length
              ) {
                event.preventDefault();
                choose(found[0]);
              }
            }}
          />
          {!filter &&
            ["New worktree", "Current folder"].map((text, index) => (
              <div className={styles.row} key={text}>
                <Button
                  data-choice=""
                  hierarchy="tertiary"
                  density="compact"
                  onKeyDown={navigate}
                  iconStart={index ? <FolderIcon /> : <AccountTreeIcon />}
                  onClick={() => pick(index ? "current" : "new")}
                >
                  {text}
                </Button>
                {index === 1 && (
                  <span className={styles.path} title={cwd}>
                    <bdi dir="ltr">{cwd}</bdi>
                  </span>
                )}
                {label === text && <CheckIcon />}
              </div>
            ))}
          <div className={styles.divider}>Existing worktrees</div>
          {pending ? (
            <output>Loading…</output>
          ) : (
            !error &&
            (found.length ? (
              found.map((row) => (
                <div key={row.root} className={styles.row}>
                  <Button
                    data-choice=""
                    hierarchy="tertiary"
                    density="compact"
                    onKeyDown={navigate}
                    onClick={() => choose(row)}
                    iconStart={row.branch === label ? <CheckIcon /> : <AccountTreeIcon />}
                  >
                    <span className={styles.name}>{row.branch || row.root}</span>
                  </Button>
                  <span>{row.managed ? age(row.time) : "External"}</span>
                  <IconButton
                    aria-label={`Actions for ${row.branch || row.root}`}
                    onClick={() => setStep({ row, page: "actions" })}
                  >
                    <MoreHorizIcon />
                  </IconButton>
                </div>
              ))
            ) : (
              <output>{filter ? "No matching worktrees" : "No existing worktrees"}</output>
            ))
          )}
        </>
      ) : (
        <>
          <Heading level={3}>
            {page === "share"
              ? "Share this worktree?"
              : page === "rename"
                ? "Rename worktree"
                : page === "remove"
                  ? "Remove worktree?"
                  : "Worktree actions"}
          </Heading>
          <span>{step.row.branch || step.row.root}</span>
          {page === "share" && (
            <span>Another session is using this worktree. Both sessions will edit the same files.</span>
          )}
          {page === "remove" && (
            <>
              <span>
                This deletes {step.row.root}
                {step.row.managed ? " and its branch" : ""}.
              </span>
              {step.row.dirty && <strong className={styles.error}>Uncommitted changes will be lost.</strong>}
            </>
          )}
          {page === "rename" && (
            <>
              <Input
                ref={rename}
                aria-label="Branch name"
                value={name}
                disabled={pending}
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing && valid && !pending) {
                    event.preventDefault();
                    void apply("rename", step.row);
                  }
                }}
              />
              <span className={styles.hint}>Use lowercase words separated by hyphens. The folder stays put.</span>
            </>
          )}
          <div className={styles.actions}>
            <Button
              ref={cancel}
              hierarchy="tertiary"
              disabled={pending}
              onClick={() => {
                setStep(undefined);
                setError("");
              }}
            >
              {page === "actions" ? "Back" : "Cancel"}
            </Button>
            {page === "actions" && (
              <>
                {step.row.managed && (
                  <Button
                    hierarchy="secondary"
                    onClick={() => {
                      setName(step.row.branch);
                      setStep({ ...step, page: "rename" });
                    }}
                  >
                    Rename
                  </Button>
                )}
                <Button hierarchy="secondary" semantic="negative" onClick={() => setStep({ ...step, page: "remove" })}>
                  Remove
                </Button>
              </>
            )}
            {page === "share" && <Button onClick={() => pick(step.row.root)}>Share</Button>}
            {page === "rename" && (
              <Button disabled={pending || !valid} onClick={() => apply("rename", step.row)}>
                Rename
              </Button>
            )}
            {page === "remove" && (
              <Button semantic="negative" disabled={pending} onClick={() => apply("remove", step.row)}>
                Remove
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
