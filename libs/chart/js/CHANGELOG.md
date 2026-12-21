# Changelog: @quantqbit/chart

The format follows [Keep a Changelog](https://keepachangelog.com/). Versions follow [Semantic Versioning](https://semver.org/). While the version starts with `0.`, a minor version may change the API.

## Unreleased

## 0.1.0

First public version.

- `Chart` React component on Lightweight Charts 5: candles, Heikin-Ashi or line.
- Extra series on either price scale or in their own pane.
- Live prices through `pushTick`, with candles built in the chosen time zone and counted from the session open when asked.
- Price levels across the whole chart, one day's trading hours, or a time range.
- Volume bars, volume profile, Fibonacci levels and a moving average.
- Markers moved onto real candles.
- `primitives` slot for your own drawing layers.
- Callbacks for loading older and newer data, visible days, clicks, fullscreen and errors.
- Dark and light themes, custom colours, plain / compact / Indian number formats.
- Helper functions and drawing layers exported for use without the component.
- Type definitions.
- Import-only package (ES modules), like Lightweight Charts 5 itself.
