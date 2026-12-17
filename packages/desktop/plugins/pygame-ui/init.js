// Desktop's built-in Pygame UI plugin (`packages/desktop/plugins/pygame-ui`): a titlebar pill
// and a palette command that show a placeholder toast. No process launch or config reads yet.

const plugin = require("@opencode/plugin");

module.exports = plugin.defineWindow((ctx) => {
    const I18n = ctx.GetService("I18n");
    const App = ctx.GetService("App");
    const Toast = ctx.GetService("Toast");

    const isDesktop = App.Platform !== "web";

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
            return {
                label: I18n.T("button.label"),
                title: I18n.T("button.title"),
                icon: "terminal",
            };
        },
        run() {
            placeholderToast();
        },
    });

    ctx.AddCommand({
        id: "open",
        title: I18n.T("command.title"),
        description: I18n.T("command.description"),
        group: I18n.T("command.group"),
        keywords: "pygame python game launcher",
        enabled: () => isDesktop,
        run() {
            placeholderToast();
        },
    });
});
