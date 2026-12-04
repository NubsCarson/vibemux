# Design system

Obsidian Liquid Glass monochrome. Depth, specular hairlines, and typographic contrast carry hierarchy; color is reserved strictly for earned semantic states.

- **Surfaces.** Dark mode layers deep obsidian (`background`), smoked obsidian (`card`, `popover`), and elevated obsidian (`secondary`, `muted`, `accent`). Light mode pairs crisp alabaster (`background`) with pure white (`card`, `popover`) and quiet neutral fills (`secondary`, `muted`, `accent`).
- **Text.** Crisp high-contrast ink (`foreground`) by default and calm neutral slate (`muted-foreground`) for secondary metadata. Every `x-foreground` pairs with `x` at WCAG AA (4.5:1+) in both themes.
- **Edges.** `border` forms neutral specular monochrome hairlines. `input` marks interactive control boundaries and `ring` marks keyboard focus; both maintain at least 3:1 contrast against `background` and `card` in both themes (WCAG 1.4.11).
- **Primary & Meaning.** `primary` is high-contrast monochrome (ivory on obsidian in dark mode, obsidian on white in light mode)—no decorative brand purple or neon chrome. `ok` (emerald), `warn` (amber), `destructive` (rose), and `info` (calm slate-cyan) are earned state signals only, never decoration.
- **Shape.** One `radius`; `rounded-sm`, `-md`, `-lg` and `-xl` derive from it. Three neutral elevation shadows (`sm`, `md`, `lg`).
- **Motion.** `fast` for hover and press, `base` for most transitions, `slow` for entering and leaving.
- **Themes.** Follows system preference; a `.dark` or `.light` class on an ancestor overrides it.

Name a value by its token (`bg-primary`, `var(--primary)`), never by its literal color. Where a literal color is unavoidable, such as a chart series or third-party markup, state why on the line above:
`// eslint-disable-next-line design-system/no-literal-colors -- chart series`.

## Changing it

`tokens.json` is the source; the CSS in `generated/` and the table below are built from it. Nothing reads
this prose into tokens. To change the design, describe it, and have the change written as a list in a file:

```json
[{ "path": "color.dark.ring", "value": "oklch(0.82 0.008 260)", "reason": "crisper focus hairline" }]
```

- `pnpm exec spec tokens apply changes.json` refuses an unknown path, an invalid value or a
  pair below AA, and prints each token before and after.
- The same with `--write` updates `tokens.json`, the CSS and the table.
- `pnpm build` regenerates; `pnpm check` fails on invalid tokens, low contrast or a stale table.

<!-- tokens:start -->
| Color | Light | Dark |
| --- | --- | --- |
| `background` | oklch(0.985 0.002 260) | oklch(0.155 0.004 260) |
| `foreground` | oklch(0.18 0.005 260) | oklch(0.968 0.003 260) |
| `card` | oklch(1 0 0) | oklch(0.18 0.004 260) |
| `card-foreground` | oklch(0.18 0.005 260) | oklch(0.968 0.003 260) |
| `popover` | oklch(1 0 0) | oklch(0.18 0.004 260) |
| `popover-foreground` | oklch(0.18 0.005 260) | oklch(0.968 0.003 260) |
| `primary` | oklch(0.18 0.005 260) | oklch(0.955 0.003 260) |
| `primary-foreground` | oklch(1 0 0) | oklch(0.155 0.004 260) |
| `secondary` | oklch(0.952 0.003 260) | oklch(0.215 0.005 260) |
| `secondary-foreground` | oklch(0.18 0.005 260) | oklch(0.968 0.003 260) |
| `muted` | oklch(0.952 0.003 260) | oklch(0.215 0.005 260) |
| `muted-foreground` | oklch(0.50 0.012 260) | oklch(0.70 0.012 260) |
| `accent` | oklch(0.935 0.004 260) | oklch(0.245 0.006 260) |
| `accent-foreground` | oklch(0.18 0.005 260) | oklch(0.968 0.003 260) |
| `destructive` | oklch(0.55 0.2 20) | oklch(0.66 0.18 18) |
| `destructive-foreground` | oklch(1 0 0) | oklch(0.155 0.004 260) |
| `border` | oklch(0.90 0.004 260) | oklch(0.28 0.006 260) |
| `input` | oklch(0.62 0.008 260) | oklch(0.50 0.008 260) |
| `ring` | oklch(0.35 0.006 260) | oklch(0.78 0.008 260) |
| `ok` | oklch(0.52 0.14 155) | oklch(0.72 0.15 155) |
| `warn` | oklch(0.55 0.14 62) | oklch(0.77 0.14 72) |
| `info` | oklch(0.49 0.04 240) | oklch(0.72 0.03 240) |

| Token | Value |
| --- | --- |
| `radius` | 0.5rem |
| `font.sans` | ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif |
| `font.mono` | ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace |
| `shadow.sm` | 0 1px 2px oklch(0 0 0 / 0.08) |
| `shadow.md` | 0 4px 12px oklch(0 0 0 / 0.12) |
| `shadow.lg` | 0 12px 32px oklch(0 0 0 / 0.18) |
| `breakpoint.sm` | 40rem |
| `breakpoint.md` | 48rem |
| `breakpoint.lg` | 64rem |
| `breakpoint.xl` | 80rem |
| `duration.fast` | 100ms |
| `duration.base` | 150ms |
| `duration.slow` | 300ms |
| `ease.standard` | cubic-bezier(0.4, 0, 0.2, 1) |
<!-- tokens:end -->
