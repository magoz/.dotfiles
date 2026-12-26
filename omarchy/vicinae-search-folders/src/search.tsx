import { homedir } from "node:os";
import { basename, dirname } from "node:path";
import {
  Action,
  ActionPanel,
  closeMainWindow,
  FileSearch,
  Icon,
  List,
  open,
  showToast,
  Toast,
} from "@vicinae/api";
import { useEffect, useState } from "react";
import { type FolderContents, readFolderContents } from "./contents";

const HOME = homedir();

function tildify(path: string): string {
  return path === HOME || path.startsWith(`${HOME}/`) ? `~${path.slice(HOME.length)}` : path;
}

function FolderDetail({ path, contents }: { path: string; contents: FolderContents | undefined }) {
  return (
    <List.Item.Detail
      markdown={contents?.markdown}
      metadata={
        <List.Item.Detail.Metadata>
          <List.Item.Detail.Metadata.Label title="Path" text={tildify(path)} />
          {contents?.status === "listed" && (
            <List.Item.Detail.Metadata.Label title="Contents" text={contents.summary} />
          )}
        </List.Item.Detail.Metadata>
      }
    />
  );
}

export default function SearchFolders() {
  const [query, setQuery] = useState("");
  const [folders, setFolders] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string>();
  const [preview, setPreview] = useState<{ path: string; contents: FolderContents }>();

  // New results select the first folder.
  const selected = folders.find((path) => path === selectedId) ?? folders[0];

  useEffect(() => {
    let stale = false;
    setIsLoading(true);

    FileSearch.search(query.trim(), { filters: { category: "Directory" } })
      .then((results) => {
        if (!stale) setFolders(results.map((result) => result.path));
      })
      .catch((error: unknown) => {
        if (stale) return;
        void showToast({ style: Toast.Style.Failure, title: "Folder search failed", message: String(error) });
      })
      .finally(() => {
        if (!stale) setIsLoading(false);
      });

    return () => {
      stale = true;
    };
  }, [query]);

  useEffect(() => {
    if (selected === undefined) return;
    let stale = false;

    void readFolderContents(selected).then((contents) => {
      if (!stale) setPreview({ path: selected, contents });
    });

    return () => {
      stale = true;
    };
  }, [selected]);

  return (
    <List
      filtering={false}
      isLoading={isLoading}
      isShowingDetail
      onSelectionChange={setSelectedId}
      onSearchTextChange={setQuery}
      searchBarPlaceholder="Search for folders..."
    >
      <List.Section title={query.trim() ? "Results" : "Recently Modified"}>
        {folders.map((path) => (
          <List.Item
            key={path}
            id={path}
            title={basename(path)}
            subtitle={tildify(dirname(path))}
            icon={Icon.Folder}
            detail={
              <FolderDetail path={path} contents={preview?.path === path ? preview.contents : undefined} />
            }
            actions={
              <ActionPanel>
                <Action
                  title="Open folder"
                  icon={Icon.Folder}
                  onAction={async () => {
                    await open(path);
                    await closeMainWindow();
                  }}
                />
                <Action.OpenWith title="Open with..." path={path} />
                <Action.CopyToClipboard title="Copy folder path" content={path} />
              </ActionPanel>
            }
          />
        ))}
      </List.Section>
    </List>
  );
}
