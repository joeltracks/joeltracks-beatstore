// Audio envelopes are sampled at 100 Hz. Keep lookup bounds safe at both ends of a selection.
export function renderer(track, logo, db) {
	const title = track.title, upper = title.toUpperCase(), genre = track.genre.replace(/ Beats$/, "");
	const key = (track.key || "").replace("#", "♯"), tempo = track.bpm + " BPM";
	const words = upper.split(/\s+/), cut = Math.ceil(words.length / 2);
	const first = words.slice(0, cut).join(" "), last = words.slice(cut).join(" ");
	const clock = (t) => [Math.floor(t / 60), Math.floor(t % 60)].map((n) => String(n).padStart(2, "0")).join(":");
	const level = (i) => db[Math.max(0, Math.min(db.length - 1, Math.floor(i)))];
	let start, duration;
	let W, H, V, K, c, canvas, base, disc, seed, pts, moonX, moonY, sea, noise, stamp;
	const TAU = 2 * Math.PI, { sin, cos, pow, abs, sqrt } = Math, white = "#edf7f8", mint = "#6ce4d4", ink = "#141219", red = "#e94322", cream = "#ffecc4";
	function rand() {
		seed = seed * 16807 % 2147483647;
		return seed / 2147483647;
	}
	function create(w, h) {
		let a = document.createElement("canvas");
		a.width = w;
		a.height = h;
		return a;
	}
	function fill(col, x = 0, y = 0, w = W, h = H) {
		c.fillStyle = col;
		c.fillRect(x, y, w, h);
	}
	function dot(x, y, r, col) {
		c.fillStyle = col;
		c.beginPath();
		c.arc(x, y, r, 0, TAU);
		c.fill();
	}
	function line(x, y, X, Y, col, w = 1) {
		c.strokeStyle = col;
		c.lineWidth = w;
		c.beginPath();
		c.moveTo(x, y);
		c.lineTo(X, Y);
		c.stroke();
	}
	function grad(x, y, r, cols) {
		let g = c.createRadialGradient(x, y, 0, x, y, r);
		cols.forEach((col, i) => g.addColorStop(i / (cols.length - 1), col));
		return g;
	}
	function glow(x, y, r, col) {
		fill(grad(x, y, r, [col, col.slice(0, 7) + "00"]), x - r, y - r, r * 2, r * 2);
	}
	function text(str, x, y, size, font = "pop", color = white, al = "left", spacing = 0, limit = W) {
		c.save();
		c.font = font.startsWith("italic") ? "italic " + size + "px " + font.slice(7) : size + "px " + font;
		c.letterSpacing = spacing + "px";
		c.textAlign = al;
		c.fillStyle = color;
		c.fillText(str, x, y, limit);
		c.restore();
	}
	function tilted(s, x, y, size, color, align = "left", max = W) {
		c.save();
		c.translate(x, y);
		c.transform(1, 0, -.13, 1, 0, 0);
		text(s, 0, 0, size, "brand", color, align, -size * .022, max);
		c.restore();
	}
	function mark(x, y, w, color) {
		c.save();
		c.translate(x, y);
		c.drawImage(color === ink ? stamp : logo, 0, 0, w, w * .1875);
		c.restore();
	}
	function smooth(f) {
		f = Math.min(1, Math.max(0, f));
		return f * f * (3 - 2 * f);
	}
	function msg(t, items, fn) {
		let a = items.findLastIndex((r) => t >= r[0]);
		if (a < 0) return;
		let f = smooth((t - items[a][0]) / .42), o = 1 - smooth((t - (items[a + 1]?.[0] ?? 19) + .32) / .32);
		c.save();
		c.globalAlpha = f * o;
		c.translate(0, (1 - f) * 18 - (1 - o) * 12);
		fn(items[a][1]);
		c.restore();
	}
	function setup(k, v) {
		K = k;
		V = v;
		W = v ? 720 : 1280;
		H = v ? 1280 : 720;
		seed = 77;
		canvas = create(W, H);
		base = create(W, H);
		c = base.getContext("2d");
		stamp = create(768, 144);
		let st = stamp.getContext("2d");
		st.drawImage(logo, 0, 0, 768, 144);
		st.globalCompositeOperation = "source-in";
		st.fillStyle = ink;
		st.fillRect(0, 0, 768, 144);
		pts = Array.from({ length: 1700 }, () => [
			rand(),
			rand(),
			rand(),
			rand()
		]);
		if (K === "A") oceanBase();
		if (K === "B") vinylBase();
		if (K === "C") silkBase();
		noise = create(480, 480);
		let n = noise.getContext("2d"), buf = n.createImageData(480, 480);
		for (let i = 0; i < buf.data.length; i += 4) {
			let g = rand() * 255;
			buf.data.set([
				g,
				g,
				g,
				255
			], i);
		}
		n.putImageData(buf, 0, 0);
		c = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
	}
	function draw(t, offset, len) {
		start = offset;
		duration = len;
		const b = t * track.bpm / 60, idx = Math.round(start * 100 + t * 100), u = t / duration;
		let levels = [
			0,
			0,
			0,
			0
		];
		for (let j = 0; j < 14; j++) for (let l = 0; l < 4; l++) levels[l] += level(idx - j)[l] * (14 - j) / 105;
		let [bass, mid, high, vol] = levels;
		c.drawImage(base, 0, 0);
		c.save();
		if (K === "A") ocean(t, b, bass, high, u);
		if (K === "B") vinyl(t, b, bass, high, u);
		if (K === "C") silk(t, b, bass, high, u);
		c.restore();
		c.save();
		c.globalAlpha = K === "B" ? .082 : .038;
		c.fillStyle = c.createPattern(noise, "repeat");
		c.fillRect(0, 0, W, H);
		c.restore();
		return canvas;
	}
	function oceanBase() {
		moonX = V ? 367 : 892;
		moonY = V ? 475 : 241;
		sea = V ? 655 : 403;
		let g = c.createLinearGradient(0, 0, 0, sea);
		[
			"#020717",
			"#041934",
			"#0e4867",
			"#2d8997",
			"#efbe9e"
		].forEach((s, i) => g.addColorStop([
			0,
			.38,
			.7,
			.93,
			1
		][i], s));
		fill(g);
		glow(moonX, moonY, 430, "#64efff50");
		for (let [x, y, s, a] of pts) if (y < .82) dot(x * W, y * sea, s ** 5 * 1.15 + .28, "rgba(218,251,255," + a * (.85 - y) + ")");
		for (let i = 0; i < 115; i++) {
			let x = rand() * W, y = sea * (.64 + rand() * .37);
			c.save();
			c.translate(x, y);
			c.scale(1, .026 + rand() * .063);
			glow(0, 0, rand() * 236 + 50, rand() > .4 ? "#b2f8ff22" : "#03294736");
			c.restore();
		}
		let r = V ? 94 : 92;
		glow(moonX, moonY, r * 2.8, "#daf8ee70");
		glow(moonX, moonY, r * 1.5, "#fff7c190");
		dot(moonX, moonY, r, grad(moonX - 35, moonY - 20, r * 1.6, [
			"#ffffeb",
			"#fff7d6",
			"#ffd5a6"
		]));
		c.save();
		c.clip();
		for (let i = 0; i < 290; i++) glow(moonX + rand() * 210 - 105, moonY + rand() * 210 - 105, rand() * 26, "#b6836314");
		c.restore();
		let w = c.createLinearGradient(0, sea, 0, H);
		w.addColorStop(0, "#135675");
		w.addColorStop(.55, "#03203e");
		w.addColorStop(1, "#010916");
		fill(w, 0, sea);
		for (let i = 0; i < 5e3; i++) {
			let z = rand(), x = rand() * W, y = sea + z * z * (H - sea);
			fill(rand() < .45 ? "#6da9c829" : "#00081970", x, y, 4 + rand() * z * 64, .6 + z * z * 3);
		}
		if (!V) {
			let v = c.createLinearGradient(0, 0, 750, 0);
			v.addColorStop(0, "#01061acc");
			v.addColorStop(1, "#01071c00");
			fill(v, 0, 0, 750, H);
		}
	}
	function ocean(t, b, bass, h, u) {
		c.save();
		c.translate(moonX, moonY);
		c.scale(1, .78);
		glow(0, 0, 190 + bass * 38, "#fff3c644");
		c.restore();
		for (let i = 0; i < 1500; i++) {
			let [x, y, s, a] = pts[i], z = (y + .035 * t) % 1, yy = sea + z * z * (H - sea), xx = moonX + (x - .5) * (185 + z * 498) + sin(s * 50 + t * .86) * z * 35;
			let d = abs(2 * x - 1), bright = Math.max(0, 1 - d) * (.52 + .48 * sin(s * 80 + t * (1 + a * 3))) * (1 - z);
			c.globalAlpha = bright * (.72 + .24 * bass + .15 * h);
			fill(a < .62 ? "#fff6ca" : "#87ffff", xx, yy, 3 + z * 40 * s, 1 + z * z * 3);
		}
		c.globalAlpha = 1;
		for (let i = 0; i < 85; i++) {
			let [x, y, s, a] = pts[i];
			dot(x * W + 18 * sin(t * .35 + y * 30), (y * H - t * (2 + a * 4) + H) % H, .6 + s * 1.4, "rgba(218,255,245," + (.32 + .3 * sin(a * 18 + t)) + ")");
		}
		let L = V ? 54 : 72;
		mark(L, V ? 130 : 59, V ? 166 : 164);
		text(genre + "     /     " + tempo, W - L - (V ? 34 : 0), V ? 153 : 82, 15, "pop", white, "right", 2);
		if (V) {
			text(title, 350, 352, 119, "italic Georgia", white, "center", -6, 595);
			msg(u * 17.934, [
				[0, "What would you sing"],
				[4.49, "Start with one line."],
				[8.97, "Make it your hook."],
				[13.46, "Hear the full beat"]
			], (s) => {
				text(s, 347, 902, 37, "pop", white, "center", -1);
				text(u < .25 ? "over this?" : u >= .75 ? "joeltracks.com" : [title, key].filter(Boolean).join("   /   "), 347, 957, u < .25 ? 40 : 26, "pop", mint, "center", .4, 575);
			});
		} else {
			text(title, L - 5, 340, 137, "italic Georgia", white, "left", -6, 626);
			text(key.toUpperCase(), L + 6, 390, 17, "pop", mint, "left", 4);
			text("joeltracks.com", L, 657, 21, "pop", white);
			text(clock(t) + "   /   " + clock(duration), W - L, 657, 18, "pop", white, "right");
		}
		let y = V ? 1050 : 589;
		for (let i = 0; i < 92; i++) {
			let f = i / 91, val = level(Math.floor(start * 100 + duration * 100 * f))[3], height = 4 + val * (V ? 40 : 34) + Math.exp(-(((u - f) * 28) ** 2)) * bass * 24;
			fill(f < u ? mint : "#d4eeff65", L + i * (V ? 6.3 : 5.1), y - height / 2, 2.5, height);
		}
	}
	function vinylBase() {
		fill("#f4e8ce");
		for (let i = 0; i < 3e3; i++) fill(rand() < .5 ? "#4b26140b" : "#fffdea38", rand() * W, rand() * H, rand() * 7, rand() * 2);
		disc = create(1024, 1024);
		c = disc.getContext("2d");
		c.translate(512, 512);
		dot(0, 0, 507, "#12100e");
		dot(0, 0, 502, "#282422");
		dot(0, 0, 498, "#0e0b0c");
		for (let r = 492; r > 160; r -= 1.6) {
			c.strokeStyle = "rgba(230,222,206," + (.05 + rand() * .19) + ")";
			c.lineWidth = .7;
			c.beginPath();
			c.arc(0, 0, r, 0, TAU);
			c.stroke();
		}
		for (let r of [
			238,
			315,
			405,
			490
		]) {
			c.strokeStyle = "#0a0909";
			c.lineWidth = 4;
			c.beginPath();
			c.arc(0, 0, r, 0, TAU);
			c.stroke();
		}
		let shine = c.createConicGradient(0, 0, 0);
		[
			"#dbdbf000",
			"#aaaaae10",
			"#fffaf55a",
			"#ffffff00",
			"#cdcdeb00",
			"#e0e0ff19",
			"#ffffed52",
			"#eeeeff00",
			"#dbdbf000"
		].forEach((s, i) => shine.addColorStop([
			0,
			.16,
			.22,
			.28,
			.49,
			.63,
			.7,
			.77,
			1
		][i], s));
		dot(0, 0, 499, shine);
		dot(0, 0, 182, "#070608");
		dot(0, 0, 180, red);
		c.save();
		c.beginPath();
		c.arc(0, 0, 179, 0, TAU);
		c.clip();
		for (let i = 0; i < 16; i++) fill("#ff9a63", -185, 28 + i * 8, 380, 2);
		c.restore();
		c.drawImage(stamp, -108, -100, 216, 41);
		text(genre + "     " + track.bpm, 0, -28, 16, "pop", ink, "center", 3);
		dot(0, 78, 49, red);
		text("A", 0, 94, 64, "brand", ink, "center");
		dot(0, 0, 13, "#09070a");
		dot(0, 0, 8, cream);
	}
	function vinyl(t, b, bass, h, u) {
		let x = V ? 356 : 946, y = V ? 616 : 362, r = V ? 289 : 389;
		c.save();
		c.translate(x, y);
		c.rotate(.12 * t);
		c.drawImage(disc, -r, -r, r * 2, r * 2);
		c.restore();
		c.save();
		c.translate(x, y);
		c.rotate(t * 1.85 - .12 * t);
		c.beginPath();
		c.arc(0, 0, r * .355, 0, TAU);
		c.clip();
		c.drawImage(disc, -r, -r, r * 2, r * 2);
		c.restore();
		c.save();
		c.translate(x, y);
		for (let i = 0; i < 120; i++) {
			const f = i / 120, theta = TAU * f - Math.PI * .5, len = 4 + 24 * level(Math.floor(start * 100 + f * duration * 100))[3] + bass * 10;
			c.save();
			c.rotate(theta);
			fill(f < u ? red : "#f7e5c79c", r * .78, -1.4, len, 2.8);
			c.restore();
		}
		c.restore();
		const left = V ? 46 : 62;
		mark(left, V ? 108 : 48, V ? 185 : 192, ink);
		if (V) {
			text("SIDE A", 625, 136, 21, "brand", ink, "right", 3);
			tilted(upper, 346, 314, 180, red, "center", 612);
			text([
				genre,
				tempo,
				key.toUpperCase()
			].filter(Boolean).join("     /     "), 340, 954, 20, "pop", ink, "center", 1.5);
			msg(u * 17.934, [
				[0, "PUT A VERSE ON THIS."],
				[4.48, "FIND YOUR FLOW."],
				[8.97, "KEEP IT GOING."],
				[13.46, "JOELTRACKS.COM"]
			], (s) => tilted(s, 339, 1049, 66, ink, "center", 555));
		} else {
			line(left, 117, 513, 117, ink, 1.7);
			text("SIDE A", left, 157, 20, "pop", ink, "left", 2);
			text(genre, 512, 157, 20, "pop", ink, "right", 2);
			tilted(first, left - 5, last ? 350 : 435, 230, ink, "left", 456);
			tilted(last, left - 3, 536, 233, red, "left", 420);
			text([tempo, key.toUpperCase()].filter(Boolean).join("    /    "), left, 596, 21, "pop", ink, "left", 1.8);
			line(left, 621, 513, 621, ink, 1.7);
			text("joeltracks.com", left, 666, 23, "pop", ink);
			for (let i = 0; i < 24; i++) {
				const l = level(Math.floor(start * 100 + t * 100 - i * 2))[1];
				fill(i > 17 ? red : ink, 379 + i * 5.5, 665 - l * 32, 3.5, 3 + l * 32);
			}
		}
	}
	function silkBase() {
		fill("#090610");
		glow(W / 2, H / 2, 470, "#41134499");
		for (let [x, y, s, a] of pts) dot(x * W, y * H, .25 + .9 * s ** 5, "rgba(255,219,251," + a * .53 + ")");
	}
	function silk(t, b, bass, h, u) {
		const x = W / 2, y = V ? 592 : 350;
		c.save();
		c.translate(x, y);
		c.rotate(.27 * sin(.4 * t) - .38);
		c.globalCompositeOperation = "lighter";
		glow(0, 0, 250 + 60 * bass, "#61104955");
		const k = .65 + .29 * sin(t * .44), s = cos(k), q = sin(k);
		for (let i = 0; i < 115; i++) {
			const f = i / 114, theta = f * TAU + .4 * t;
			c.beginPath();
			for (let j = 0; j <= 230; j++) {
				let a = TAU * j / 230, r = (V ? 209 : 210) + 14 * bass + 37 * cos(3 * a - t * .9) + 56 * cos(theta + 3 * a + t * .5);
				let X = r * cos(a), Y = r * sin(a), Z = 63 * sin(theta + 3 * a + t * .5) + 54 * sin(2 * a + t * .48);
				let p = 825 / (910 + Y * q + Z * s);
				let px = X * p, py = (Y * s - Z * q) * p;
				if (j === 0) c.moveTo(px, py);
				else c.lineTo(px, py);
			}
			c.closePath();
			c.lineWidth = i % 13 === 0 ? 1.55 : .68;
			c.strokeStyle = i % 13 === 0 ? "rgba(255,190,241,.72)" : i < 50 ? "rgba(255,44,98,.32)" : "rgba(140,76,248,.39)";
			c.stroke();
		}
		for (let i = 0; i < 295; i++) {
			const [a, p, d, m] = pts[i], z = a * TAU + t * (.11 + p * .1), rad = 187 + p * 100 + 42 * sin(3 * z - t) + d * 38 * bass;
			dot(cos(z) * rad, sin(z) * rad * .85 + 50 * sin(4 * z + t), .6 + m * 1.45, "rgba(255,170,235," + (.09 + d * .7) + ")");
		}
		c.restore();
		let L = V ? 48 : 62;
		const pink = "#ff9fce";
		mark(L, V ? 116 : 52, V ? 170 : 166);
		text(tempo, W - L - (V ? 38 : 0), V ? 142 : 77, 18, "pop", pink, "right", 2);
		c.save();
		c.shadowColor = "#15021c";
		c.shadowBlur = 12;
		if (V) {
			text([key.toUpperCase(), genre].filter(Boolean).join("     /     "), 343, 267, 19, "pop", pink, "center", 3);
			tilted(upper, 354, 638, 123, white, "center", 568);
			msg(u * 17.934, [
				[0, "Write the hook."],
				[4.49, "Try a harmony."],
				[8.97, "Now sing both."],
				[13.46, "Get the beat."]
			], (s) => text(s, 345, 967, 45, "pop", white, "center", -1));
			text("joeltracks.com", 344, 1030, 23, "pop", pink, "center", .7);
		} else {
			tilted(upper, W / 2, 409, 158, white, "center", 820);
			text([key.toUpperCase(), genre].filter(Boolean).join("     /     "), L, 665, 18, "pop", pink, "left", 2);
			text("joeltracks.com", W - L, 665, 21, "pop", white, "right");
		}
		c.restore();
		for (let i = -24; i <= 24; i++) {
			let l = level(Math.floor(start * 100 + t * 100 - abs(i) * 1.7))[2], z = 3 + l * 27;
			fill(pink, W / 2 + i * 6, (V ? 1100 : 657) - z * .5, 2.4, z);
		}
	}
	return {
		setup,
		draw
	};
}
