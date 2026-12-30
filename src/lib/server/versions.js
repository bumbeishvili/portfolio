import { createHash } from 'node:crypto';
import fs from 'node:fs';

// Browsers keep a picture or clip for a week (static/_headers) and don't ask for it again while its
// address is the same. Here each address gets a short code made from the file's content, so a
// replaced file has a new address and every visitor sees it at once.

const versions = new Map();

/** The address of a file in static/images with its version: "/images/a.mp4" -> "/images/a.mp4?v=1a2b3c4d". */
export function versioned(address) {
	if (!address?.startsWith('/images/')) return address;
	if (!versions.has(address)) {
		const file = 'static' + decodeURI(address);
		// a missing file keeps its address, and the build reports it
		const version = fs.existsSync(file) ? createHash('md5').update(fs.readFileSync(file)).digest('hex').slice(0, 8) : '';
		versions.set(address, version ? `${address}?v=${version}` : address);
	}
	return versions.get(address);
}

/** The same for every picture and clip in the HTML of a page. */
export const versionedHtml = (html) =>
	html.replace(/\b(src|poster)=(["'])(\/images\/[^"'?#]+)\2/g, (match, name, quote, address) => `${name}=${quote}${versioned(address)}${quote}`);
