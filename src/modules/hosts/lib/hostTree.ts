import type { SshHost } from "./types";

export type FolderNode = {
  /** Full `/` path, used as the stable key. */
  path: string;
  name: string;
  folders: FolderNode[];
  hosts: SshHost[];
  /** Hosts in this folder and every subfolder. */
  total: number;
};

export type HostTree = {
  folders: FolderNode[];
  /** Hosts with no folder. */
  hosts: SshHost[];
};

export function splitFolder(folder: string | null | undefined): string[] {
  return (folder ?? "")
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function normalizeFolder(folder: string | null | undefined): string {
  return splitFolder(folder).join("/");
}

const byName = (a: string, b: string) =>
  a.toLowerCase().localeCompare(b.toLowerCase());

export function buildHostTree(hosts: SshHost[]): HostTree {
  const root: HostTree = { folders: [], hosts: [] };
  const nodes = new Map<string, FolderNode>();

  const nodeFor = (segments: string[]): FolderNode => {
    const path = segments.join("/");
    const known = nodes.get(path);
    if (known) return known;
    const node: FolderNode = {
      path,
      name: segments[segments.length - 1],
      folders: [],
      hosts: [],
      total: 0,
    };
    nodes.set(path, node);
    if (segments.length === 1) root.folders.push(node);
    else nodeFor(segments.slice(0, -1)).folders.push(node);
    return node;
  };

  for (const host of hosts) {
    const segments = splitFolder(host.folder);
    if (segments.length === 0) {
      root.hosts.push(host);
      continue;
    }
    const node = nodeFor(segments);
    node.hosts.push(host);
    for (let i = 1; i <= segments.length; i++) {
      const ancestor = nodes.get(segments.slice(0, i).join("/"));
      if (ancestor) ancestor.total += 1;
    }
  }

  const sort = (list: FolderNode[]) => {
    list.sort((a, b) => byName(a.name, b.name));
    for (const n of list) {
      n.hosts.sort((a, b) => byName(a.alias, b.alias));
      sort(n.folders);
    }
  };
  sort(root.folders);
  root.hosts.sort((a, b) => byName(a.alias, b.alias));
  return root;
}

/** Every folder path in use, parents included, for the editor's suggestions. */
export function listFolders(hosts: SshHost[]): string[] {
  const out = new Set<string>();
  for (const h of hosts) {
    const segments = splitFolder(h.folder);
    for (let i = 1; i <= segments.length; i++) {
      out.add(segments.slice(0, i).join("/"));
    }
  }
  return [...out].sort(byName);
}
