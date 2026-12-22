import * as assert from 'assert';
import {
	decodeText,
	encodeText,
	EncodingLossError,
	inferSourceEncoding,
	isSupportedEncoding
} from '../encoding';
import { createEmptyRecordFile, parseEncodingRecordFile, setEncodingRecord } from '../encoding-records';

suite('Extension Test Suite', () => {
	test('round-trips text through each supported encoding', () => {
		const samples: Record<string, string> = {
			utf8: 'Text with 中文 and 🧪.',
			utf8bom: 'Text with 中文 and 🧪.',
			gb2312: '简体中文',
			gbk: '简体中文',
			gb18030: '简体中文𠀋',
			cp950: '繁體中文',
			shiftjis: '日本語',
			windows1252: 'Résumé €'
		};

		for (const [encoding, text] of Object.entries(samples)) {
			assert.strictEqual(isSupportedEncoding(encoding), true);
			assert.strictEqual(decodeText(encodeText(text, encoding), encoding), text, encoding);
		}
	});

	test('adds a UTF-8 BOM only for the BOM encoding', () => {
		const bytes = encodeText('hello', 'utf8bom');
		assert.deepStrictEqual(Array.from(bytes.slice(0, 3)), [0xef, 0xbb, 0xbf]);
		assert.deepStrictEqual(Array.from(encodeText('hello', 'utf8')), [0x68, 0x65, 0x6c, 0x6c, 0x6f]);
	});

	test('rejects text that would be replaced during conversion', () => {
		assert.throws(() => encodeText('中文 🧪', 'gbk'), EncodingLossError);
	});

	test('decodes valid custom VS Code source encodings', () => {
		assert.strictEqual(decodeText(Uint8Array.from([0xe9]), 'iso88591'), 'é');
		assert.strictEqual(decodeText(Uint8Array.from([0x00, 0x41]), 'utf16be'), 'A');
	});

	test('prefers valid UTF-8 bytes before remembered or displayed encodings', () => {
		assert.strictEqual(inferSourceEncoding(new TextEncoder().encode('中文'), 'gbk', 'shiftjis'), 'utf8');
		assert.strictEqual(inferSourceEncoding(Uint8Array.from([0xff]), 'gbk', 'shiftjis'), 'gbk');
		assert.strictEqual(inferSourceEncoding(Uint8Array.from([0xff]), undefined, 'shiftjis'), 'shiftjis');
	});

	test('parses valid encoding records and preserves special path keys', () => {
		const records = parseEncodingRecordFile(
			'{"version":1,"files":{"legacy/file.txt":"gbk","__proto__":"utf8"},"folders":{"legacy":"gb18030"}}'
		);

		assert.strictEqual(records.files['legacy/file.txt'], 'gbk');
		assert.strictEqual(Object.hasOwn(records.files, '__proto__'), true);
		assert.strictEqual(records.folders.legacy, 'gb18030');
	});

	test('preserves custom VS Code encodings in valid records', () => {
		const records = parseEncodingRecordFile(JSON.stringify({
			version: 1,
			files: { 'legacy/file.txt': 'iso88591' },
			folders: {}
		}));
		assert.strictEqual(records.files['legacy/file.txt'], 'iso88591');
	});

	test('rejects malformed or invalid encoding records instead of clearing them', () => {
		assert.throws(() => parseEncodingRecordFile('{'), SyntaxError);
		assert.throws(() => parseEncodingRecordFile(JSON.stringify({ version: 2, files: {}, folders: {} })));
		assert.throws(() => parseEncodingRecordFile(JSON.stringify({ version: 1, files: {}, folders: [] })));
		assert.throws(() => parseEncodingRecordFile(JSON.stringify({
			version: 1,
			files: { 'legacy/file.txt': '' },
			folders: {}
		})));
	});

	test('stores special path keys without changing the record map prototype', () => {
		const records = createEmptyRecordFile();
		setEncodingRecord(records.files, '__proto__', 'utf8');
		assert.strictEqual(records.files['__proto__'], 'utf8');
		assert.strictEqual(Object.getPrototypeOf(records.files), Object.prototype);
	});

	test('creates an empty versioned record file', () => {
		assert.deepStrictEqual(createEmptyRecordFile(), { version: 1, files: {}, folders: {} });
	});
});
