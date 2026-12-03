// spec/app/index.md, "Control plane navigation tracks the active view and selected project"
import { always } from "@antithesishq/bombadil";
import { extract } from "@antithesishq/bombadil/browser";
export * from "@antithesishq/bombadil/browser/defaults";

const VALID_PANELS = new Set([
  "PanelCoordinator",
  "PanelChats",
  "PanelWorkspace",
  "PanelQuotas",
  "PanelWorktrees",
  "PanelMesh",
]);

const panelIsValid = extract(({ document }) => {
  const output = document.querySelector<HTMLOutputElement>('output[aria-label="Active panel"]');
  return !output || VALID_PANELS.has(output.textContent.trim());
});

const selectedProjectOutputIsWellFormed = extract(({ document }) => {
  const panelOutput = document.querySelector<HTMLOutputElement>('output[aria-label="Active panel"]');
  if (!panelOutput) return true;
  const projectOutput = document.querySelector<HTMLOutputElement>('output[aria-label="Selected project"]');
  return projectOutput !== null && projectOutput.textContent.trim().length > 0;
});

const layoutHasNoHorizontalOverflow = extract(({ document, window }) => {
  return document.documentElement.scrollWidth <= window.innerWidth + 1;
});

export const activePanelStaysValid = always(() => panelIsValid.current);
export const selectedProjectOutputPresent = always(() => selectedProjectOutputIsWellFormed.current);
export const noHorizontalOverflow = always(() => layoutHasNoHorizontalOverflow.current);
