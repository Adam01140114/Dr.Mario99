/**
 * Invite someone: the phone's share sheet, or the link copied on a computer. The ?ref= shows
 * who it brought in on the stats page (analytics.js).
 */
window.shareGame = async (ref, button) => {
    // Running on this computer: friends can't open localhost, so the game's own address
    const local = /^(localhost|127\.|\[::1\])/.test(location.hostname)
    const home = local ? new URL(document.querySelector('link[rel=canonical]').href).origin : location.origin
    const url = `${home}/?ref=${ref}`
    const text = 'Dr. Mario like never before: up to 20 players on one TV, with your phones as controllers. Free, no download.'
    const label = button.textContent
    try {
        // (the share sheet only opens for a click or a tap, not a controller)
        if (navigator.share && !document.body.classList.contains('pad-nav')) return await navigator.share({ title: document.title, text, url })
        await navigator.clipboard.writeText(url)
        button.textContent = '✅ LINK COPIED'
    } catch (e) {
        if (e && e.name === 'AbortError') return // they closed the share sheet
        button.textContent = url
        return
    }
    setTimeout(() => { button.textContent = label }, 1800)
}
