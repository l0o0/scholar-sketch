export const panelStyle = `
.ss-agent-task {
  --panel: #fff; --shade: #f4f6f9; --line: #dfe3ea; --muted: #626c7d;
  --accent: #225ed9; --danger: #bc3434; --success: #147450;
  position: fixed; z-index: 2147483001; bottom: 36px; inset-inline-end: 16px;
  display: flex; flex-direction: column; overflow: auto;
  width: min(404px, 100vw - 32px); max-height: min(600px, 100vh - 80px);
  padding: 12px 16px 14px; box-sizing: border-box; background: var(--panel);
  border: 1px solid var(--line); border-radius: 16px; color-scheme: light;
  --ink: #182132; color: var(--ink); box-shadow: 0 12px 38px #0f172a22, 0 2px 8px #0f172a0c;
  font: 13px/1.55 system-ui, sans-serif; text-align: start; overflow-wrap: anywhere;
}
@media (prefers-color-scheme: dark) {
  .ss-agent-task {
    --panel: #1a1d24; --shade: #242934; --line: #3d4452; --muted: #acb5c4;
    --accent: #80b6ff; --danger: #ff9292; --success: #77dfb1;
    color-scheme: dark; --ink: #edf0f5; box-shadow: 0 12px 38px #0006;
  }
}
.ss-agent-task * { box-sizing: border-box; min-inline-size: 0; }
.ss-agent-task [hidden], .ss-agent-task[data-phase=idle] header [role=status] { display: none !important; }
.ss-agent-task :where(header, footer, label, summary, button, .ss-task-row, .ss-task-identity,
  .ss-task-field, .ss-task-scope, .ss-task-reply, small) {
  display: flex; align-items: center; gap: 8px;
}
.ss-agent-task :is(select, button, input:where([type=text]), textarea, summary) {
  appearance: none; margin: 0; padding: 0; min-height: 0; height: auto; max-height: none;
  border: none; border-radius: 0; background: transparent; box-shadow: none;
  font: inherit; color: inherit; max-width: 100%;
}
.ss-agent-task :is(label, small), .ss-agent-task header [role=status] { color: var(--muted); font: 12px/1.5 system-ui, sans-serif; }
.ss-agent-task :is(button, summary, select, label:has(input[type=checkbox])) { cursor: pointer; }
.ss-agent-task :is(button, summary) {
  flex: none; justify-content: center; min-height: 30px; gap: 6px;
  padding: 5px 10px; border-radius: 8px; font: 500 13px/1.45 system-ui, sans-serif;
}
.ss-agent-task .ss-task-icon { width: 16px; height: 16px; flex: none; color: currentColor; }
.ss-agent-task :is(.ss-task-icon-button, summary) { width: 30px; padding: 0; color: var(--muted); }
.ss-agent-task :is(button:enabled:not(.ss-task-primary):hover, summary:hover, details[open] summary, .ss-task-chooser:hover) {
  color: inherit; background: var(--shade);
}
.ss-agent-task button.ss-task-primary {
  color: var(--panel); background: var(--accent); font-weight: 600;
}
.ss-agent-task button.ss-task-primary:enabled:hover { filter: brightness(.92); }
.ss-agent-task :is(button:disabled, label:has(:disabled)) { opacity: .5; cursor: default; }
.ss-agent-task :is(button, summary, select, input, .ss-task-thread):focus-visible {
  outline: 2px solid var(--accent); outline-offset: 2px;
}
.ss-agent-task header { flex: none; margin: 0 -4px 10px 0; font-size: 15px; }
.ss-agent-task .ss-task-identity { gap: 6px; }
.ss-agent-task [data-agent-pointer] { width: 25px; height: 25px; flex: none; }
.ss-agent-task .ss-task-chooser { position: relative; border-radius: 6px; }
.ss-agent-task .ss-task-executor { padding: 3px 22px 3px 3px; border-radius: inherit; font-weight: 650; }
.ss-agent-task .ss-task-chooser svg { position: absolute; right: 3px; top: calc(50% - 8px); pointer-events: none; color: var(--muted); }
.ss-agent-task header button { margin-inline-start: auto; }
.ss-agent-task header [role=status] { display: flex; align-items: center; gap: 6px; outline: none; }
.ss-agent-task header [role=status]::before { content: ""; background: currentColor; width: 6px; height: 6px; border-radius: 50%; flex: none; }
.ss-agent-task:is([data-phase=starting], [data-phase=running]) header [role=status] { color: var(--accent); }
.ss-agent-task[data-phase=completed] header [role=status] { color: var(--success); }
.ss-agent-task[data-phase=failed] header [role=status], .ss-agent-task [role=alert] { color: var(--danger); }

.ss-agent-task summary { position: absolute; top: 12px; inset-inline-end: 48px; list-style: none; }
.ss-agent-task summary::-webkit-details-marker { display: none; }
.ss-agent-task details label { display: block; margin-bottom: 10px; }
.ss-agent-task input[type=text] { display: block; width: 100%; margin-top: 4px; padding: 6px 9px; border: 1px solid var(--line); border-radius: 7px; }
.ss-agent-task .ss-task-row { gap: 6px; margin-right: -4px; }
.ss-agent-task .ss-task-field {
  position: relative; flex: 1; padding: 7px 9px; border-radius: 8px;
  background: var(--shade); color: var(--muted);
}
.ss-agent-task .ss-task-target { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; }
.ss-agent-task .ss-task-field:focus-within { outline: 2px solid var(--accent); }
.ss-agent-task .ss-task-field.has-target span { color: var(--ink); font-weight: 500; }
.ss-agent-task :is(.ss-task-field span, .ss-task-field small, .ss-task-scope strong) {
  display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
}
.ss-agent-task .ss-task-field small { max-width: 35%; flex: none; margin-inline-end: auto; }
.ss-agent-task .ss-task-setup [role=status] { margin-top: 8px; }
.ss-agent-task :is(.ss-task-composer, .ss-task-reply) { border: 1px solid var(--line); border-radius: 11px; }
.ss-agent-task :is(.ss-task-composer, .ss-task-reply):focus-within {
  border-color: color-mix(in srgb, var(--accent) 65%, var(--line));
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 9%, transparent);
}
.ss-agent-task .ss-task-composer { margin-top: 12px; padding: 10px; }
.ss-agent-task textarea {
  display: block; width: 100%; font: 14px/1.55 system-ui, sans-serif; resize: none;
  outline: none; user-select: text;
}
.ss-agent-task textarea::placeholder { color: var(--muted); opacity: .85; }
.ss-agent-task footer { justify-content: space-between; margin-top: 10px; }
.ss-agent-task input[type=checkbox] { flex: none; margin: 0; width: 14px; height: 14px; accent-color: var(--accent); }
.ss-agent-task .ss-task-notice { margin-top: 10px; gap: 6px; align-items: flex-start; }
.ss-agent-task .ss-task-notice svg { margin-top: 2px; height: 14px; width: 14px; }

.ss-agent-task .ss-task-monitor { display: flex; flex-direction: column; min-height: 0; }
.ss-agent-task .ss-task-scope { color: var(--muted); flex: none; }
.ss-agent-task .ss-task-scope strong { font-weight: 400; margin-inline-end: auto; }
.ss-agent-task .ss-task-scope small { flex: none; gap: 4px; }
.ss-agent-task .ss-task-scope small.can-edit { color: var(--accent); }
.ss-agent-task .ss-task-thread {
  overflow: auto; overscroll-behavior: contain; scrollbar-width: thin; user-select: text;
  margin: 12px -8px 0 0; padding: 0 8px 0 0; min-height: 50px;
}
.ss-agent-task .ss-task-request { padding: 9px 12px; border-radius: 10px; white-space: pre-wrap; background: var(--shade); }
.ss-agent-task .ss-task-request p { margin: 7px 0 0; border-top: 1px solid var(--line); padding-top: 7px; }
.ss-agent-task .ss-task-request b { color: var(--muted); font-size: 12px; margin-inline-end: 8px; font-weight: 500; }
.ss-agent-task .ss-task-output:not(:empty) { margin: 14px 2px 4px; font: 14px/1.65 system-ui, sans-serif; }
.ss-agent-task .ss-task-output :is(p, ol, ul, pre, blockquote, table) { margin: 0 0 .65em; }
.ss-agent-task .ss-task-output :is(ol, ul) { padding-inline-start: 1.5em; }
.ss-agent-task .ss-task-output li + li { margin-top: .35em; }
.ss-agent-task .ss-task-output :is(h1,h2,h3,h4,h5,h6) { margin: .85em 0 .35em; font: 650 15px/1.5 system-ui, sans-serif; }
.ss-agent-task .ss-task-output > :first-child { margin-top: 0; }
.ss-agent-task .ss-task-output > :last-child { margin-bottom: 0; }
.ss-agent-task .ss-task-output blockquote { padding-inline-start: .8em; border-inline-start: 3px solid var(--line); color: var(--muted); }
.ss-agent-task .ss-task-output code { background: var(--shade); border-radius: 4px; padding: 1px 3px; font: 12px/1.6 monospace; }
.ss-agent-task .ss-task-output pre { background: var(--shade); padding: 10px; border-radius: 8px; overflow: auto; }
.ss-agent-task .ss-task-output pre code { padding: 0; }
.ss-agent-task .ss-task-output table { display: block; overflow: auto; border-collapse: collapse; font-size: 13px; }
.ss-agent-task .ss-task-output :is(th, td) { padding: 4px 8px; border: 1px solid var(--line); }
.ss-agent-task .ss-task-output th { background: var(--shade); }
.ss-agent-task :is(.ss-task-receipt, [role=alert]) { margin-top: 10px; user-select: text; gap: 5px; }
.ss-agent-task .ss-task-monitor footer { flex: none; border-top: 1px solid var(--line); padding-top: 12px; margin-top: 14px; }
.ss-agent-task .ss-task-monitor footer > :where(button:not(.ss-task-primary)) { margin-inline-start: -6px; padding-inline: 6px; color: var(--muted); }
.ss-agent-task .ss-task-monitor button.ss-task-stop:enabled:hover { color: var(--danger); }
.ss-agent-task .ss-task-stop svg { width: 13px; height: 13px; }
.ss-agent-task .ss-task-reply { flex: 1; gap: 6px; padding: 4px 4px 4px 10px; }
.ss-agent-task .ss-task-reply textarea { font-size: 13px; max-height: 4.65em; }
.ss-agent-task .ss-task-reply button { min-height: 26px; width: 26px; border-radius: 7px; }
.ss-agent-task .ss-task-monitor .ss-task-primary { margin-inline-start: auto; }
@media (max-width: 370px) {
  .ss-agent-task .ss-task-monitor footer { flex-wrap: wrap; }
  .ss-agent-task .ss-task-reply { min-width: 114px; }
}
`;
