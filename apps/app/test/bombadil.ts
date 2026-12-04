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

const BROKEN_TEMPLATE_TEXT_RE = /\bNaN\b|\bundefined\b|\[object Object\]/;

function isElementVisible(element: Element, window: Window): boolean {
  if (element.hasAttribute("hidden") || element.getAttribute("aria-hidden") === "true") {
    return false;
  }
  const style = window.getComputedStyle(element);
  if (
    style.display === "none" ||
    style.visibility === "hidden" ||
    Number.parseFloat(style.opacity) === 0
  ) {
    return false;
  }
  if (typeof element.checkVisibility === "function") {
    return element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  }
  return element.getClientRects().length > 0;
}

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

const visibleTextHasNoBrokenTemplates = extract(({ document, window }) => {
  if (!document.body) return true;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node !== null) {
    const value = node.nodeValue ?? "";
    if (BROKEN_TEMPLATE_TEXT_RE.test(value)) {
      const parent = node.parentElement;
      if (
        parent !== null &&
        parent.closest("code, pre, script, style, noscript, template, textarea") === null &&
        isElementVisible(parent, window)
      ) {
        return false;
      }
    }
    node = walker.nextNode();
  }
  return true;
});

const visibleDialogsStayInViewport = extract(({ document, window }) => {
  const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"]');
  for (const dialog of dialogs) {
    if (dialog.getAttribute("data-state") === "closed") continue;
    if (!isElementVisible(dialog, window)) continue;
    const rect = dialog.getBoundingClientRect();
    if (rect.width <= 120 || rect.height <= 80) return false;
    if (rect.left < -4 || rect.right > window.innerWidth + 4) return false;
  }
  return true;
});

const visibleButtonsHaveAccessibleName = extract(({ document, window }) => {
  const buttons = document.querySelectorAll<HTMLButtonElement>("button");
  for (const button of buttons) {
    if (button.disabled || button.getAttribute("aria-disabled") === "true") continue;
    if (!isElementVisible(button, window)) continue;
    const rect = button.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;

    const text = button.textContent.trim();
    const ariaLabel = button.getAttribute("aria-label")?.trim() ?? "";
    const title = button.getAttribute("title")?.trim() ?? "";
    const labelledBy = button.getAttribute("aria-labelledby")?.trim() ?? "";
    let labelledByText = "";
    if (labelledBy.length > 0) {
      labelledByText = labelledBy
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent.trim() ?? "")
        .join(" ")
        .trim();
    }
    const associatedLabelText =
      button.labels !== null
        ? Array.from(button.labels)
            .map((label) => label.textContent.trim())
            .join(" ")
            .trim()
        : "";

    if (
      text.length === 0 &&
      ariaLabel.length === 0 &&
      title.length === 0 &&
      labelledByText.length === 0 &&
      associatedLabelText.length === 0
    ) {
      return false;
    }
  }
  return true;
});

export const activePanelStaysValid = always(() => panelIsValid.current);
export const selectedProjectOutputPresent = always(() => selectedProjectOutputIsWellFormed.current);
export const noHorizontalOverflow = always(() => layoutHasNoHorizontalOverflow.current);
export const noBrokenTemplateText = always(() => visibleTextHasNoBrokenTemplates.current);
export const dialogsStayInViewport = always(() => visibleDialogsStayInViewport.current);
export const interactiveButtonsHaveAccessibleName = always(() => visibleButtonsHaveAccessibleName.current);
