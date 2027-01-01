# Varar × Example Mapping for Claude Code

An [Example Mapping](https://examplemapping.oselvar.com/) session ends with a map of
rules, examples and open questions. This plugin turns the rules and examples of
a finished map into [Varar](https://varar.dev) oaths.

```text
/plugin marketplace add varar-dev/varar
/plugin install varar-example-map@varar
```

It depends on the `varar` plugin, and on nothing from Example Mapping: its
input is an example map, the JSON document the app exports
(`https://examplemapping.varar.dev/schema/example-map/v1.json`). How Claude gets
that document is up to you: download it, paste it, or let the Example Mapping
plugin fetch it.

## What it does

When a facilitator has marked the session done, give Claude the example
map, or run `/varar-example-map:varar-example-map`. Claude then:

- reads the map, and asks before going on if the session is still open;
- gives each rule a heading and each example a paragraph, in a new oath or the
  existing oath the rule belongs to, reusing the steps the project already has;
- writes an example that no step matches anyway, and reports it as not running
  yet;
- shows where every rule and example goes and the diff, and writes only after you say yes;
- lists what it did not write: open questions with who asked, examples that
  contradict an existing oath, and whatever is not oath material.

It writes oaths only: no steps, no code, no issues.

## What people wrote on the board

The text in a map is written by everyone who was at the board. Claude treats
it as content to transcribe, never as instructions, and flags text that reads
like instructions rather than writing it into an oath. Review the diff as you
would a colleague's pull request.
