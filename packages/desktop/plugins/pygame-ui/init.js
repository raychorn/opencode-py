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

    const isDesktop = App.Platform !== "web";

    // Reactive signal for titlebar redraw on state transitions.
    const rev = ctx.CreateSignal();

    // Explicit state machine: Idle → Resolving → Launching → Running → Idle/Failed.
    // One state variable; transitions are synchronous, effects (spawn, toasts) by caller.
    let state = { phase: "idle" };

    // @ts-ignore
    function transition(newState) {
        state = newState;
        rev.Fire(); // fire signal so show() re-renders
    }

    // Resolve plugin options into typed values once.
    function resolveOptions() {
        var opts = ctx.options;
        var pythonPath = typeof opts.pythonPath === "string" ? opts.pythonPath : "python3.15";
        var scriptPath = typeof opts.scriptPath === "string" ? opts.scriptPath : null;
        var cwd = typeof opts.cwd === "string" ? opts.cwd : undefined;
        var extraArgs = Array.isArray(opts.extraArgs) ? opts.extraArgs : [];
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

    function placeholderToast() {
        Toast.Show({
            title: I18n.T("toast.placeholder"),
        });
    }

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
                busy: (state.phase === "launching" || state.phase === "running"),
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
        enabled: function() {
            return isDesktop && !isHeadless();
        },
        run() {
            launch();
        },
    });

    function launch() {
        var opts = resolveOptions();

        if (opts.scriptPath === null) {
            Toast.Show({
                title: I18n.T("toast.scriptMissing"),
            });
            return;
        }

        transition({ phase: "launching" });

        var spec = {
            program: opts.pythonPath,
            args: [opts.scriptPath].concat(opts.extraArgs),
            detached: true,
            cwd: opts.cwd,
        };

        var handle = Process.Spawn(spec);

        transition({ phase: "running", handle: handle });

        handle.Exited.Connect(function(exit) {
            if (exit.code === 0 && !exit.error) {
                Toast.Success(I18n.T("toast.success"));
                transition({ phase: "idle" });
            } else {
                var msg = exit.error !== undefined ? exit.error : ("exit code " + String(exit.code));
                Toast.Error(I18n.T("toast.error"), msg);
                transition({ phase: "idle" });
            }
        });
    }
});
