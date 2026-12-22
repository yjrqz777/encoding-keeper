export type EncodingRecords = Record<string, string>;

export interface EncodingRecordFile {
	version: 1;
	files: EncodingRecords;
	folders: EncodingRecords;
}

export function createEmptyRecordFile(): EncodingRecordFile {
	return {
		version: 1,
		files: {},
		folders: {}
	};
}

export function setEncodingRecord(records: EncodingRecords, key: string, encoding: string): void {
	Object.defineProperty(records, key, {
		value: encoding,
		enumerable: true,
		configurable: true,
		writable: true
	});
}

export function parseEncodingRecordFile(content: string): EncodingRecordFile {
	const parsed: unknown = JSON.parse(content);
	if (!isObjectRecord(parsed) || parsed.version !== 1) {
		throw new Error('The encoding record file has an unsupported format or version.');
	}

	return {
		version: 1,
		files: parseEncodingMap(parsed.files, 'files'),
		folders: parseEncodingMap(parsed.folders, 'folders')
	};
}

function parseEncodingMap(value: unknown, section: string): EncodingRecords {
	if (!isObjectRecord(value)) {
		throw new Error(`The encoding record file has an invalid "${section}" section.`);
	}

	const entries = Object.entries(value);
	for (const [recordKey, encoding] of entries) {
		if (typeof encoding !== 'string' || encoding.trim().length === 0) {
			throw new Error(`The encoding record for "${recordKey}" has an invalid encoding value.`);
		}
	}

	return Object.fromEntries(entries) as EncodingRecords;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}
