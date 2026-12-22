/**
 * DR. MARIO 99 - THE MENUS WITH A GAME CONTROLLER
 * ================================================
 *
 * Every screen of the page can be used with a controller, from its first
 * button press: the start screen, how to play, MULTIPLAYER and its rooms, FREE
 * PLAY, the TV Room's lobby, RULES, the result screens and REPLAYS.
 *
 *   D-pad / left stick   move the yellow box (held: keeps going)
 *   A                    press it
 *   B                    back (LEAVE ROOM, or CANCEL on a TV Room, is only
 *                        pointed at: A leaves)
 *   +                    START, on a screen that has one; otherwise like A
 *   right stick          scroll
 *   a number (VIRUSES)   ◀ ▶ change it
 *   a name or room code  A opens letters to pick from (B deletes one, + is DONE)
 *
 * gamepad.js reads the controllers and calls readMenus() with them once a frame.
 * Which screen is up is worked out from the page (SCREENS), so a new screen only
 * needs a line there. Any controller moves the box. In the TV Room, A stays
 * what it is there for a player's own controller (READY, REMATCH, "this one is
 * mine") unless that controller has just been moving the box.
 *
 * Marks in the HTML: data-pad-skip = not for a controller (it needs a real
 * click: Chrome's device list).
 */

"use strict"

const $ = id => document.getElementById(id)
const FIRST_REPEAT = 420      // holding a direction: the next step after this...
const REPEAT = 110            // ...then this often
const SETTLE = 250            // a screen is up this long before A counts, so a double tap doesn't press the next screen's button too
const MESSAGE_DELAY = 1000    // a result is up this long before A presses its button, so mashing A doesn't hit EXIT
const TV_BOX_MS = 8000        // TV Room: the box goes away again when it hasn't moved for this long
const STICK = 0.5
const BUTTON = { up: 12, down: 13, left: 14, right: 15, plus: 9 }

/**
 * Topmost first. first: where the box starts; back: what B presses (ask: only points at it); start: what + presses;
 * follow: it starts where the page puts the cursor; keep: it's where you left it when you come back to this screen
 */
const SCREENS = [
    { find: () => $('padKeys'), first: '.pad-key', keys: true },
    { find: () => document.querySelector('.alert-overlay'), message: true },
    { find: () => $('rulesOverlay'), first: '#rulesClose', back: '#rulesClose' },
    { find: () => $('controlPicker'), first: '#playGamepad', back: '#controlBack' },
    { find: () => $('padConnect'), first: '#padStart', back: '#padBack', start: '#padStart' },
    { find: () => $('mpMenu'), first: '#mpCreate', back: '#mpBack', follow: true },
    { find: () => $('partyLobby'), first: '#partyStart, #partyAddCpu, #partyCopy', back: '#partyLeave', ask: true, start: '#partyStart' },
    { find: () => $('freeMode'), first: '#freeSolo', back: '#freeModeBack' },
    { find: () => $('freeSearch'), first: '#freeCancel', back: '#freeCancel' },
    { find: () => $('tvLobby'), first: '#tvAddCpu, #tvCancel', back: '#tvCancel', ask: true, start: '#tvStart', tv: true },
    { find: () => !inGame() && $('playbuttons'), first: '#freePlay', keep: true },
    // replays.html
    { find: () => $('playerView'), first: '#playButton', back: '#backLink' },
    { find: () => $('playerView') && $('list'), first: 'a', back: '#backLink', keep: true },
]

const menu = window.padMenu = {
    screen: null,        // the screen the box is on (its element), since when
    since: 0,
    box: null,           // the button or field in the box, and where it was (it may be redrawn)
    at: null,
    owner: null,         // the controller that used it last (single player plays with that one), and when
    movedAt: 0,
    held: new Map(),     // controller key -> what was down last time
    repeat: new Map(),   // ...-> { dir, next }
    using: false,        // the box shows (hidden again by the mouse)
    last: new Map(),     // screen -> where the box was on it
    wake: () => show(true), // show the box before anything is pressed
}

