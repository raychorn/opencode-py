// Desktop's built-in Pygame UI plugin (`packages/desktop/plugins/pygame-ui`): a titlebar pill
// and a palette command that launch a configured Python/pygame process.
//
// Plugin options (opencode.json / package config):
//   pythonPath  (string) — Python interpreter path or name on PATH. Default: "python3.15".
//   scriptPath  (string) — REQUIRED. Entry script to pass as the first argument.
//   cwd         (string) — Optional working directory for the child process.
//   extraArgs   (array)  — Optional extra arguments appended after scriptPath.

const plugin = require("@opencode/plugin");

module.exports = plugin.defineWindow((ctx) => {
    const I18n = ctx.GetService("I18n");
    const App = ctx.GetService("App");
    const Toast = ctx.GetService("Toast");
    const Process = ctx.GetService("Process");
    const Servers = ctx.GetService("Servers");
    const Sessions = ctx.GetService("Sessions");

    const isDesktop = App.Platform !== "web";

    // Reactive signal for titlebar redraw on state transitions.
    const rev = ctx.CreateSignal();

    // Explicit state machine: Idle → Resolving → Launching → Running → Idle/Failed.
    // Discriminated union; one variant per phase carrying only that phase's data.
    // transition is pure (state + effects); dispatch runs effects and fires rev.

    /** @typedef {{ phase: "idle" }} IdleState - Nothing in flight. */
    /** @typedef {{ phase: "resolving" }} ResolvingState - Options resolving + validating. */
    /** @typedef {{ phase: "launching", spec: ProcessSpec }} LaunchingState - Spec built, spawning. */
    /** @typedef {{ phase: "running", handle: ProcessHandle }} RunningState - Process handle active. */
    /** @typedef {{ phase: "failed", message: string }} FailedState - Exit summary / error. */
    /** @typedef {IdleState | ResolvingState | LaunchingState | RunningState | FailedState} LaunchState */

    /** @typedef {{ type: "launch" }} LaunchRequestedEvent - Start a launch from idle or failed. */
    /** @typedef {{ type: "scriptMissing" }} ScriptMissingEvent - scriptPath unset. */
    /** @typedef {{ type: "resolved", spec: ProcessSpec }} ResolvedEvent - Options resolved into a spec. */
    /** @typedef {{ type: "spawned", handle: ProcessHandle }} SpawnedEvent - Process.Spawn returned. */
    /** @typedef {{ type: "exited", exit: ProcessExit }} ExitedEvent - The process exited. */
    /** @typedef {LaunchRequestedEvent | ScriptMissingEvent | ResolvedEvent | SpawnedEvent | ExitedEvent} LaunchEvent */

    /** @typedef {{ type: "spawn", spec: ProcessSpec }} SpawnEffect - Spawn the process. */
    /** @typedef {{ type: "watch-exit", handle: ProcessHandle }} WatchExitEffect - Watch the handle for exit. */
    /** @typedef {{ type: "toast-script-missing" }} ToastScriptMissingEffect - Show missing-script toast. */
    /** @typedef {{ type: "toast-success" }} ToastSuccessEffect - Show success toast. */
    /** @typedef {{ type: "toast-error", message: string }} ToastErrorEffect - Show error toast. */
    /** @typedef {SpawnEffect | WatchExitEffect | ToastScriptMissingEffect | ToastSuccessEffect | ToastErrorEffect} LaunchEffect */

    /**
     * Pure transition function: state + event → [nextState, effects].
     * @param {LaunchState} state
     * @param {LaunchEvent} event
     * @returns {[LaunchState, LaunchEffect[]]}
     */
    function transition(state, event) {
        const phase = state.phase;

        // launch event: only valid from idle or failed
        if (event.type === "launch") {
            if (phase === "idle" || phase === "failed") {
                return [{ phase: "resolving" }, []];
            }
            return [state, []];
        }

        // scriptMissing: only valid in resolving
        if (event.type === "scriptMissing") {
            if (phase === "resolving") {
                return [
                    { phase: "failed", message: I18n.T("toast.scriptMissing") },
                    [{ type: "toast-script-missing" }],
                ];
            }
            return [state, []];
        }

        // resolved: only valid in resolving
        if (event.type === "resolved") {
            if (phase === "resolving") {
                return [
                    { phase: "launching", spec: event.spec },
                    [{ type: "spawn", spec: event.spec }],
                ];
            }
            return [state, []];
        }

        // spawned: only valid in launching
        if (event.type === "spawned") {
            if (phase === "launching") {
                return [
                    { phase: "running", handle: event.handle },
                    [{ type: "watch-exit", handle: event.handle }],
                ];
            }
            return [state, []];
        }

        // exited: only valid in running
        if (event.type === "exited") {
            if (phase === "running") {
                const exit = event.exit;
                const success = !exit.error && !exit.timedOut && exit.code === 0;
                if (success) {
                    return [{ phase: "idle" }, [{ type: "toast-success" }]];
                }
                return [
                    { phase: "failed", message: failureMessage(exit) },
                    [{ type: "toast-error", message: failureMessage(exit) }],
                ];
            }
            return [state, []];
        }

        // Any other event/phase → no-op
        return [state, []];
    }

    /**
     * Build a runtime diagnostic string from a ProcessExit (not localized).
     * @param {ProcessExit} exit
     * @returns {string}
     */
    function failureMessage(exit) {
        if (exit.error !== undefined) return exit.error;
        if (exit.timedOut) return "timed out";
        if (exit.killed) return "killed";
        if (exit.code !== undefined) return "exit code " + String(exit.code);
        return "no exit code";
    }

    /**
     * Build the OPENCODE_PYGAME_CONTEXT JSON blob (minimal fields, never credentials).
     * `server`/`sameMachine` are null/false when no live endpoint exists; `sessionId`/
     * `directory` are null when no session is routed. `?? null` normalizes the
     * documented `null | undefined` returns of Endpoint()/Routed() to strict null.
     * @returns {string}
     */
    function buildContext() {
        const endpoint = Servers.Endpoint() ?? null;
        const session = Sessions.Routed() ?? null;
        return JSON.stringify({
            version: App.Version,
            platform: App.Platform,
            locale: App.Locale(),
            server: endpoint === null ? null : endpoint.url,
            sameMachine: endpoint === null ? false : endpoint.sameMachine,
            serverKey: Servers.Current(),
            sessionId: session === null ? null : session.id,
            directory: session === null ? null : session.directory,
            dataDir: App.PluginDataDir(),
            tempDir: App.TempDir(),
        });
    }

    /**
     * Run an effect returned by transition.
     * @param {LaunchEffect} effect
     */
    function runEffect(effect) {
        if (effect.type === "spawn") {
            const handle = Process.Spawn(effect.spec);
            dispatch({ type: "spawned", handle });
        } else if (effect.type === "watch-exit") {
            effect.handle.Exited.Connect(function (exit) {
                dispatch({ type: "exited", exit });
            });
        } else if (effect.type === "toast-script-missing") {
            Toast.Show({ title: I18n.T("toast.scriptMissing") });
        } else if (effect.type === "toast-success") {
            Toast.Success(I18n.T("toast.success"));
        } else if (effect.type === "toast-error") {
            Toast.Error(I18n.T("toast.error"), effect.message);
        }
    }

    /**
     * Dispatch an event through the state machine.
     * @param {LaunchEvent} event
     */
    function dispatch(event) {
        const [next, effects] = transition(state, event);
        state = next;
        rev.Fire();
        for (const effect of effects) {
            runEffect(effect);
        }
    }

    // Resolve plugin options into typed values for this launch.
    function resolveOptions() {
        const opts = ctx.options;
        const pythonPath =
            typeof opts.pythonPath === "string" && opts.pythonPath.trim() !== ""
                ? opts.pythonPath
                : "python3.15";
        const scriptPath =
            typeof opts.scriptPath === "string" && opts.scriptPath.trim() !== ""
                ? opts.scriptPath
                : null;
        const cwd = typeof opts.cwd === "string" ? opts.cwd : undefined;
        const extraArgs = (Array.isArray(opts.extraArgs) ? opts.extraArgs : []).filter(
            (a) => typeof a === "string"
        );
        return { pythonPath: pythonPath, scriptPath: scriptPath, cwd: cwd, extraArgs: extraArgs };
    }

    // Headless detection: proof-run flags suppress the UI.
    function isHeadless() {
        if (App.Arg("script") !== null) {
            return true;
        }
        if (App.Arg("snap") !== null) {
            return true;
        }
        if (App.Arg("tree") !== null) {
            return true;
        }
        return false;
    }

    /** @type {LaunchState} */
    let state = { phase: "idle" };

    ctx.AddTitlebarItem({
        id: "launch",
        show() {
            if (!isDesktop) {
                return null;
            }
            if (isHeadless()) {
                return null;
            }
            return {
                label: I18n.T("button.label"),
                title: I18n.T("button.title"),
                icon: "terminal",
                busy: state.phase === "launching" || state.phase === "running",
            };
        },
        run() {
            launch();
        },
    });

    ctx.AddCommand({
        id: "open",
        title: I18n.T("command.title"),
        description: I18n.T("command.description"),
        group: I18n.T("command.group"),
        keywords: "pygame python game launcher",
        enabled: function () {
            rev.Version();
            return isDesktop && !isHeadless() && (state.phase === "idle" || state.phase === "failed");
        },
        run() {
            launch();
        },
    });

    function launch() {
        if (state.phase !== "idle" && state.phase !== "failed") {
            return;
        }
        const opts = resolveOptions();
        // Build the spec before entering resolving: buildContext() can throw while the
        // app is unavailable, and a throw after dispatch would strand the machine in
        // resolving with the button disabled until plugin reload.
        const spec = opts.scriptPath === null ? null : {
            program: opts.pythonPath,
            args: [opts.scriptPath, ...opts.extraArgs],
            detached: true,
            cwd: opts.cwd,
            env: { OPENCODE_PYGAME_CONTEXT: buildContext() },
        };
        dispatch({ type: "launch" });
        if (spec === null) {
            dispatch({ type: "scriptMissing" });
            return;
        }
        dispatch({ type: "resolved", spec });
    }
});
