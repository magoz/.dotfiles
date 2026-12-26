import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";

const MAX_ENTRIES = 200;

export type FolderContents =
  | { status: "listed"; markdown: string; summary: string }
  | { status: "unreadable"; markdown: string };

function compareEntries(a: Dirent, b: Dirent): number {
  return (
    Number(b.isDirectory()) - Number(a.isDirectory()) ||
    Number(a.name.startsWith(".")) - Number(b.name.startsWith(".")) ||
    a.name.localeCompare(b.name, undefined, { numeric: true })
  );
}

/** Shows a file name as it is: no line breaks, and no punctuation read as Markdown. */
function escapeName(name: string): string {
  return name.replace(/[\r\n]/g, " ").replace(/[!-/:-@[-`{-~]/g, "\\$&");
}

function entryLine(entry: Dirent): string {
  const icon = entry.isDirectory() ? "📁" : entry.isSymbolicLink() ? "🔗" : "📄";
  return `${icon} ${escapeName(entry.name)}`;
}

function count(amount: number, noun: string): string {
  return `${amount} ${noun}${amount === 1 ? "" : "s"}`;
}

/** Lists a folder's direct contents: folders first, hidden entries last in each group. */
export async function readFolderContents(path: string): Promise<FolderContents> {
  let entries: Dirent[];
  try {
    entries = await readdir(path, { withFileTypes: true });
  } catch {
    return { status: "unreadable", markdown: "*Can't read this folder*" };
  }

  if (entries.length === 0) return { status: "listed", markdown: "*Empty folder*", summary: "Empty" };

  entries.sort(compareEntries);
  const lines = entries.slice(0, MAX_ENTRIES).map(entryLine);
  if (entries.length > MAX_ENTRIES) lines.push(`… ${entries.length - MAX_ENTRIES} more`);

  const folders = entries.filter((entry) => entry.isDirectory()).length;
  return {
    status: "listed",
    markdown: lines.join("  \n"),
    summary: `${count(folders, "folder")}, ${count(entries.length - folders, "file")}`,
  };
}
