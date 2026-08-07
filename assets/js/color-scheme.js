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

    /* Ghost's comments-ui runs in an iframe the theme cannot style. Left on its
       default `auto`, it decides light or dark *once* at mount, by reading the
       computed `color` of the element it was rendered into — .gh-comments — and
       treating a light text color as a dark page. That reading is correct on
       first paint, and it re-runs only for a MutationObserver watching `class`
       and `style` on that same element. This class is what that observer is
       for: without it, toggling the scheme leaves the comments box in the mode
       the page loaded in — a white slab at the end of every post in dark mode.
       The class name is not styled anywhere and does not need to be; the
       computed color it re-reads is already correct by the time it fires. */
    const syncComments = function (dark) {
        const boxes = document.querySelectorAll('.gh-comments');
        for (let i = 0; i < boxes.length; i++) {
            boxes[i].classList.toggle('is-dark-mode', dark);
        }
    };

    const apply = function (dark) {
        root.classList.toggle('is-dark-mode', dark);
        toggle.setAttribute('aria-pressed', dark ? 'true' : 'false');
        syncComments(dark);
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
