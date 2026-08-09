/** 
* @author Roberto Stefani 
**/ 

import net from "node:net";
import tls from "node:tls";

const { Message, Channel } = await (async () => {
	try {
		return await import("@ares/messaging");
	} catch {
		return await import("../messaging/index.js");
	}
})();

function createId() {
	if (typeof globalThis !== "undefined" && globalThis.crypto?.randomUUID) {
		return globalThis.crypto.randomUUID();
	}
	return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function toBuffer(value) {
	if (Buffer.isBuffer(value)) return value;
	if (value instanceof Uint8Array) return Buffer.from(value);
	if (value instanceof ArrayBuffer) return Buffer.from(new Uint8Array(value));
	if (ArrayBuffer.isView(value)) return Buffer.from(new Uint8Array(value.buffer));
	if (typeof value === "string") return Buffer.from(value, "utf8");
	throw new TypeError("Unsupported buffer value");
}

function base64(value) {
	return toBuffer(value).toString("base64");
}

function isAsciiHeaderValue(value) {
	return /^[\t\r\n\x20-\x7E]*$/.test(String(value ?? ""));
}

function encodeHeaderValue(value) {
	const v = String(value ?? "");
	if (!v) return "";
	if (isAsciiHeaderValue(v)) return v;
	return `=?UTF-8?B?${Buffer.from(v, "utf8").toString("base64")}?=`;
}

function decodeHeaderValue(value) {
	const input = String(value ?? "");
	if (!input) return "";

	return input.replace(
		/=\?([^?]+)\?([bBqQ])\?([^?]+)\?=/g,
		(_match, charsetRaw, encodingRaw, textRaw) => {
			const charset = String(charsetRaw ?? "").toLowerCase();
			const encoding = String(encodingRaw ?? "").toLowerCase();
			const text = String(textRaw ?? "");

			if (charset !== "utf-8" && charset !== "utf8") return _match;

			if (encoding === "b") {
				try {
					return Buffer.from(text.replace(/\s+/g, ""), "base64").toString("utf8");
				} catch {
					return _match;
				}
			}

			if (encoding === "q") {
				try {
					const qp = text.replace(/_/g, " ");
					return decodeQuotedPrintable(qp);
				} catch {
					return _match;
				}
			}

			return _match;
		},
	);
}

function encodeRfc2231Param(value) {
	const v = String(value ?? "");
	if (!v) return `""`;
	if (isAsciiHeaderValue(v) && !/[;"\\]/.test(v)) return `"${v}"`;
	return `UTF-8''${encodeURIComponent(v).replace(/\*/g, "%2A")}`;
}

function chunkString(value, size) {
	let out = "";
	for (let i = 0; i < value.length; i += size) out += `${value.slice(i, i + size)}\r\n`;
	return out;
}

function ensureCrlf(value) {
	return String(value ?? "")
		.replace(/\r?\n/g, "\r\n")
		.replace(/\r(?!\n)/g, "\r\n");
}

function dotStuff(value) {
	return ensureCrlf(value)
		.split("\r\n")
		.map((line) => (line.startsWith(".") ? `.${line}` : line))
		.join("\r\n");
}

function normalizeAddress(value) {
	if (value == null) return null;
	if (typeof value === "string") return value.trim() || null;
	if (typeof value === "object") {
		const address = value.address ?? value.email ?? value.mail;
		const name = value.name ?? value.displayName ?? value.alias ?? null;
		if (!address) return null;
		const addr = String(address).trim();
		if (!addr) return null;
		if (!name) return addr;
		const nameStr = String(name);
		if (!isAsciiHeaderValue(nameStr)) {
			return `${encodeHeaderValue(nameStr)} <${addr}>`;
		}
		const safeName = nameStr.replace(/"/g, '\\"');
		return `"${safeName}" <${addr}>`;
	}
	return String(value).trim() || null;
}

function normalizeAddressList(value) {
	if (value == null) return [];
	const list = Array.isArray(value) ? value : [value];
	return list.map(normalizeAddress).filter(Boolean);
}

function parseAddressList(value) {
	if (!value) return [];
	return String(value)
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean);
}

function parseHeaders(raw) {
	const out = new Map();
	const lines = String(raw).split(/\r?\n/);
	let currentKey = null;
	let currentValue = "";

	const push = () => {
		if (!currentKey) return;
		const k = currentKey.toLowerCase();
		const v = currentValue.trim();
		if (!v) return;
		if (out.has(k)) out.set(k, `${out.get(k)}, ${v}`);
		else out.set(k, v);
	};

	for (const line of lines) {
		if (line === "") break;
		if (/^\s/.test(line) && currentKey) {
			currentValue += ` ${line.trim()}`;
			continue;
		}
		push();
		const idx = line.indexOf(":");
		if (idx <= 0) {
			currentKey = null;
			currentValue = "";
			continue;
		}
		currentKey = line.slice(0, idx).trim();
		currentValue = line.slice(idx + 1).trim();
	}
	push();
	return out;
}

function decodeQuotedPrintable(input) {
	return String(input)
		.replace(/=\r?\n/g, "")
		.replace(/=([0-9A-Fa-f]{2})/g, (_, hex) =>
			String.fromCharCode(parseInt(hex, 16)),
		);
}

function findBodyParts(raw, contentType) {
	const boundaryMatch = /boundary="?([^";]+)"?/i.exec(contentType ?? "");
	if (!boundaryMatch) return null;
	const boundary = boundaryMatch[1];
	const body = raw.split(/\r?\n\r?\n/).slice(1).join("\r\n\r\n");
	const delim = `--${boundary}`;
	const end = `--${boundary}--`;

	const parts = [];
	const chunks = body.split(delim);
	for (const chunk of chunks) {
		const part = chunk.replace(/^\r?\n/, "");
		if (!part || part.startsWith("--") || part.startsWith(end)) continue;
		const trimmed = part.replace(/\r?\n$/, "");
		if (trimmed.trim() === "--") continue;
		parts.push(trimmed);
	}
	return parts;
}

function htmlToText(html) {
	const v = String(html ?? "");
	return v
		.replace(/<\s*br\s*\/?>/gi, "\n")
		.replace(/<\/\s*p\s*>/gi, "\n")
		.replace(/<\/\s*div\s*>/gi, "\n")
		.replace(/<[^>]*>/g, "")
		.replace(/&nbsp;/gi, " ")
		.replace(/&amp;/gi, "&")
		.replace(/&lt;/gi, "<")
		.replace(/&gt;/gi, ">")
		.replace(/&quot;/gi, '"')
		.replace(/&#39;/gi, "'")
		.replace(/\r?\n\s*\r?\n/g, "\n\n")
		.trim();
}

function extractBestTextBody(raw) {
	const [headersRaw, ...rest] = String(raw).split(/\r?\n\r?\n/);
	const bodyRaw = rest.join("\r\n\r\n");
	const headers = parseHeaders(headersRaw);
	const contentType = headers.get("content-type") ?? "text/plain";

	if (/multipart\//i.test(contentType)) {
		const parts = findBodyParts(String(raw), contentType) ?? [];
		const candidateHtml = [];

		for (const part of parts) {
			const [pHeadersRaw, ...pRest] = part.split(/\r?\n\r?\n/);
			const pHeaders = parseHeaders(pHeadersRaw);
			const pType = pHeaders.get("content-type") ?? "text/plain";
			const disp = pHeaders.get("content-disposition") ?? "";

			if (/multipart\//i.test(pType)) {
				const nested = extractBestTextBody(part);
				if (nested) return nested;
				continue;
			}

			if (/attachment/i.test(disp)) continue;

			const encoding = (pHeaders.get("content-transfer-encoding") ?? "").toLowerCase();
			const pBody = pRest.join("\r\n\r\n");

			const decoded = (() => {
				if (encoding === "base64")
					return Buffer.from(pBody.replace(/\s+/g, ""), "base64").toString("utf8");
				if (encoding === "quoted-printable") return decodeQuotedPrintable(pBody);
				return pBody;
			})();

			if (/text\/plain/i.test(pType)) return decoded;
			if (/text\/html/i.test(pType)) candidateHtml.push(decoded);
		}
		if (candidateHtml.length) return htmlToText(candidateHtml[0]);
		return bodyRaw;
	}

	const encoding = (headers.get("content-transfer-encoding") ?? "").toLowerCase();
	if (encoding === "base64") return Buffer.from(bodyRaw.replace(/\s+/g, ""), "base64").toString("utf8");
	if (encoding === "quoted-printable") return decodeQuotedPrintable(bodyRaw);
	return bodyRaw;
}

function createSocketReader(socket) {
	let buffer = Buffer.alloc(0);
	const waiters = [];

	const notify = () => {
		while (waiters.length) {
			const w = waiters[0];
			if (w.type === "line") {
				const idx = buffer.indexOf("\n");
				if (idx === -1) break;
				const lineBuf = buffer.slice(0, idx + 1);
				buffer = buffer.slice(idx + 1);
				waiters.shift();
				w.resolve(lineBuf.toString("utf8").replace(/\r?\n$/, ""));
				continue;
			}
			if (w.type === "bytes") {
				if (buffer.length < w.count) break;
				const out = buffer.slice(0, w.count);
				buffer = buffer.slice(w.count);
				waiters.shift();
				w.resolve(out);
				continue;
			}
			break;
		}
	};

	socket.on("data", (chunk) => {
		buffer = Buffer.concat([buffer, Buffer.from(chunk)]);
		notify();
	});

	socket.on("error", (err) => {
		while (waiters.length) waiters.shift().reject(err);
	});

	socket.on("close", () => {
		while (waiters.length) waiters.shift().reject(new Error("Socket closed"));
	});

	return {
		readLine() {
			return new Promise((resolve, reject) => {
				waiters.push({ type: "line", resolve, reject });
				notify();
			});
		},
		readBytes(count) {
			return new Promise((resolve, reject) => {
				waiters.push({ type: "bytes", count, resolve, reject });
				notify();
			});
		},
	};
}

async function connectSocket({
	host,
	port,
	secure,
	servername,
	timeoutMs = 30000,
	tlsOptions,
}) {
	const socket = secure
		? tls.connect({ host, port, servername: servername ?? host, ...tlsOptions })
		: net.connect({ host, port });

	socket.setTimeout(timeoutMs, () => socket.destroy(new Error("Socket timeout")));

	await new Promise((resolve, reject) => {
		const onError = (err) => {
			cleanup();
			reject(err);
		};
		const onConnect = () => {
			cleanup();
			resolve();
		};
		const cleanup = () => {
			socket.off("error", onError);
			socket.off("connect", onConnect);
			socket.off("secureConnect", onConnect);
		};

		socket.on("error", onError);
		if (secure) socket.on("secureConnect", onConnect);
		else socket.on("connect", onConnect);
	});

	return socket;
}

async function upgradeToTls(socket, { host, timeoutMs = 30000, tlsOptions }) {
	const secureSocket = tls.connect({
		socket,
		servername: host,
		...tlsOptions,
	});
	secureSocket.setTimeout(timeoutMs, () =>
		secureSocket.destroy(new Error("TLS socket timeout")),
	);
	await new Promise((resolve, reject) => {
		const onError = (err) => {
			cleanup();
			reject(err);
		};
		const onConnect = () => {
			cleanup();
			resolve();
		};
		const cleanup = () => {
			secureSocket.off("error", onError);
			secureSocket.off("secureConnect", onConnect);
		};
		secureSocket.on("error", onError);
		secureSocket.on("secureConnect", onConnect);
	});
	return secureSocket;
}

async function readSmtpResponse(reader) {
	const lines = [];
	let code = null;
	for (;;) {
		const line = await reader.readLine();
		lines.push(line);
		const match = /^(\d{3})([ -])(.*)$/.exec(line);
		if (!match) continue;
		code = Number(match[1]);
		if (match[2] === " ") break;
	}
	return { code, lines };
}

function extractSmtpCapabilities(responseLines) {
	const caps = new Set();
	for (const line of responseLines) {
		const match = /^250[ -](.*)$/.exec(line);
		if (!match) continue;
		const value = match[1].trim();
		const key = value.split(/\s+/)[0]?.toUpperCase();
		if (key) caps.add(key);
	}
	return caps;
}

async function smtpCommand(socket, reader, command, expectedCodes) {
	if (command != null) socket.write(`${command}\r\n`);
	const resp = await readSmtpResponse(reader);
	if (expectedCodes && !expectedCodes.includes(resp.code)) {
		throw new Error(`SMTP unexpected response ${resp.code}: ${resp.lines.join(" | ")}`);
	}
	return resp;
}

function normalizeMessageIdValue(value) {
	if (value == null) return null;
	const v = String(value).trim();
	if (!v) return null;
	if (v.startsWith("<") && v.endsWith(">")) return v;
	return `<${v.replace(/^<|>$/g, "")}>`;
}

function collectThreadMessageIds(message) {
	const ids = [];
	let current = message?.parent ?? null;
	const seen = new Set();

	while (current) {
		const id = normalizeMessageIdValue(current.messageId ?? current.messageID ?? null);
		if (id && !seen.has(id)) {
			seen.add(id);
			ids.unshift(id);
		}
		current = current.parent ?? null;
	}

	return ids;
}

async function buildMimeMessage(message) {
	const from = normalizeAddress(message.from);
	if (!from) throw new TypeError("Missing message.from");

	const to = normalizeAddressList(message.to);
	const cc = normalizeAddressList(message.cc);
	const bcc = normalizeAddressList(message.bcc);

	const recipients = [...to, ...cc, ...bcc];
	if (recipients.length === 0) throw new TypeError("Missing message recipients (to/cc/bcc)");

	const subject = encodeHeaderValue(String(message.title ?? ""));
	const date = new Date(message.createdAt ?? Date.now()).toUTCString();
	const msgId =
		normalizeMessageIdValue(message.messageId ?? message.messageID ?? null) ??
		`<${createId()}@ares>`;
	message.messageId = msgId;

	const attachments = Array.isArray(message.attachments) ? message.attachments : [];

	const headers = [];
	headers.push(`From: ${from}`);
	headers.push(`To: ${to.join(", ")}`);
	if (cc.length) headers.push(`Cc: ${cc.join(", ")}`);
	headers.push(`Subject: ${subject}`);
	headers.push(`Date: ${date}`);
	headers.push(`Message-ID: ${msgId}`);
	const threadIds = collectThreadMessageIds(message);
	if (threadIds.length) {
		headers.push(`In-Reply-To: ${threadIds[threadIds.length - 1]}`);
		headers.push(`References: ${threadIds.join(" ")}`);
	}
	headers.push(`MIME-Version: 1.0`);

	const bodyText = ensureCrlf(message.body ?? "");

	if (!attachments.length) {
		headers.push(`Content-Type: text/plain; charset=utf-8`);
		headers.push(`Content-Transfer-Encoding: 8bit`);
		return `${headers.join("\r\n")}\r\n\r\n${bodyText}`;
	}

	const boundary = `ares_${createId().replace(/[^a-z0-9]/gi, "")}`;
	headers.push(`Content-Type: multipart/mixed; boundary="${boundary}"`);

	let out = `${headers.join("\r\n")}\r\n\r\n`;
	out += `--${boundary}\r\n`;
	out += `Content-Type: text/plain; charset=utf-8\r\n`;
	out += `Content-Transfer-Encoding: 8bit\r\n\r\n`;
	out += `${bodyText}\r\n`;

	for (const file of attachments) {
		const name = file?.name ? String(file.name) : "attachment";
		const type = file?.type ? String(file.type) : "application/octet-stream";
		const bytes = file?.arrayBuffer ? new Uint8Array(await file.arrayBuffer()) : null;
		if (!bytes) throw new TypeError("Attachment must be a File-like object with arrayBuffer()");

		const encoded = base64(bytes);
		const safeName = name.replace(/"/g, '\\"');
		const nameParam =
			isAsciiHeaderValue(name) && !/[;"\\]/.test(name)
				? `name="${safeName}"`
				: `name*=${encodeRfc2231Param(name)}`;
		const fileNameParam =
			isAsciiHeaderValue(name) && !/[;"\\]/.test(name)
				? `filename="${safeName}"`
				: `filename*=${encodeRfc2231Param(name)}`;

		out += `--${boundary}\r\n`;
		out += `Content-Type: ${type}; ${nameParam}\r\n`;
		out += `Content-Transfer-Encoding: base64\r\n`;
		out += `Content-Disposition: attachment; ${fileNameParam}\r\n\r\n`;
		out += chunkString(encoded, 76);
	}

	out += `--${boundary}--\r\n`;
	return out;
}

async function smtpSend(message, options) {
	const host = options.host;
	const port = options.port ?? (options.secure ? 465 : 587);
	if (!host) throw new TypeError("SMTP missing host");

	let socket = await connectSocket({
		host,
		port,
		secure: Boolean(options.secure),
		servername: options.servername,
		timeoutMs: options.timeoutMs,
		tlsOptions: options.tls,
	});
	let reader = createSocketReader(socket);

	await smtpCommand(socket, reader, null, [220]);

	const ehloName = options.ehloName ?? "ares";
	const ehloResp = await smtpCommand(socket, reader, `EHLO ${ehloName}`, [250]);
	let caps = extractSmtpCapabilities(ehloResp.lines);

	if (!options.secure && options.starttls !== false && caps.has("STARTTLS")) {
		await smtpCommand(socket, reader, "STARTTLS", [220]);
		socket = await upgradeToTls(socket, {
			host,
			timeoutMs: options.timeoutMs,
			tlsOptions: options.tls,
		});
		reader = createSocketReader(socket);
		const ehlo2 = await smtpCommand(socket, reader, `EHLO ${ehloName}`, [250]);
		caps = extractSmtpCapabilities(ehlo2.lines);
	}

	const auth = options.auth ?? null;
	if (auth?.user && auth?.pass) {
		const method = (auth.method ?? "login").toLowerCase();
		if (method === "plain") {
			const token = base64(`\u0000${auth.user}\u0000${auth.pass}`);
			await smtpCommand(socket, reader, `AUTH PLAIN ${token}`, [235]);
		} else {
			await smtpCommand(socket, reader, "AUTH LOGIN", [334]);
			await smtpCommand(socket, reader, base64(String(auth.user)), [334]);
			await smtpCommand(socket, reader, base64(String(auth.pass)), [235]);
		}
	} else if (options.requireAuth) {
		throw new TypeError("SMTP missing auth");
	}

	const from = normalizeAddress(message.from);
	const to = normalizeAddressList(message.to);
	const cc = normalizeAddressList(message.cc);
	const bcc = normalizeAddressList(message.bcc);
	const recipients = [...to, ...cc, ...bcc];

	await smtpCommand(socket, reader, `MAIL FROM:<${from.replace(/^.*<|>.*$/g, "")}>`, [250]);
	for (const rcpt of recipients) {
		const addr = rcpt.replace(/^.*<|>.*$/g, "");
		await smtpCommand(socket, reader, `RCPT TO:<${addr}>`, [250, 251]);
	}

	await smtpCommand(socket, reader, "DATA", [354]);

	const mime = await buildMimeMessage(message);
	socket.write(`${dotStuff(mime)}\r\n.\r\n`);
	await smtpCommand(socket, reader, null, [250]);

	await smtpCommand(socket, reader, "QUIT", [221]);
	socket.end();
}

async function pop3Receive(options, { max = 10 } = {}) {
	const host = options.host;
	const port = options.port ?? (options.secure ? 995 : 110);
	if (!host) throw new TypeError("POP3 missing host");
	if (!options.auth?.user || !options.auth?.pass) throw new TypeError("POP3 missing auth");

	const socket = await connectSocket({
		host,
		port,
		secure: Boolean(options.secure),
		servername: options.servername,
		timeoutMs: options.timeoutMs,
		tlsOptions: options.tls,
	});
	const reader = createSocketReader(socket);

	const greet = await reader.readLine();
	if (!greet.startsWith("+OK")) throw new Error(`POP3 unexpected greeting: ${greet}`);

	socket.write(`USER ${options.auth.user}\r\n`);
	const userOk = await reader.readLine();
	if (!userOk.startsWith("+OK")) throw new Error(`POP3 USER failed: ${userOk}`);

	socket.write(`PASS ${options.auth.pass}\r\n`);
	const passOk = await reader.readLine();
	if (!passOk.startsWith("+OK")) throw new Error(`POP3 PASS failed: ${passOk}`);

	socket.write("STAT\r\n");
	const stat = await reader.readLine();
	if (!stat.startsWith("+OK")) throw new Error(`POP3 STAT failed: ${stat}`);
	const count = Number(stat.split(/\s+/)[1] ?? 0);
	const take = Math.min(Math.max(count, 0), max);

	const messages = [];
	for (let i = 1; i <= take; i += 1) {
		socket.write(`RETR ${i}\r\n`);
		const ok = await reader.readLine();
		if (!ok.startsWith("+OK")) throw new Error(`POP3 RETR failed: ${ok}`);

		let raw = "";
		for (;;) {
			const line = await reader.readLine();
			if (line === ".") break;
			raw += `${line.startsWith("..") ? line.slice(1) : line}\r\n`;
		}
		messages.push({ id: i, raw });
	}

	socket.write("QUIT\r\n");
	await reader.readLine();
	socket.end();

	return messages;
}

async function imapCommand(socket, reader, tag, command) {
	socket.write(`${tag} ${command}\r\n`);
	const lines = [];
	const literals = [];

	for (;;) {
		const line = await reader.readLine();
		lines.push(line);

		const literalMatch = /\{(\d+)\}$/.exec(line);
		if (literalMatch) {
			const count = Number(literalMatch[1]);
			const bytes = await reader.readBytes(count);
			await reader.readLine();
			literals.push(bytes);
		}

		if (line.startsWith(`${tag} `)) break;
	}

	return { lines, literals };
}

async function imapReceive(options, { max = 10, mailbox = "INBOX", unseen = true } = {}) {
	const host = options.host;
	const port = options.port ?? (options.secure ? 993 : 143);
	if (!host) throw new TypeError("IMAP missing host");
	if (!options.auth?.user || !options.auth?.pass) throw new TypeError("IMAP missing auth");

	const socket = await connectSocket({
		host,
		port,
		secure: Boolean(options.secure),
		servername: options.servername,
		timeoutMs: options.timeoutMs,
		tlsOptions: options.tls,
	});
	const reader = createSocketReader(socket);

	const greet = await reader.readLine();
	if (!/^\* OK/i.test(greet)) throw new Error(`IMAP unexpected greeting: ${greet}`);

	let n = 1;
	const nextTag = () => `A${n++}`;

	{
		const tag = nextTag();
		const resp = await imapCommand(
			socket,
			reader,
			tag,
			`LOGIN "${String(options.auth.user).replace(/"/g, '\\"')}" "${String(
				options.auth.pass,
			).replace(/"/g, '\\"')}"`,
		);
		const last = resp.lines[resp.lines.length - 1] ?? "";
		if (!/ OK\b/i.test(last)) throw new Error(`IMAP LOGIN failed: ${last}`);
	}

	{
		const tag = nextTag();
		const resp = await imapCommand(socket, reader, tag, `SELECT "${mailbox}"`);
		const last = resp.lines[resp.lines.length - 1] ?? "";
		if (!/ OK\b/i.test(last)) throw new Error(`IMAP SELECT failed: ${last}`);
	}

	let ids = [];
	{
		const tag = nextTag();
		const criteria = unseen ? "UNSEEN" : "ALL";
		const resp = await imapCommand(socket, reader, tag, `SEARCH ${criteria}`);
		const searchLine = resp.lines.find((l) => /^\* SEARCH\b/i.test(l)) ?? "* SEARCH";
		ids = searchLine
			.replace(/^\* SEARCH\s*/i, "")
			.trim()
			.split(/\s+/)
			.filter(Boolean);
	}

	ids = ids.slice(-max);

	const raws = [];
	for (const id of ids) {
		const tag = nextTag();
		const resp = await imapCommand(socket, reader, tag, `FETCH ${id} BODY[]`);
		for (const lit of resp.literals) raws.push({ id, raw: lit.toString("utf8"), mailbox });
	}

	{
		const tag = nextTag();
		await imapCommand(socket, reader, tag, "LOGOUT");
	}
	socket.end();

	return raws;
}

async function imapFlagUpdate(options, ref, { setDeleted, expunge } = {}) {
	const host = options.host;
	const port = options.port ?? (options.secure ? 993 : 143);
	if (!host) throw new TypeError("IMAP missing host");
	if (!options.auth?.user || !options.auth?.pass) throw new TypeError("IMAP missing auth");
	if (!ref?.id) throw new TypeError("IMAP ref requires id");

	const mailbox = ref.mailbox ?? "INBOX";

	const socket = await connectSocket({
		host,
		port,
		secure: Boolean(options.secure),
		servername: options.servername,
		timeoutMs: options.timeoutMs,
		tlsOptions: options.tls,
	});
	const reader = createSocketReader(socket);

	const greet = await reader.readLine();
	if (!/^\* OK/i.test(greet)) throw new Error(`IMAP unexpected greeting: ${greet}`);

	let n = 1;
	const nextTag = () => `B${n++}`;

	{
		const tag = nextTag();
		const resp = await imapCommand(
			socket,
			reader,
			tag,
			`LOGIN "${String(options.auth.user).replace(/"/g, '\\"')}" "${String(
				options.auth.pass,
			).replace(/"/g, '\\"')}"`,
		);
		const last = resp.lines[resp.lines.length - 1] ?? "";
		if (!/ OK\b/i.test(last)) throw new Error(`IMAP LOGIN failed: ${last}`);
	}

	{
		const tag = nextTag();
		const resp = await imapCommand(socket, reader, tag, `SELECT "${mailbox}"`);
		const last = resp.lines[resp.lines.length - 1] ?? "";
		if (!/ OK\b/i.test(last)) throw new Error(`IMAP SELECT failed: ${last}`);
	}

	if (setDeleted === true) {
		const tag = nextTag();
		const resp = await imapCommand(socket, reader, tag, `STORE ${ref.id} +FLAGS.SILENT (\\Deleted)`);
		const last = resp.lines[resp.lines.length - 1] ?? "";
		if (!/ OK\b/i.test(last)) throw new Error(`IMAP STORE +FLAGS failed: ${last}`);
	}
	if (setDeleted === false) {
		const tag = nextTag();
		const resp = await imapCommand(socket, reader, tag, `STORE ${ref.id} -FLAGS.SILENT (\\Deleted)`);
		const last = resp.lines[resp.lines.length - 1] ?? "";
		if (!/ OK\b/i.test(last)) throw new Error(`IMAP STORE -FLAGS failed: ${last}`);
	}

	if (expunge) {
		const tag = nextTag();
		const resp = await imapCommand(socket, reader, tag, "EXPUNGE");
		const last = resp.lines[resp.lines.length - 1] ?? "";
		if (!/ OK\b/i.test(last)) throw new Error(`IMAP EXPUNGE failed: ${last}`);
	}

	{
		const tag = nextTag();
		await imapCommand(socket, reader, tag, "LOGOUT");
	}
	socket.end();
	return true;
}

async function pop3Delete(options, ref) {
	const host = options.host;
	const port = options.port ?? (options.secure ? 995 : 110);
	if (!host) throw new TypeError("POP3 missing host");
	if (!options.auth?.user || !options.auth?.pass) throw new TypeError("POP3 missing auth");
	if (!ref?.id) throw new TypeError("POP3 ref requires id");

	const socket = await connectSocket({
		host,
		port,
		secure: Boolean(options.secure),
		servername: options.servername,
		timeoutMs: options.timeoutMs,
		tlsOptions: options.tls,
	});
	const reader = createSocketReader(socket);

	const greet = await reader.readLine();
	if (!greet.startsWith("+OK")) throw new Error(`POP3 unexpected greeting: ${greet}`);

	socket.write(`USER ${options.auth.user}\r\n`);
	const userOk = await reader.readLine();
	if (!userOk.startsWith("+OK")) throw new Error(`POP3 USER failed: ${userOk}`);

	socket.write(`PASS ${options.auth.pass}\r\n`);
	const passOk = await reader.readLine();
	if (!passOk.startsWith("+OK")) throw new Error(`POP3 PASS failed: ${passOk}`);

	socket.write(`DELE ${ref.id}\r\n`);
	const deleOk = await reader.readLine();
	if (!deleOk.startsWith("+OK")) throw new Error(`POP3 DELE failed: ${deleOk}`);

	socket.write("QUIT\r\n");
	await reader.readLine();
	socket.end();
	return true;
}

export class EmailChannel extends Channel {
	constructor(options = {}) {
		super(options);
		this.smtp = options.smtp ?? null;
		this.imap = options.imap ?? null;
		this.pop3 = options.pop3 ?? null;
	}

	async send(message) {
		if (!this.smtp) throw new TypeError("EmailChannel missing smtp configuration");
		await smtpSend(message, this.smtp);
		return true;
	}

	async receive(options = {}) {
		const raws = this.imap
			? await imapReceive(this.imap, options)
			: this.pop3
				? await pop3Receive(this.pop3, options)
				: null;

		if (!raws) throw new TypeError("EmailChannel missing imap or pop3 configuration");

		return raws.map((entry) => {
			const raw = entry?.raw ?? entry;
			const [headersRaw] = String(raw).split(/\r?\n\r?\n/);
			const headers = parseHeaders(headersRaw);
			const from = headers.get("from") ? decodeHeaderValue(headers.get("from")) : null;
			const to = parseAddressList(
				headers.get("to") ? decodeHeaderValue(headers.get("to")) : null,
			);
			const cc = parseAddressList(
				headers.get("cc") ? decodeHeaderValue(headers.get("cc")) : null,
			);
			const bcc = parseAddressList(
				headers.get("bcc") ? decodeHeaderValue(headers.get("bcc")) : null,
			);
			const subject = headers.get("subject") ? decodeHeaderValue(headers.get("subject")) : "";
			const body = extractBestTextBody(raw);

			const msg = new Message({
				from,
				to,
				cc,
				bcc,
				title: subject,
				body,
				channels: [this],
			});
			msg.channelRef = this.imap
				? {
						protocol: "imap",
						id: entry?.id ?? null,
						mailbox: entry?.mailbox ?? options?.mailbox ?? "INBOX",
				  }
				: this.pop3
					? { protocol: "pop3", id: entry?.id ?? null }
					: null;
			msg.messageId = normalizeMessageIdValue(headers.get("message-id"));
			msg.inReplyTo = normalizeMessageIdValue(headers.get("in-reply-to"));
			msg.references = headers.get("references") ? decodeHeaderValue(headers.get("references")) : null;
			return msg;
		});
	}

	_requireMessageRef(message, options = {}) {
		const ref =
			(options && typeof options === "object" && options.ref) ||
			(options && typeof options === "object" && options.channelRef) ||
			(message && typeof message === "object" && (message.channelRef ?? message.ref)) ||
			null;

		if (!ref || typeof ref !== "object") {
			throw new TypeError("Missing message ref. Provide message.channelRef or options.ref");
		}
		return ref;
	}

	async softDelete(message, options = {}) {
		const ref = this._requireMessageRef(message, options);
		if (ref.protocol === "imap") {
			await imapFlagUpdate(this.imap, ref, { setDeleted: true });
			return true;
		}
		if (ref.protocol === "pop3") {
			await pop3Delete(this.pop3, ref);
			return true;
		}
		throw new Error("Unsupported protocol for softDelete");
	}

	async restore(message, options = {}) {
		const ref = this._requireMessageRef(message, options);
		if (ref.protocol === "imap") {
			await imapFlagUpdate(this.imap, ref, { setDeleted: false });
			return true;
		}
		throw new Error("Restore not supported for this protocol");
	}

	async deletePhysical(message, options = {}) {
		const ref = this._requireMessageRef(message, options);
		if (ref.protocol === "imap") {
			await imapFlagUpdate(this.imap, ref, { setDeleted: true, expunge: true });
			return true;
		}
		if (ref.protocol === "pop3") {
			await pop3Delete(this.pop3, ref);
			return true;
		}
		throw new Error("Unsupported protocol for deletePhysical");
	}

	async forward(message, forwardTo, options = {}) {
		const original = message instanceof Message ? message : new Message({ ...(message ?? {}), channels: [this] });
		const m = new Message({
			from: options.from ?? original.from ?? null,
			to: forwardTo ?? options.to,
			cc: options.cc,
			bcc: options.bcc,
			title: options.title ?? (String(original.title ?? "").toLowerCase().startsWith("fwd:") ? original.title : `Fwd: ${original.title ?? ""}`),
			body: options.body ?? original.body ?? "",
			attachments: options.attachments ?? original.attachments ?? [],
			parent: options.parent ?? original,
			channels: [this],
		});
		return this.send(m);
	}

	async reply(message, replyBody, options = {}) {
		const original = message instanceof Message ? message : new Message({ ...(message ?? {}), channels: [this] });
		const to = options.to ?? original.from ?? null;
		const m = new Message({
			from: options.from ?? null,
			to,
			cc: options.cc,
			bcc: options.bcc,
			title: options.title ?? (String(original.title ?? "").toLowerCase().startsWith("re:") ? original.title : `Re: ${original.title ?? ""}`),
			body: options.body ?? replyBody ?? "",
			attachments: options.attachments ?? [],
			parent: options.parent ?? original,
			channels: [this],
		});
		return this.send(m);
	}
}

export const EmailProtocols = Object.freeze({
	SMTP: "smtp",
	IMAP: "imap",
	POP3: "pop3",
});

export { EmailChannel as EmailChannell };