const inGame = () => document.body.classList.contains('in-game') || ['game1', 'game2'].some(id => $(id) && !$(id).classList.contains('hidden'))
const shown = el => !!el && !el.classList.contains('hidden') && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
const current = () => {
    for (const s of SCREENS) {
        const el = s.find()
        if (shown(el)) return { ...s, el }
    }
    return null
}

/** Is a menu up (as of this frame's readMenus)? Then a controller moves its box, not the pills (gamepad.js) */
export function menuOpen() {
    return !!menu.screen
}

/** What the box can go on */
function choices(screen) {
    return [...screen.el.querySelectorAll('button, a[href], input, select, summary')]
        .filter(el => !el.disabled && !el.closest('[data-pad-skip], [aria-hidden="true"]') && shown(el))
}

function firstOf(screen, list) {
    for (const selector of (screen.first || '').split(',').map(s => s.trim()).filter(Boolean)) {
        const el = list.find(e => e.matches(selector))
        if (el) return el
    }
    return list[0] || null
}

const middle = r => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 })

function point(el) {
    for (const old of document.querySelectorAll('[data-pad-box]')) if (old !== el) old.removeAttribute('data-pad-box')
    menu.box = el
    if (!el) return
    el.setAttribute('data-pad-box', '')
    menu.last.set(menu.screen, el)
    if (document.activeElement !== el) el.focus({ preventScroll: true })
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    menu.at = el.getBoundingClientRect()
}

/** The nearest choice that way; straight ahead counts for more than off to the side */
function toward(dir, from, list) {
    const across = dir === 'left' || dir === 'right'
    const sign = dir === 'left' || dir === 'up' ? -1 : 1
    let best = null
    let bestScore = Infinity
    for (const el of list) {
        const r = el.getBoundingClientRect()
        const [near, far, lo, hi, fromLo, fromHi, edge, fromEdge] = across
            ? [r.left, r.right, r.top, r.bottom, from.top, from.bottom, sign > 0 ? r.left : r.right, sign > 0 ? from.right : from.left]
            : [r.top, r.bottom, r.left, r.right, from.left, from.right, sign > 0 ? r.top : r.bottom, sign > 0 ? from.bottom : from.top]
        const middleOf = (near + far) / 2
        const fromMiddle = across ? (from.left + from.right) / 2 : (from.top + from.bottom) / 2
        if ((middleOf - fromMiddle) * sign <= 2) continue
        const ahead = Math.max(0, (edge - fromEdge) * sign)
        const aside = Math.max(0, lo - fromHi, fromLo - hi)          // 0 when they overlap
        if (across && aside > 0 && ahead < aside) continue           // ◀ ▶ stay on the row
        const score = ahead + aside * 3 + Math.abs((lo + hi) / 2 - (fromLo + fromHi) / 2) * 0.2
        if (score < bestScore) [best, bestScore] = [el, score]
    }
    return best
}

function show(on) {
    if (menu.using === on) return
    menu.using = on
    document.body.classList.toggle('pad-nav', on)
    if (on && menu.box) point(menu.box)
}

/** The box is where it should be: on this screen, on something that's still there */
function settle(screen) {
    const list = choices(screen)
    if (menu.screen !== screen.el) {
        menu.screen = screen.el
        menu.since = performance.now()
        menu.box = screen.keep && menu.last.get(screen.el) || screen.follow && list.find(el => el === document.activeElement) || null
        menu.at = null
        if (menu.box && menu.using) point(menu.box)
    }
    if (!menu.using && screen.follow && list.includes(document.activeElement)) menu.box = document.activeElement
    if (menu.box && list.includes(menu.box)) {
        // The page moved the focus itself (JOIN ROOM goes to the code): the box goes along
        const active = document.activeElement
        const opening = !screen.follow && performance.now() - menu.since < 300 // screens opened with the mouse start elsewhere
        if (menu.using && active !== menu.box && list.includes(active)) point(opening ? menu.box : active)
        return list
    }
    let next = null
    if (menu.at && list.length) { // it was redrawn or went away: whatever is there now
        const from = middle(menu.at)
        const far = el => { const m = middle(el.getBoundingClientRect()); return Math.hypot(m.x - from.x, m.y - from.y) }
        next = list.reduce((a, b) => (far(b) < far(a) ? b : a))
    }
    menu.box = next || firstOf(screen, list)
    if (menu.using) point(menu.box)
    return list
}

