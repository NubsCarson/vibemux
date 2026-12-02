// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { type ITheme } from "@xterm/xterm";

export interface CssPropertyReader {
  readonly getPropertyValue: (name: string) => string;
}

function readTokenValue(styles: CssPropertyReader, name: string): string | undefined {
  const value = styles.getPropertyValue(name).trim();
  return value.length > 0 ? value : undefined;
}

export function buildXtermThemeFromComputedStyles(styles: CssPropertyReader): ITheme {
  const background = readTokenValue(styles, "--background");
  const foreground = readTokenValue(styles, "--foreground");
  const primary = readTokenValue(styles, "--primary");
  const primaryForeground = readTokenValue(styles, "--primary-foreground");
  const mutedForeground = readTokenValue(styles, "--muted-foreground");
  const destructive = readTokenValue(styles, "--destructive");
  const ok = readTokenValue(styles, "--ok");
  const warn = readTokenValue(styles, "--warn");
  const info = readTokenValue(styles, "--info");

  return {
    ...(background ? { background } : {}),
    ...(foreground ? { foreground, white: foreground, brightWhite: foreground } : {}),
    ...(primary
      ? {
          cursor: primary,
          selectionBackground: primary,
          magenta: primary,
          brightMagenta: primary,
        }
      : {}),
    ...(primaryForeground ? { cursorAccent: primaryForeground } : {}),
    ...(mutedForeground ? { black: mutedForeground, brightBlack: mutedForeground } : {}),
    ...(destructive ? { red: destructive, brightRed: destructive } : {}),
    ...(ok ? { green: ok, brightGreen: ok } : {}),
    ...(warn ? { yellow: warn, brightYellow: warn } : {}),
    ...(info ? { blue: info, brightBlue: info, cyan: info, brightCyan: info } : {}),
  };
}

export function readDocumentTerminalAppearance(): {
  readonly theme: ITheme;
  readonly fontFamily: string | undefined;
} {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return { theme: {}, fontFamily: undefined };
  }
  const styles = window.getComputedStyle(document.documentElement);
  return {
    theme: buildXtermThemeFromComputedStyles(styles),
    fontFamily: readTokenValue(styles, "--font-mono"),
  };
}
