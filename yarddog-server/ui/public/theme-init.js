try {
    const ydTheme = localStorage.getItem("yarddog-theme");
    if (ydTheme === "dark" || ydTheme === "light") {
        document.documentElement.dataset.theme = ydTheme;
    }
    if (localStorage.getItem("yarddog-rail") === "collapsed") {
        document.documentElement.dataset.rail = "collapsed";
    }
}
catch {
    // localStorage may be disabled by browser privacy settings
}
