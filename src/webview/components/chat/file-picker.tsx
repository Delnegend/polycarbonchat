import type { FileHit } from "@shared/protocol";
import { AtSignIcon, FileTextIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { bridge } from "@/lib/bridge";
import { actions } from "@/lib/store";

import { IconTip, useTipGuard } from "./icon-tip";

// The composer's inline @mentions number their searches from 1; this picker starts far above that, so a
// reply to one is never mistaken for a reply to the other.
let nextRequest = 1_000_000;

/**
 * The @ button. It opens a file search and attaches the file you pick. It never types into the message,
 * so clicking it again cannot pile up @ signs; it only opens or closes the list.
 */
export function FilePicker({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [files, setFiles] = useState<FileHit[]>([]);
  const current = useRef(0);
  const { guard, onCloseAutoFocus } = useTipGuard();

  // With nothing typed the host lists the files you have open; typing narrows it to matches.
  useEffect(() => {
    if (!open) return;
    const reqId = ++nextRequest;
    current.current = reqId;
    const timer = setTimeout(
      () => bridge.post({ type: "files/search", reqId, query }),
      query ? 90 : 0,
    );
    const stop = bridge.listen((message) => {
      if (message.type === "files/results" && message.reqId === current.current) {
        setFiles(message.files);
      }
    });
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [open, query]);

  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (next) {
      setQuery("");
      setFiles([]);
    }
  };

  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <IconTip label="Add a file" guard={guard}>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Add a file"
            className="text-muted-foreground"
          >
            <AtSignIcon />
          </Button>
        </PopoverTrigger>
      </IconTip>
      <PopoverContent
        side="top"
        align="start"
        className="w-[min(24rem,calc(100vw-1.5rem))] rounded-xl p-0 shadow-floating"
        onCloseAutoFocus={(event) => {
          // Back to typing the message, not to the button.
          event.preventDefault();
          onCloseAutoFocus();
          onDone();
        }}
      >
        <Command shouldFilter={false}>
          <CommandInput value={query} onValueChange={setQuery} placeholder="Search files…" />
          <CommandList className="max-h-72">
            <CommandEmpty>{query ? "No files match" : "No files open"}</CommandEmpty>
            {files.length > 0 && (
              <div className="px-2 pt-2 pb-1 text-xs font-medium text-faint">
                {query ? "Files" : "Open files"}
              </div>
            )}
            {files.map((file) => (
              <CommandItem
                key={file.path}
                value={file.path}
                onSelect={() => {
                  actions.addAttachment({ type: "file", path: file.path, name: file.name });
                  setOpen(false);
                }}
                className="gap-2 py-1.5"
              >
                <FileTextIcon className="size-3.5 shrink-0 text-faint" />
                <span className="shrink-0 text-ui font-medium">{file.name}</span>
                {file.dir && (
                  <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                    {file.dir}
                  </span>
                )}
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
