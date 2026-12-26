# Changelog — 0.16.0

## Aibastion colors in the web UI

- Replaced the purple theme with Aibastion’s deep navy, cyan controls, and translucent card surfaces. The optional light theme uses the matching pale-blue palette.
- Dark mode is now the default for new visitors. The header toggle still remembers an explicitly saved light or dark preference.
- Buttons, tabs, checkmarks, and other filled controls use contrasting foreground colors. Keyboard focus uses a cyan outline, errors retain red, and usage warnings use muted cyan rather than the brand’s pricing amber.
- SVG icons now take their colors from the active theme directly, so they update on first render and when the theme is switched.

## Upgrade

```sh
docker pull aibastion/aibaclaudeprompts:0.16.0
```

No session data or API changes are required.
