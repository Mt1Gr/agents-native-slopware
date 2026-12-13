# Agents Native Slopware

[Subagents](pi/docs/subagents/README.md) lets Pi delegate work to up to four agents in separate tmux sessions.
Open `/tasks` to inspect, steer, or resume them. Subagents share your files and permissions.

With `pi` and `tmux` on your PATH, install and run `/reload` in Pi:

```sh
pi install git:github.com/Mt1Gr/agents-native-slopware
```

From a checkout, try `pi -e "$PWD/pi/extensions/subagents/index.ts"` or run [the tests](pi/test/subagents/README.md) with `npm test`.
