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

const HOME = homedir();

function tildify(path: string): string {
  return path === HOME || path.startsWith(`${HOME}/`) ? `~${path.slice(HOME.length)}` : path;
}

export default function SearchFolders() {
  const [query, setQuery] = useState("");
  const [folders, setFolders] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);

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

  return (
    <List
      filtering={false}
      isLoading={isLoading}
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
