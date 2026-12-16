import { createRoot } from "react-dom/client";
import { SlidesApp } from "./app";
import { browserWorkspace } from "./browser-workspace";
import { slidesWebMessages } from "./locale";

const root = createRoot(document.getElementById("root")!);
const locale = navigator.language;
document.documentElement.lang = locale;
void browserWorkspace(locale)
  .then(({ initial, port }) =>
    root.render(<SlidesApp initial={initial} port={port} />),
  )
  .catch((error: unknown) => {
    const message = slidesWebMessages(locale).localWorkspaceError;
    root.render(
      <p role="alert">
        {message} {error instanceof Error ? error.message : String(error)}
      </p>,
    );
  });
