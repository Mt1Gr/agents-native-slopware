export type Run = (cwd: string, argv: string[], timeout?: number) => Promise<string>;
export type Repo = { root: string; common: string; prefix: string; key: string };
export type Tree = { root: string; branch: string; dirty: boolean };
export type Checkout = { root: string; branch: string; trunk: string; commit: string };
export type Inventory = {
  needsName?: boolean;
  repositories: Array<
    Checkout & { machine: string; folder: string; setup: string; expired: boolean; recreated?: boolean; error?: string }
  >;
  errors: string[];
};
