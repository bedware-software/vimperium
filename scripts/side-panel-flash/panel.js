// A heavy bundle: nothing painted for a while, then the page's own dark background.
const end = Date.now() + 1200
while (Date.now() < end) {}
document.documentElement.style.background = '#262624'
