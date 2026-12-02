import { MAX_ARTIFACTS_PER_PLACEMENT } from "../../../packages/whiteboard/src/model/artifact";
import {
  digestJSON,
  localPath,
  makeDirectory,
  randomID,
  tryReadJSON,
  writeJSON,
} from "../artifacts/repository";

export interface CanvasPlacementReceipt {
  state: "pending" | "done";
  fingerprint: string;
  nodeIds: string[];
}

export async function canvasPlacementPath(
  item: Pick<Zotero.Item, "libraryID" | "key">,
  key: string,
) {
  const hash = await digestJSON(key);
  return localPath(
    "canvas-placements",
    String(item.libraryID),
    item.key,
    `${hash}.json`,
  );
}

export async function readCanvasPlacement(
  path: string,
): Promise<CanvasPlacementReceipt | undefined> {
  const saved = await tryReadJSON(path);
  if (!saved) return;
  const value = saved.value as Partial<CanvasPlacementReceipt> | null;
  if (
    !value ||
    (value.state !== "pending" && value.state !== "done") ||
    typeof value.fingerprint !== "string" ||
    !/^[a-f0-9]{64}$/.test(value.fingerprint) ||
    !Array.isArray(value.nodeIds) ||
    value.nodeIds.length < 1 ||
    value.nodeIds.length > MAX_ARTIFACTS_PER_PLACEMENT ||
    new Set(value.nodeIds).size !== value.nodeIds.length ||
    !value.nodeIds.every(
      (id) => typeof id === "string" && /^artifact-[a-f0-9-]{36}$/.test(id),
    )
  ) {
    throw new Error("Canvas placement receipt is invalid");
  }
  return {
    state: value.state,
    fingerprint: value.fingerprint,
    nodeIds: value.nodeIds,
  };
}

export async function reserveCanvasPlacement(
  path: string,
  fingerprint: string,
  count: number,
): Promise<CanvasPlacementReceipt> {
  const pending: CanvasPlacementReceipt = {
    state: "pending",
    fingerprint,
    nodeIds: Array.from({ length: count }, () => `artifact-${randomID()}`),
  };
  const parent = PathUtils.parent(path);
  if (!parent) throw new Error("Canvas placement directory is unavailable");
  await makeDirectory(parent);
  await writeJSON(path, pending);
  return pending;
}

export function finishCanvasPlacement(
  path: string,
  receipt: CanvasPlacementReceipt,
) {
  return writeJSON(path, { ...receipt, state: "done" });
}
