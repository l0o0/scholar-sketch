import { invalid, parseRef, record, type ArtifactRef } from "./schema";

export type ArtifactTargetKind = "markdown" | "slides" | "canvas" | "container";

export interface ArtifactTarget {
  kind: ArtifactTargetKind;
  ref: ArtifactRef;
}

export function parseArtifactTarget(value: unknown): ArtifactTarget {
  const { kind, ref } = record(value, ["kind", "ref"], "research target");
  if (
    kind !== "markdown" &&
    kind !== "slides" &&
    kind !== "canvas" &&
    kind !== "container"
  )
    invalid("research target kind");
  return { kind, ref: parseRef(ref) };
}

export function targetURI({
  kind,
  ref: { library, key },
}: ArtifactTarget): string {
  const owner = library.type === "user" ? "user" : `group-${library.groupID}`;
  return `scholar-sketch://${kind}/${owner}/${key}`;
}

export function targetFromURI(uri: unknown): ArtifactTarget {
  if (typeof uri !== "string") invalid("research resource URI");
  const match =
    /^scholar-sketch:\/\/(markdown|slides|canvas|container)\/(user|group-([1-9][0-9]{0,14}))\/([A-Z0-9]{8})$/.exec(
      uri,
    );
  if (!match) invalid("research resource URI");
  return parseArtifactTarget({
    kind: match[1],
    ref: {
      library: match[3]
        ? { type: "group", groupID: Number(match[3]) }
        : { type: "user" },
      key: match[4],
    },
  });
}
