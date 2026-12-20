# Token fixtures

## `login.tokens.json`: written by hand

A design tokens file in the W3C format (DTCG 2025.10: colors as `{ colorSpace, components, alpha }`, groups giving
`$type`, aliases as `{group.token}`), plus the hex strings older files and Figma's sample exporter write. Not exported
from a tool: Figma documents no `$extensions` key for a variable id, so `$extensions["com.figma"].variableId` is
ui-verify's own convention (PLAN.md). `color.accent.default` carries the id of the variable the recorded login
button is bound to (`VariableID:1:11`, "color/accent/default" in the Figma file).

What it holds against `../snapshots/login-desktop.recorded.json`:

- `color.white` (components), `color.gray.900` (components): the only token with their value.
- `color.gray.500` and its alias `color.text.muted`: two tokens with `#6B7280`, so the placeholder gets no name.
- `color.blue.600` and `color.accent.default` (its alias, with the variable id): the button's fill is named by the id.
- `color.danger.translucent`: alpha 0.5 against the badge's `#EF444480`.
- `color.brand` (display-p3): a color in another space, never matched by value.
- `space.*`: dimensions, which are not colors.

## `login.modes.tokens.json`: written by hand

Colors per mode in the shape acproof-design's `templates/tokens.json` writes (`"$value": { "light": …, "dark": … }`, a
palette and semantic tokens aliasing it); not exported from acproof-design. `color.text.on-accent` aliases another
per-mode token, so it resolves in the same mode. `color.accent.default` carries `VariableID:1:11`; its dark value
differs from the recorded button. `typography.body` is an object value that is no mode.
