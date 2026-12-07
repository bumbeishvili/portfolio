// Click-to-zoom for gallery images.
//
// This is a dependency-free port of Fluidbox 2 (the jQuery plugin the Jekyll theme used). It builds the
// same DOM and toggles the same `fluidbox--*` classes, so the existing styles in styles/_plugins.scss
// drive the animation exactly as before.
//
// An open image fills the screen edge to edge in width or height. While it is open, the arrow keys and
// the two buttons at the sides of the screen show the previous or next image of the same gallery, and
// Escape closes it.

const STACK_INDEX = 1000;
const STACK_INDEX_DELTA = 10;
/** How long the mouse rests before the buttons and the pointer leave the open image, in ms. */
const IDLE_AFTER = 1000;
const RESIZE_THROTTLE = 500;

const viewport = { w: 0, h: 0 };
/** @type {Map<HTMLAnchorElement, any>} each zoomable link and its controls */
const instances = new Map();
let count = 0;
/** The image that is open or loading to open. */
let current = null;
/** The previous and next buttons, made the first time an image in a gallery opens. */
let nav = null;

const chevron = (points) =>
	`<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><polyline points="${points}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function showNav(visible) {
	if (visible && !nav) {
		nav = document.createElement('div');
		nav.className = 'fluidbox__nav';
		for (const [dir, label, points] of [
			[-1, 'Previous image', '15 5 8 12 15 19'],
			[1, 'Next image', '9 5 16 12 9 19']
		]) {
			const button = document.createElement('button');
			button.type = 'button';
			button.className = `fluidbox__nav__button fluidbox__nav__button--${dir < 0 ? 'prev' : 'next'}`;
			button.setAttribute('aria-label', label);
			button.innerHTML = chevron(points);
			button.addEventListener('click', () => step(dir));
			nav.append(button);
		}
		document.body.append(nav);
	}
	if (nav) nav.hidden = !visible;
}

/** Shows the image `dir` places after (1) or before (-1) the open one, going round at the ends. */
function step(dir) {
	const from = current;
	if (!from) return;
	const links = from.siblings();
	if (links.length < 2) return;
	const index = links.indexOf(from.link);
	const to = instances.get(links[(index + dir + links.length) % links.length]);
	from.close({ instant: true });
	to.open({ instant: true });
}

/** @param {KeyboardEvent} event */
function onKey(event) {
	if (!current || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
	if (event.key === 'Escape') current.close();
	else if (event.key === 'ArrowRight') step(1);
	else if (event.key === 'ArrowLeft') step(-1);
	else return;
	event.preventDefault();
}

// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - Idle mouse
//
// After a second without the mouse moving, the class `fluidbox-idle` on <html> hides the buttons and
// the pointer, so only the image is left; moving the mouse brings them back. On a touch screen there
// is no mouse to bring them back, so they stay.

let idleTimer;
let touch = false;
const last = { x: -1, y: -1 };

function setIdle(on) {
	document.documentElement.classList.toggle('fluidbox-idle', on);
}

/** Shows the buttons and the pointer, and hides them again after a second of rest. */
function wake() {
	clearTimeout(idleTimer);
	setIdle(false);
	if (!current || touch) return;
	idleTimer = setTimeout(() => {
		// not while a button has the keyboard focus: it would disappear under the user's hands
		if (current && !nav?.querySelector(':focus-visible')) setIdle(true);
	}, IDLE_AFTER);
}

function rest() {
	clearTimeout(idleTimer);
	setIdle(false);
}

/** @param {PointerEvent} event */
function onPointer(event) {
	touch = event.pointerType === 'touch';
	// Chrome sends a pointermove when the page scrolls or changes under a resting mouse: only a
	// real move, to a new place, counts
	if (event.type === 'pointermove' && event.clientX === last.x && event.clientY === last.y) return;
	last.x = event.clientX;
	last.y = event.clientY;
	if (current) wake();
}

/** Applies style changes at once, without the CSS transitions they would start. */
function instantly(elements, change) {
	for (const el of elements) el.style.transition = 'none';
	change();
	void elements[0].offsetWidth; // apply the change before the transitions are back
	for (const el of elements) el.style.transition = '';
}

function measureViewport() {
	viewport.w = document.documentElement.clientWidth;
	viewport.h = document.documentElement.clientHeight;
}

/** Position relative to the document. */
function offset(el) {
	const rect = el.getBoundingClientRect();
	return { top: rect.top + window.scrollY, left: rect.left + window.scrollX };
}

/** Run `fn` at most once every `delay` ms, including one trailing call. */
function throttle(delay, fn) {
	let last = 0;
	let timer;
	return () => {
		const elapsed = Date.now() - last;
		const run = () => {
			last = Date.now();
			fn();
		};
		clearTimeout(timer);
		if (elapsed > delay) run();
		else timer = setTimeout(run, delay - elapsed);
	};
}

// four decimals: two (as Fluidbox had) left the zoomed image a few pixels short of the screen's edges
const round = (n) => Math.round(10000 * n) / 10000;
const escapeUrl = (url) =>
	url.replace(/"/g, '%22').replace(/'/g, '%27').replace(/\(/g, '%28').replace(/\)/g, '%29');
// Fluidbox refuses to open URLs that contain whitespace or a plus sign.
const unsafeUrl = (url) => /[\s+]/.test(url);

/**
 * Turns `<a href="large.jpg"><img src="thumb.jpg"></a>` into a zoomable image.
 * Returns a function that removes the listeners again.
 *
 * @param {HTMLAnchorElement} link
 */
export function lightbox(link) {
	const img = link.querySelector('img');
	if (link.children.length !== 1 || link.firstElementChild !== img) return () => {};
	if (getComputedStyle(link).display === 'none' || getComputedStyle(img).display === 'none') {
		return () => {};
	}

	measureViewport();

	// --- DOM: <a><div.fluidbox__wrap><img.fluidbox__thumb><div.fluidbox__ghost><div.fluidbox__loader>
	const id = ++count;
	link.classList.add(`fluidbox__instance-${id}`, 'fluidbox--initialized', 'fluidbox--closed');

	const wrap = document.createElement('div');
	wrap.className = 'fluidbox__wrap';
	wrap.style.zIndex = STACK_INDEX - STACK_INDEX_DELTA;
	wrap.append(...link.childNodes);
	link.append(wrap);

	img.style.opacity = 1;
	img.classList.add('fluidbox__thumb');

	const ghost = document.createElement('div');
	ghost.className = 'fluidbox__ghost';
	img.after(ghost);

	const loader = document.createElement('div');
	loader.className = 'fluidbox__loader';
	loader.style.zIndex = 2;
	wrap.append(loader);

	const thumb = { natW: 0, natH: 0, w: 0, h: 0 };
	let state = null; // null: never opened, 1: open, 0: closed
	let overlay = null;
	let onCloseEnd = null;
	let destroyed = false;

	/** Where the thumbnail's content box sits inside the wrap. */
	function thumbPosition() {
		const style = getComputedStyle(img);
		const imgOffset = offset(img);
		const wrapOffset = offset(wrap);
		return {
			top: imgOffset.top - wrapOffset.top + parseInt(style.borderTopWidth) + parseInt(style.paddingTop),
			left: imgOffset.left - wrapOffset.left + parseInt(style.borderLeftWidth) + parseInt(style.paddingLeft)
		};
	}

	function measure() {
		const style = getComputedStyle(img);
		thumb.natW = img.naturalWidth;
		thumb.natH = img.naturalHeight;
		thumb.w = parseFloat(style.width) || 0;
		thumb.h = parseFloat(style.height) || 0;

		const { top, left } = thumbPosition();
		ghost.style.width = `${thumb.w}px`;
		ghost.style.height = `${thumb.h}px`;
		ghost.style.top = `${top}px`;
		ghost.style.left = `${left}px`;
	}

	/**
	 * Scale and move the ghost so the image fills the viewport: edge to edge in width or in height,
	 * whichever it meets first, also when the file is smaller than the screen.
	 */
	function compute() {
		const { natW, natH, w, h } = thumb;
		const imageRatio = natW / natH;
		const viewportRatio = viewport.w / viewport.h;

		let scaleX, scaleY, scale;
		if (viewportRatio > imageRatio) {
			scaleY = viewport.h / h;
			scaleX = (natW * ((h * scaleY) / natH)) / w;
			scale = scaleY;
		} else {
			scaleX = viewport.w / w;
			scaleY = (natH * ((w * scaleX) / natW)) / h;
			scale = scaleX;
		}

		const imgOffset = offset(img);
		const wrapOffset = offset(wrap);
		const y = window.scrollY - imgOffset.top + 0.5 * (h * (scale - 1)) + 0.5 * (viewport.h - h * scale);
		const x = 0.5 * (w * (scale - 1)) + 0.5 * (viewport.w - w * scale) - imgOffset.left;
		const transform = `translate(${round(x)}px,${round(y)}px) scale(${round(scaleX)},${round(scaleY)})`;

		ghost.style.transform = transform;
		ghost.style.top = `${imgOffset.top - wrapOffset.top}px`;
		ghost.style.left = `${imgOffset.left - wrapOffset.left}px`;
		loader.style.transform = transform;
	}

	/**
	 * Zooms the image to fill the screen. `instant` is for arriving from the previous or next image:
	 * the white overlay is already up, and the image appears in place without zooming.
	 */
	function open({ instant = false } = {}) {
		state = 1;
		current = api;
		if (!instant) wake();
		if (onCloseEnd) {
			ghost.removeEventListener('transitionend', onCloseEnd);
			onCloseEnd = null;
		}
		for (const other of instances.values()) if (other !== api && other.isOpened()) other.close();

		if (instant) reveal();

		overlay = document.createElement('div');
		overlay.className = 'fluidbox__overlay';
		overlay.style.zIndex = -1;
		wrap.append(overlay);
		if (instant) {
			instantly([overlay, wrap], () => {
				overlay.style.opacity = 1;
				wrap.style.zIndex = STACK_INDEX + STACK_INDEX_DELTA;
			});
		}

		link.classList.remove('fluidbox--closed');
		link.classList.add('fluidbox--loading');

		const src = img.getAttribute('src');
		if (unsafeUrl(src)) return close();

		ghost.style.backgroundImage = `url(${escapeUrl(src)})`;
		ghost.style.opacity = 1;
		measure();

		// Load the full-size image, then zoom.
		const full = new Image();
		const loaded = () => {
			// closed, or another image shown, before this one finished loading
			if (destroyed || state !== 1) return;
			link.classList.remove('fluidbox--loading');
			link.classList.add('fluidbox--opened', 'fluidbox--loaded');
			if (unsafeUrl(full.src)) return close({ error: true });

			const zoom = () => {
				wrap.style.zIndex = STACK_INDEX + STACK_INDEX_DELTA;
				ghost.style.backgroundImage = `url(${escapeUrl(full.src)})`;
				thumb.natW = full.naturalWidth;
				thumb.natH = full.naturalHeight;
				compute();
				img.style.opacity = 0;
				document.querySelectorAll('.fluidbox__overlay').forEach((el) => (el.style.opacity = 1));
			};
			if (instant) instantly([ghost, wrap, loader], zoom);
			else zoom();
			showNav(siblings().length > 1);
		};
		full.onload = loaded;
		full.onerror = () => close({ error: true });
		full.src = link.getAttribute('href');
		// When switching images, one already in the browser's memory (it usually is: the gallery shows the
		// same file) goes up at once, with no flash of the small one while waiting for the load event.
		// A click waits for the event, so the overlay gets a frame at nothing and fades in.
		if (instant && full.complete && full.naturalWidth) {
			full.onload = null;
			loaded();
		}
	}

	/**
	 * Zooms the image back into the page. `instant` is for leaving it for the previous or next image:
	 * it goes back at once and the overlay stays up for the next one.
	 */
	function close({ error = false, instant = false } = {}) {
		if (!state) return;
		state = 0;
		if (current === api) current = null;
		if (!instant) {
			showNav(false);
			rest();
		}

		link.classList.remove('fluidbox--opened', 'fluidbox--loaded', 'fluidbox--loading');
		link.classList.add('fluidbox--closed');

		const closing = overlay;
		onCloseEnd = () => {
			onCloseEnd = null;
			ghost.style.opacity = 0;
			img.style.opacity = 1;
			closing?.remove();
			wrap.style.zIndex = STACK_INDEX - STACK_INDEX_DELTA;
		};
		const shrink = () => {
			const { top, left } = thumbPosition();
			ghost.style.transform = 'translate(0,0) scale(1,1)';
			ghost.style.top = `${top}px`;
			ghost.style.left = `${left}px`;
			loader.style.transform = 'none';
		};

		if (instant) {
			instantly([ghost, wrap, loader], () => {
				shrink();
				onCloseEnd();
			});
			return;
		}
		shrink();
		ghost.addEventListener('transitionend', onCloseEnd, { once: true });
		if (error) ghost.dispatchEvent(new Event('transitionend'));
		if (closing) closing.style.opacity = 0;
	}

	/** Scrolls the page, under the overlay, so this image's place in the gallery is on screen and
	 * closing it zooms it back to where it can be seen. */
	function reveal() {
		const rect = img.getBoundingClientRect();
		if (rect.top >= 0 && rect.bottom <= viewport.h) return;
		window.scrollTo(window.scrollX, window.scrollY + rect.top - (viewport.h - rect.height) / 2);
	}

	/** The zoomable images of this gallery, in page order. */
	function siblings() {
		const gallery = link.closest('.gallery__wrap');
		if (!gallery) return [link];
		return [...gallery.querySelectorAll('.gallery__item__link')].filter((other) => instances.get(other)?.isReady());
	}

	function onClick(event) {
		event.preventDefault();
		if (state) close();
		else open();
	}

	const isOpen = () => link.classList.contains('fluidbox--opened');
	const update = () => {
		measureViewport();
		measure();
		if (isOpen()) compute();
	};

	// After a resize the page keeps moving for a while: the gallery grid waits 100 ms before it moves
	// its images, and the layout eases into place. An open image is centred again on every frame until
	// its place in the page has stopped moving, so it does not end up off the screen.
	let following = 0;
	function follow() {
		cancelAnimationFrame(following);
		const until = performance.now() + 2000;
		let before = '';
		let still = 0;
		const tick = () => {
			if (destroyed || !isOpen()) return;
			instantly([ghost, loader], update);
			const r = img.getBoundingClientRect();
			const now = [r.left, r.top, r.width, r.height, window.scrollY].join();
			still = now === before ? still + 1 : 0;
			before = now;
			if (still < 10 && performance.now() < until) following = requestAnimationFrame(tick);
		};
		following = requestAnimationFrame(tick);
	}

	const throttled = throttle(RESIZE_THROTTLE, () => !destroyed && update());
	const onResize = () => (isOpen() ? follow() : throttled());

	let isReady = false;
	function ready() {
		if (destroyed) return;
		measure();
		link.addEventListener('click', onClick);
		link.classList.add('fluidbox--ready');
		window.addEventListener('resize', onResize);
		isReady = true;
	}

	const api = {
		link,
		open,
		close,
		siblings,
		isReady: () => isReady,
		isOpened: () => link.classList.contains('fluidbox--opened')
	};
	if (!instances.size) {
		document.addEventListener('keydown', onKey);
		document.addEventListener('pointermove', onPointer, { passive: true });
		document.addEventListener('pointerdown', onPointer, { capture: true, passive: true });
	}
	instances.set(link, api);

	const size = getComputedStyle(img);
	if (parseFloat(size.width) > 0 && parseFloat(size.height) > 0) {
		ready();
	} else {
		const probe = new Image();
		probe.onload = ready;
		probe.src = img.getAttribute('src');
	}

	return () => {
		destroyed = true;
		instances.delete(link);
		if (current === api) {
			current = null;
			showNav(false);
			rest();
		}
		if (!instances.size) {
			document.removeEventListener('keydown', onKey);
			document.removeEventListener('pointermove', onPointer);
			document.removeEventListener('pointerdown', onPointer, { capture: true });
			nav?.remove();
			nav = null;
		}
		link.removeEventListener('click', onClick);
		window.removeEventListener('resize', onResize);
	};
}