function step(screen, dir, key) {
    const list = settle(screen)
    menu.owner = key
    menu.movedAt = performance.now()
    if (!menu.using) return show(true) // the first press only shows where the box is
    const box = menu.box
    if (!box) return
    if (box.matches('input[type=number]') && (dir === 'left' || dir === 'right')) return changeNumber(box, dir === 'right' ? 1 : -1)
    if (box.matches('input[type=range]') && (dir === 'left' || dir === 'right')) return changeNumber(box, (dir === 'right' ? 1 : -1) * Math.max(1, (box.max - box.min) / 50))
    if (box.matches('select') && (dir === 'left' || dir === 'right')) {
        const to = box.selectedIndex + (dir === 'right' ? 1 : -1)
        if (to >= 0 && to < box.options.length) {
            box.selectedIndex = to
            box.dispatchEvent(new Event('change', { bubbles: true }))
        }
        return
    }
    const next = toward(dir, box.getBoundingClientRect(), list.filter(el => el !== box))
    if (next) point(next)
    else if (dir === 'up' || dir === 'down') scroll(screen, dir === 'down' ? 120 : -120)
}

function changeNumber(input, by) {
    const min = input.min === '' ? -Infinity : +input.min
    const max = input.max === '' ? Infinity : +input.max
    const value = Math.min(max, Math.max(min, (parseFloat(input.value) || 0) + by))
    if (value === +input.value) return
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
}

function press(screen, key) {
    settle(screen)
    menu.owner = key
    menu.movedAt = performance.now()
    if (performance.now() - menu.since < (screen.message ? MESSAGE_DELAY : SETTLE)) return
    if (!menu.using) {
        show(true)
        if (!screen.message) return // the first press shows the box; on a result there's nothing else to do
    }
    const box = menu.box
    if (!box) return
    if (box.matches('input:not([type=number]):not([type=range]):not([type=checkbox])')) return openKeys(box)
    if (box.matches('input[type=number], input[type=range], select')) return
    box.click()
}

function back(screen, key) {
    if (screen.keys) return keyDelete()
    if (screen.message && performance.now() - menu.since < MESSAGE_DELAY) return
    const el = screen.back && document.querySelector(screen.back)
    if (!shown(el)) return
    if (!screen.ask) return el.click()
    menu.owner = key
    menu.movedAt = performance.now()
    settle(screen)
    show(true)
    point(el)
}

function plus(screen, key) {
    if (screen.keys) return closeKeys()
    const el = screen.start && screen.el.querySelector(screen.start)
    if (shown(el) && !el.disabled) return el.click()
    if (!screen.tv) press(screen, key)
}

function scroll(screen, by) {
    let el = menu.box && screen.el.contains(menu.box) ? menu.box : screen.el
    while (el && el !== document.documentElement) {
        if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return void (el.scrollTop += by)
        el = el.parentElement
    }
    const inside = [...screen.el.querySelectorAll('.rules-modal, .alert-modal')].find(e => e.scrollHeight > e.clientHeight + 1)
    if (inside) inside.scrollTop += by
    else window.scrollBy(0, by)
}

/* ---------- Letters for a name or a room code ---------- */

let typing = null // the field being filled in

