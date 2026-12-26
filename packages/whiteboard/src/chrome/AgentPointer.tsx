import {
  agentPointerPaths,
  isAgentPointer,
  type AgentPointer,
} from "../../../../src/agent-pointer";

export function AgentPointerIcon({
  pointer,
  className,
}: {
  pointer?: AgentPointer;
  className?: string;
}) {
  if (!isAgentPointer(pointer) || pointer === "none") return null;
  return (
    <svg
      viewBox="0 0 40 40"
      width="32"
      height="32"
      className={className}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-agent-pointer={pointer}
      style={{ pointerEvents: "none" }}
    >
      {agentPointerPaths(pointer).map((attributes, i) => (
        <path key={i} {...attributes} />
      ))}
    </svg>
  );
}
