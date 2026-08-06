/* Light/dark toggle.

   The `is-dark-mode` class on <html> is set before first paint by the inline
   script in default.hbs — this only handles clicks and system changes, so it
   must stay in sync with the resolution order documented there:
   stored preference > system preference (light backgrounds only). */
function colorScheme() {
    const STORAGE_KEY = 'color-scheme';
    const root = document.documentElement;
    const toggle = document.querySelector('.gh-color-scheme-toggle');
    if (!toggle) return;

    const read = function () {
        try {
            return localStorage.getItem(STORAGE_KEY);
        } catch (e) {
            return null;
        }
    };

    const apply = function (dark) {
        root.classList.toggle('is-dark-mode', dark);
        toggle.setAttribute('aria-pressed', dark ? 'true' : 'false');
    };

    apply(root.classList.contains('is-dark-mode'));

    toggle.addEventListener('click', function () {
        const dark = !root.classList.contains('is-dark-mode');
        apply(dark);
        try {
            localStorage.setItem(STORAGE_KEY, dark ? 'dark' : 'light');
        } catch (e) {
            /* Private browsing or a full quota — the choice just doesn't persist */
        }
    });

    /* Keep following the system setting until the visitor picks a side */
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function (event) {
        if (read()) return;
        apply(event.matches && !root.classList.contains('has-light-text'));
    });
}