function openKeys(input) {
    typing = input
    const code = input.classList.contains('mp-code') // a room code is 4 letters
    const rows = code ? ['ABCDEFG', 'HIJKLMN', 'OPQRSTU', 'VWXYZ'] : ['1234567890', 'ABCDEFGHIJ', 'KLMNOPQRST', "UVWXYZ-'.!"]
    const el = document.createElement('div')
    el.id = 'padKeys'
    el.className = 'pad-keys'
    el.innerHTML = `<div class="pad-keys-panel"><div class="pad-keys-title">${code ? 'ROOM CODE' : 'YOUR NAME'}</div><div class="pad-keys-text"></div>`
        + rows.map(row => '<div class="pad-keys-row">' + [...row].map(c => `<button type="button" class="pad-key" data-c="${c}">${c}</button>`).join('') + '</div>').join('')
        + '<div class="pad-keys-row">' + (code ? '' : '<button type="button" class="pad-key wide" data-c=" ">SPACE</button>')
        + '<button type="button" class="pad-key wide" data-do="delete">⌫ DELETE</button><button type="button" class="pad-key wide done" data-do="done">✔ DONE</button></div>'
        + '<div class="pad-keys-hint">A = PICK &nbsp; B = DELETE &nbsp; + = DONE</div></div>'
    el.addEventListener('click', (e) => {
        const key = e.target.closest('.pad-key')
        if (!key) return void (e.target === el && closeKeys())
        if (key.dataset.do === 'delete') return keyDelete()
        if (key.dataset.do === 'done') return closeKeys()
        if (typing.maxLength > 0 && typing.value.length >= typing.maxLength) return
        typing.value += key.dataset.c
        showTyped()
        if (code && typing.value.length === typing.maxLength) closeKeys() // all 4 letters: on to JOIN
    })
    document.body.appendChild(el)
    if (code) typing.value = ''
    showTyped()
}

function showTyped() {
    document.querySelector('.pad-keys-text').textContent = typing.value + (typing.value.length < typing.maxLength ? '_' : '')
    typing.dispatchEvent(new Event('input', { bubbles: true }))
}

function keyDelete() {
    if (!typing.value) return closeKeys()
    typing.value = typing.value.slice(0, -1)
    showTyped()
}

function closeKeys() {
    const input = typing
    $('padKeys').remove()
    typing = null
    input.dispatchEvent(new Event('change', { bubbles: true }))
    // On to what the field is for
    const join = shown($('mpJoinGo')) && $('mpCode').value.length === 4 // typed in, or from an invite
    const next = join ? $('mpJoinGo') : input.id === 'mpName' ? $('mpCreate') : input
    menu.screen = null
    settle(current())
    point(next)
}

/* ---------- Every frame, from gamepad.js ---------- */

/** list: [{ key, gamepad, a, b }] (a, b: which buttons those are). Returns the keys of the controllers whose A was used here */
export function readMenus(list) {
    const used = new Set()
    const screen = current()
    if (!screen) {
        menu.screen = null
        menu.box = null
        menu.at = null
        show(false)
        for (const { key, gamepad, a, b } of list) menu.held.set(key, downNow(gamepad, a, b))
        return used
    }
    settle(screen)
    const now = performance.now()
    const tv = screen.tv || (screen.message && document.body.classList.contains('tv-mode'))
    if (tv && menu.using && now - menu.movedAt > TV_BOX_MS) show(false)
    for (const { key, gamepad, a, b } of list) {
        const before = menu.held.get(key)
        const down = downNow(gamepad, a, b)
        menu.held.set(key, down)
        if (!before) { // just appeared: the press that woke it up only shows the box
            if (!tv && gamepad.buttons.some(button => button.pressed)) show(true)
            continue
        }
        const pressed = name => down.has(name) && !before.has(name)
        const dir = ['up', 'down', 'left', 'right'].find(d => down.has(d))
        const r = menu.repeat.get(key)
        if (!dir) menu.repeat.delete(key)
        else if (!r || r.dir !== dir) {
            menu.repeat.set(key, { dir, next: now + FIRST_REPEAT })
            step(screen, dir, key)
        } else if (now >= r.next) {
            r.next = now + REPEAT
            step(screen, dir, key)
        }
        const y = gamepad.axes[3] || 0
        if (Math.abs(y) > 0.25) scroll(screen, y * 14)
        if (pressed('a')) {
            // TV Room: a player's own controller says READY / REMATCH, one that's being waited for is claimed
            const theirs = tv && window.tvHost && window.tvHost.wantsA && window.tvHost.wantsA(key)
            if (!theirs || (theirs !== 'claim' && menu.using && menu.owner === key)) {
                used.add(key)
                press(screen, key)
            }
        } else if (pressed('b')) back(screen, key)
        else if (pressed('plus') && !(tv && screen.message)) plus(screen, key)
        const after = current()
        if (!after || after.el !== screen.el) break // that press went to another screen: the rest next time
    }
    for (const key of [...menu.held.keys()]) if (!list.some(c => c.key === key)) { menu.held.delete(key); menu.repeat.delete(key) }
    return used
}

