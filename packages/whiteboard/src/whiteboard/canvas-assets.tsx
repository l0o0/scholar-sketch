import { createContext, useContext, useEffect, useState } from "react";
import { inferAttachmentContentType } from "../model/file-attachment";
import type {
  CanvasAssetReadMode,
  CanvasAssetReadResult,
} from "../model/protocol";

export type CanvasAssetReader = (
  path: string,
  mode: CanvasAssetReadMode,
) => Promise<CanvasAssetReadResult>;
export const CanvasAssetReaderContext = createContext<CanvasAssetReader | null>(
  null,
);

/** Correlate replies inside this iframe. Simultaneous reads of one resource share the host operation. */
export function createCanvasAssetClient(
  send: (requestId: string, path: string, mode: CanvasAssetReadMode) => void,
) {
  let next = 0;
  const pending = new Map<string, (value: CanvasAssetReadResult) => void>();
  const reads = new Map<string, Promise<CanvasAssetReadResult>>();
  const read: CanvasAssetReader = (path, mode) => {
    const key = mode + ":" + path;
    const previous = reads.get(key);
    if (previous) return previous;
    const id = "asset-" + ++next;
    const response = new Promise<CanvasAssetReadResult>((resolve) =>
      pending.set(id, resolve),
    );
    reads.set(key, response);
    void response.then(() => {
      if (reads.get(key) === response) reads.delete(key);
    });
    send(id, path, mode);
    return response;
  };
  return {
    read,
    accept(requestId: string, result: CanvasAssetReadResult) {
      pending.get(requestId)?.(result);
      pending.delete(requestId);
    },
    clear() {
      for (const resolve of pending.values()) resolve(null);
      pending.clear();
      reads.clear();
    },
  };
}

export function assetImageURL(bytes: Uint8Array<ArrayBuffer>, path: string) {
  return URL.createObjectURL(
    new Blob([bytes], { type: inferAttachmentContentType(path) }),
  );
}

export function useCanvasAsset(
  path: string | undefined,
  mode: "image" | "exists",
) {
  const read = useContext(CanvasAssetReaderContext);
  const [state, setState] = useState<{
    path: string;
    mode: "image" | "exists";
    value: string | boolean;
  }>();
  useEffect(() => {
    if (!path || !read) return;
    let live = true;
    let url: string | undefined;
    void read(path, mode).then((result) => {
      if (!live) return;
      if (result !== true && result !== null) url = assetImageURL(result, path);
      setState({ path, mode, value: url ?? result === true });
    });
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [read, path, mode]);
  return state?.path === path && state?.mode === mode
    ? state?.value
    : undefined;
}
