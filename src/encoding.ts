import * as iconv from 'iconv-lite';

const ICONV_ENCODINGS = {
	utf8: 'utf8',
	utf8bom: 'utf8',
	gb2312: 'gb2312',
	gbk: 'gbk',
	gb18030: 'gb18030',
	cp950: 'cp950',
	shiftjis: 'shiftjis',
	windows1252: 'win1252'
} as const;

const SOURCE_ENCODING_ALIASES: Readonly<Record<string, string>> = {
	iso88591: 'iso-8859-1',
	iso88593: 'iso-8859-3',
	iso885915: 'iso-8859-15',
	eucjp: 'euc-jp',
	euckr: 'euc-kr',
	utf16be: 'utf-16be'
};

export type SupportedEncoding = keyof typeof ICONV_ENCODINGS;

export class EncodingLossError extends Error {
	constructor(encoding: string) {
		super(`The text cannot be represented without data loss in ${encoding}.`);
		this.name = 'EncodingLossError';
	}
}

export function isSupportedEncoding(encoding: string): encoding is SupportedEncoding {
	return Object.hasOwn(ICONV_ENCODINGS, encoding);
}

export function encodeText(text: string, encoding: string): Uint8Array {
	if (!isSupportedEncoding(encoding)) {
		throw new Error(`Unsupported encoding: ${encoding}`);
	}
	const iconvEncoding = ICONV_ENCODINGS[encoding];

	const encoded = iconv.encode(text, iconvEncoding);
	const bytes = encoding === 'utf8bom'
		? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), encoded])
		: encoded;

	if (decodeText(bytes, encoding) !== text) {
		throw new EncodingLossError(encoding);
	}

	return bytes;
}

export function decodeText(bytes: Uint8Array, encoding: string): string {
	const iconvEncoding = (isSupportedEncoding(encoding) ? ICONV_ENCODINGS[encoding] : undefined)
		?? SOURCE_ENCODING_ALIASES[encoding]
		?? encoding;
	if (!iconv.encodingExists(iconvEncoding)) {
		throw new Error(`Unsupported encoding: ${encoding}`);
	}

	return iconv.decode(Buffer.from(bytes), iconvEncoding);
}

export function inferSourceEncoding(
	bytes: Uint8Array,
	rememberedEncoding: string | undefined,
	documentEncoding: string | undefined
): string | undefined {
	if (isUtf8Bytes(bytes)) {
		return 'utf8';
	}

	return rememberedEncoding ?? documentEncoding;
}

export function isUtf8Bytes(bytes: Uint8Array): boolean {
	try {
		new TextDecoder('utf-8', { fatal: true }).decode(bytes);
		return true;
	} catch {
		return false;
	}
}
