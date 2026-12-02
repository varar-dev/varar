# varar_config

The `varar.config.json` reader for the Dart port of [Varar](https://varar.dev):
a pure `parseConfig(text, source)` and the thin `readConfig(root)` over it.
Strict and fail-loud — an unknown key or a wrong type is an error, not a config
that silently discovers nothing.

The file format is shared by every Varar port; see the
[configuration reference](https://varar.dev/reference/configuration/).