function downNow(gamepad, a, b) {
    const is = i => !!(gamepad.buttons[i] && gamepad.buttons[i].pressed)
    const [x = 0, y = 0] = gamepad.axes
    const down = new Set()
    if (is(a)) down.add('a')
    if (is(b)) down.add('b')
    if (is(BUTTON.plus)) down.add('plus')
    const sideways = Math.abs(x) > Math.abs(y)
    if (is(BUTTON.up) || (!sideways && y < -STICK)) down.add('up')
    if (is(BUTTON.down) || (!sideways && y > STICK)) down.add('down')
    if (is(BUTTON.left) || (sideways && x < -STICK)) down.add('left')
    if (is(BUTTON.right) || (sideways && x > STICK)) down.add('right')
    return down
}

// The mouse or a finger takes over: no box until a controller is used again
let mouse = null
addEventListener('mousemove', (e) => {
    if (mouse && Math.hypot(e.screenX - mouse.x, e.screenY - mouse.y) > 6) show(false)
    mouse = { x: e.screenX, y: e.screenY }
})
addEventListener('pointerdown', () => show(false))

const style = document.createElement('style')
style.textContent = `
body.pad-nav, body.pad-nav * { cursor: none !important; }
body.pad-nav [data-pad-box] { outline: 5px solid #ffd60a !important; outline-offset: 4px; box-shadow: 0 0 26px rgba(255, 214, 10, 0.75) !important; transition: none !important; }
body.pad-nav label:has(input[type=number][data-pad-box])::after { content: '◀ ▶'; margin-left: 10px; color: #ffd60a; }
.pad-keys { position: fixed; inset: 0; z-index: 5000; display: flex; align-items: center; justify-content: center; background: rgba(0, 0, 20, 0.8); }
.pad-keys-panel { padding: 26px 30px; border: 4px solid #00ffff; border-radius: 20px; background: linear-gradient(145deg, #1a1a2e, #16213e); box-shadow: 0 0 40px rgba(0, 255, 255, 0.4); font-family: 'Press Start 2P', cursive; color: #fff; text-align: center; }
.pad-keys-title { color: #9fb3ff; font-size: 14px; }
.pad-keys-text { min-height: 1.4em; margin: 16px 0 20px; font-size: 28px; line-height: 1.4; color: #ffd60a; white-space: pre; }
.pad-keys-row { display: flex; justify-content: center; gap: 10px; margin-top: 10px; }
.pad-key { min-width: 52px; height: 52px; padding: 0 8px; border: 2px solid rgba(255, 255, 255, 0.25); border-radius: 10px; background: rgba(255, 255, 255, 0.07); color: #fff; font: 18px 'Press Start 2P', cursive; cursor: pointer; }
.pad-key.wide { padding: 0 18px; font-size: 13px; }
.pad-key.done { border-color: #00ff66; color: #00ff66; }
.pad-keys-hint { margin-top: 20px; font-size: 10px; color: #9fb3ff; }
@media (max-width: 680px) { .pad-keys-panel { padding: 14px; } .pad-keys-row { gap: 5px; } .pad-key { min-width: 0; flex: 1 1 30px; height: 40px; padding: 0 2px; font-size: 13px; } }
`
document.head.appendChild(style)
