function stored(key: string): Map<string, number> {
  try {
    const entries = Object.entries(JSON.parse(localStorage.getItem(key) ?? "{}"));
    return new Map(
      entries.filter(
        (pair): pair is [string, number] =>
          typeof pair[1] === "number" && Number.isSafeInteger(pair[1]) && pair[1] > 0,
      ),
    );
  } catch {
    return new Map();
  }
}

// A picker reopened immediately can run before this tab gets its write lock.
let writing: Promise<void> | undefined;

export async function counts(key: string) {
  await writing;
  return stored(key);
}

export function record(key: string, name: string) {
  const increment = () => {
    const usage = stored(key);
    usage.set(name, (usage.get(name) ?? 0) + 1);
    localStorage.setItem(key, JSON.stringify(Object.fromEntries(usage)));
  };
  try {
    if (navigator.locks) writing = navigator.locks.request(key, increment).catch(() => {});
    else increment();
  } catch {
    // Picking still works when the browser blocks storage.
  }
}
