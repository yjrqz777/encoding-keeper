import * as path from 'path';
import * as vscode from 'vscode';
import { decodeText, encodeText, EncodingLossError, inferSourceEncoding, type SupportedEncoding } from './encoding';
import {
	createEmptyRecordFile,
	parseEncodingRecordFile,
	setEncodingRecord,
	type EncodingRecordFile
} from './encoding-records';

const RECORD_FILE_NAME = 'encoding-keeper.json';
const EXCLUDED_FOLDER_NAMES = new Set([
	'.git',
	'.vscode',
	'.vscode-test',
	'.vscode-extension-host',
	'node_modules',
	'dist',
	'out',
	'coverage'
]);

interface EncodingChoice {
	command: string;
	convertCommand: string;
	encoding: SupportedEncoding;
	label: string;
}

interface ConversionSummary {
	converted: vscode.Uri[];
	skipped: string[];
	failed: string[];
	cancelled: boolean;
}

interface FileCollection {
	files: vscode.Uri[];
	skippedPaths: vscode.Uri[];
}

const COMMON_ENCODINGS: EncodingChoice[] = [
	{ command: 'encodingKeeper.recordUtf8', convertCommand: 'encodingKeeper.convertUtf8', encoding: 'utf8', label: 'UTF-8' },
	{ command: 'encodingKeeper.recordGb2312', convertCommand: 'encodingKeeper.convertGb2312', encoding: 'gb2312', label: 'GB2312' },
	{ command: 'encodingKeeper.recordGbk', convertCommand: 'encodingKeeper.convertGbk', encoding: 'gbk', label: 'GBK' },
	{ command: 'encodingKeeper.recordUtf8Bom', convertCommand: 'encodingKeeper.convertUtf8Bom', encoding: 'utf8bom', label: 'UTF-8 with BOM' },
	{ command: 'encodingKeeper.recordGb18030', convertCommand: 'encodingKeeper.convertGb18030', encoding: 'gb18030', label: 'GB18030' },
	{ command: 'encodingKeeper.recordBig5', convertCommand: 'encodingKeeper.convertBig5', encoding: 'cp950', label: 'Big5' },
	{ command: 'encodingKeeper.recordShiftJis', convertCommand: 'encodingKeeper.convertShiftJis', encoding: 'shiftjis', label: 'Shift JIS' },
	{ command: 'encodingKeeper.recordWindows1252', convertCommand: 'encodingKeeper.convertWindows1252', encoding: 'windows1252', label: 'Windows 1252' }
];

let statusBarItem: vscode.StatusBarItem;
const observedEncodings = new Map<string, string>();
const restoringUris = new Set<string>();
const recordCache = new Map<string, EncodingRecordFile>();

export function activate(context: vscode.ExtensionContext) {
	statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
	statusBarItem.command = 'encodingKeeper.showCurrentEncoding';
	statusBarItem.tooltip = vscode.l10n.t('Show current file encoding');

	context.subscriptions.push(
		statusBarItem,
		vscode.commands.registerCommand('encodingKeeper.showCurrentEncoding', showCurrentEncoding),
		vscode.commands.registerCommand('encodingKeeper.openWithRememberedEncoding', openWithRememberedEncoding),
		vscode.commands.registerCommand('encodingKeeper.clearEncodingRecord', clearEncodingRecord),
		vscode.commands.registerCommand('encodingKeeper.clearAllEncodingRecords', clearAllEncodingRecords),
		...COMMON_ENCODINGS.map((choice) => vscode.commands.registerCommand(
			choice.command,
			(uri?: vscode.Uri) => recordEncodingFromMenu(choice, uri)
		)),
		...COMMON_ENCODINGS.map((choice) => vscode.commands.registerCommand(
			choice.convertCommand,
			(uri?: vscode.Uri) => convertEncodingFromMenu(choice, uri)
		)),
		vscode.window.onDidChangeActiveTextEditor(() => {
			void updateStatusBar();
		}),
		vscode.workspace.onDidOpenTextDocument((document) => {
			void handleDocumentOpened(document);
		}),
		vscode.workspace.onDidChangeTextDocument((event) => {
			void handleDocumentEncodingChanged(event.document);
		}),
		vscode.workspace.onDidCloseTextDocument((document) => {
			observedEncodings.delete(getUriKey(document.uri));
		}),
		...createRecordFileWatcher()
	);

	for (const document of vscode.workspace.textDocuments) {
		void handleDocumentOpened(document);
	}

	void updateStatusBar();
}

export function deactivate() {}

async function handleDocumentOpened(document: vscode.TextDocument): Promise<void> {
	try {
		const recordTargetUri = getEncodingRecordTargetUri(document.uri);
		if (!recordTargetUri) {
			return;
		}

		const rememberedEncoding = await getRememberedEncoding(recordTargetUri);
		if (!rememberedEncoding) {
			rememberObservedEncoding(document);
			void updateStatusBar();
			return;
		}

		if (document.encoding === rememberedEncoding) {
			rememberObservedEncoding(document);
			void updateStatusBar();
			return;
		}

		await reopenWithEncoding(document.uri, rememberedEncoding, false);
	} catch (error) {
		showError('Failed to restore remembered encoding.', error);
	}
}

function createRecordFileWatcher(): vscode.Disposable[] {
	const watcher = vscode.workspace.createFileSystemWatcher('**/.vscode/encoding-keeper.json');
	const invalidateRecordCache = (uri: vscode.Uri) => {
		const folder = vscode.workspace.getWorkspaceFolder(uri);
		if (folder) {
			recordCache.delete(getUriKey(folder.uri));
		}
	};

	return [
		watcher,
		watcher.onDidCreate(invalidateRecordCache),
		watcher.onDidChange(invalidateRecordCache),
		watcher.onDidDelete(invalidateRecordCache)
	];
}

async function handleDocumentEncodingChanged(document: vscode.TextDocument): Promise<void> {
	try {
		if (!isLocalFileDocument(document)) {
			return;
		}

		const uriKey = getUriKey(document.uri);
		const previousEncoding = observedEncodings.get(uriKey);

		if (previousEncoding === document.encoding) {
			return;
		}

		observedEncodings.set(uriKey, document.encoding);
		void updateStatusBar();

		if (!previousEncoding || restoringUris.has(uriKey)) {
			return;
		}

		await saveRememberedEncoding(document.uri, document.encoding);
	} catch (error) {
		showError('Failed to record encoding change.', error);
	}
}

async function showCurrentEncoding(): Promise<void> {
	try {
		const document = getActiveFileDocument();
		if (!document) {
			return;
		}

		void vscode.window.showInformationMessage(vscode.l10n.t('Current encoding: {0}', document.encoding));
		void updateStatusBar();
	} catch (error) {
		showError('Failed to show current encoding.', error);
	}
}

async function recordEncodingFromMenu(choice: EncodingChoice, uriFromMenu?: vscode.Uri): Promise<void> {
	try {
		const uri = uriFromMenu ?? getActiveFileDocument()?.uri;
		if (!uri || uri.scheme !== 'file') {
			void vscode.window.showInformationMessage(vscode.l10n.t('Encoding Keeper only supports local files and folders.'));
			return;
		}

		const saved = await saveMenuEncodingRecord(uri, choice.encoding);
		if (!saved) {
			return;
		}

		void updateStatusBar();
		void vscode.window.showInformationMessage(vscode.l10n.t('Recorded {0} for {1}.', choice.label, uri.fsPath));
	} catch (error) {
		showError(vscode.l10n.t('Failed to record {0}.', choice.label), error);
	}
}

async function convertEncodingFromMenu(choice: EncodingChoice, uriFromMenu?: vscode.Uri): Promise<void> {
	try {
		const uri = uriFromMenu ?? getActiveFileDocument()?.uri;
		if (!uri || uri.scheme !== 'file') {
			void vscode.window.showInformationMessage(vscode.l10n.t('Encoding Keeper only supports local files and folders.'));
			return;
		}

		const targetIsDirectory = await isDirectory(uri);
		if (targetIsDirectory) {
			await convertFolderEncoding(uri, choice);
			return;
		}

		const summary = createConversionSummary();
		await convertFileToEncoding(uri, choice, summary);
		await saveConvertedEncodingRecords(undefined, summary.converted, choice.encoding);
		void updateStatusBar();
		showConversionSummary(choice, summary);
	} catch (error) {
		showError(vscode.l10n.t('Failed to convert to {0}.', choice.label), error);
	}
}

async function convertFolderEncoding(uri: vscode.Uri, choice: EncodingChoice): Promise<void> {
	const collection = await collectFiles(uri);
	if (collection.files.length === 0) {
		const skippedCount = collection.skippedPaths.length;
		const message = skippedCount > 0
			? vscode.l10n.t('No eligible files found. Skipped {0} protected or linked path(s).', skippedCount)
			: vscode.l10n.t('No eligible files found in this folder.');
		void vscode.window.showInformationMessage(message);
		return;
	}

	const confirmation = await vscode.window.showWarningMessage(
		vscode.l10n.t('Convert {0} file(s) under "{1}" to {2}? Git, VS Code, dependency, build-output, and coverage directories, plus symbolic links, are skipped.', collection.files.length, uri.fsPath, choice.label),
		{ modal: true },
		vscode.l10n.t('Convert')
	);

	if (confirmation !== vscode.l10n.t('Convert')) {
		return;
	}

	const summary = await vscode.window.withProgress(
		{
			location: vscode.ProgressLocation.Notification,
			title: vscode.l10n.t('Encoding Keeper: converting to {0}', choice.label),
			cancellable: true
		},
		async (progress, token) => {
			const result = createConversionSummary();
			for (let index = 0; index < collection.files.length; index++) {
				if (token.isCancellationRequested) {
					result.cancelled = true;
					break;
				}

				progress.report({
					message: `${index + 1}/${collection.files.length} ${vscode.workspace.asRelativePath(collection.files[index], false)}`
				});
				await convertFileToEncoding(collection.files[index], choice, result);
			}
			result.cancelled = token.isCancellationRequested;
			return result;
		}
	);

	for (const skippedPath of collection.skippedPaths) {
		summary.skipped.push(vscode.l10n.t('{0} (excluded from folder conversion)', skippedPath.fsPath));
	}

	const canRememberFolderEncoding = collection.skippedPaths.length === 0
		&& summary.converted.length === collection.files.length
		&& summary.skipped.length === 0
		&& summary.failed.length === 0
		&& !summary.cancelled;
	await saveConvertedEncodingRecords(
		canRememberFolderEncoding ? uri : undefined,
		summary.converted,
		choice.encoding
	);
	void updateStatusBar();
	showConversionSummary(choice, summary);
}

async function openWithRememberedEncoding(uriFromMenu?: vscode.Uri): Promise<void> {
	try {
		const uri = getTargetFileUri(uriFromMenu);
		if (!uri) {
			return;
		}

		const rememberedEncoding = await getRememberedEncoding(uri);
		if (!rememberedEncoding) {
			void vscode.window.showInformationMessage(vscode.l10n.t('No remembered encoding for this file.'));
			return;
		}

		await reopenWithEncoding(uri, rememberedEncoding, true);
	} catch (error) {
		showError('Failed to open with remembered encoding.', error);
	}
}

async function clearEncodingRecord(uriFromMenu?: vscode.Uri): Promise<void> {
	try {
		const uri = getTargetFileUri(uriFromMenu);
		if (!uri) {
			return;
		}

		const folder = vscode.workspace.getWorkspaceFolder(uri);
		if (!folder) {
			void vscode.window.showInformationMessage(vscode.l10n.t('Encoding Keeper only records paths inside a workspace folder.'));
			return;
		}

		const records = await readRecords(folder);
		const recordKey = getRecordKey(uri, folder);
		if (!Object.hasOwn(records.files, recordKey) && !Object.hasOwn(records.folders, recordKey)) {
			void vscode.window.showInformationMessage(
				vscode.l10n.t('No encoding record is set directly for this path. A parent folder record may still apply.')
			);
			return;
		}

		delete records.files[recordKey];
		delete records.folders[recordKey];
		await writeRecords(folder, records);
		void updateStatusBar();
		void vscode.window.showInformationMessage(vscode.l10n.t('Encoding record cleared for the selected path.'));
	} catch (error) {
		showError('Failed to clear encoding record.', error);
	}
}

async function clearAllEncodingRecords(): Promise<void> {
	try {
		const folders = vscode.workspace.workspaceFolders ?? [];
		if (folders.length === 0) {
			void vscode.window.showInformationMessage(vscode.l10n.t('No workspace folder is open.'));
			return;
		}

		const confirmation = await vscode.window.showWarningMessage(
			vscode.l10n.t('Clear all remembered encodings in this workspace?'),
			{ modal: true },
			vscode.l10n.t('Clear All')
		);

		if (confirmation !== vscode.l10n.t('Clear All')) {
			return;
		}

		for (const folder of folders) {
			await writeRecords(folder, createEmptyRecordFile());
		}

		void updateStatusBar();
		void vscode.window.showInformationMessage(vscode.l10n.t('All encoding records cleared.'));
	} catch (error) {
		showError('Failed to clear all encoding records.', error);
	}
}

async function reopenWithEncoding(uri: vscode.Uri, encoding: string, reveal: boolean): Promise<void> {
	const uriKey = getUriKey(uri);
	const openDocument = findOpenDocument(uri);

	if (openDocument?.isDirty && openDocument.encoding !== encoding) {
		void vscode.window.showWarningMessage(
			vscode.l10n.t('Save or close this file before reopening it with remembered encoding {0}.', encoding)
		);
		rememberObservedEncoding(openDocument);
		return;
	}

	restoringUris.add(uriKey);
	try {
		const document = await vscode.workspace.openTextDocument(uri, { encoding });
		rememberObservedEncoding(document);

		if (reveal) {
			await vscode.window.showTextDocument(document);
		}

		if (document.encoding !== encoding) {
			void vscode.window.showWarningMessage(
				vscode.l10n.t('Tried to reopen with remembered encoding {0}, but VS Code is using {1}.', encoding, document.encoding)
			);
		}

		void updateStatusBar();
	} finally {
		restoringUris.delete(uriKey);
	}
}

async function convertFileToEncoding(
	uri: vscode.Uri,
	choice: EncodingChoice,
	summary: ConversionSummary
): Promise<void> {
	try {
		const openDocument = findOpenDocument(uri);
		const wasOpen = Boolean(openDocument);
		const wasActive = vscode.window.activeTextEditor?.document.uri.toString() === getUriKey(uri);
		if (openDocument?.isDirty) {
			summary.skipped.push(vscode.l10n.t('{0} (unsaved changes)', uri.fsPath));
			return;
		}

		const bytes = await vscode.workspace.fs.readFile(uri);
		if (containsNullByte(bytes)) {
			summary.skipped.push(vscode.l10n.t('{0} (binary file)', uri.fsPath));
			return;
		}

		const rememberedEncoding = await getRememberedEncoding(uri);
		const sourceEncoding = inferSourceEncoding(bytes, rememberedEncoding, openDocument?.encoding);
		const text = sourceEncoding
			? decodeText(bytes, sourceEncoding)
			: (openDocument ?? await vscode.workspace.openTextDocument(uri)).getText();
		const encodedBytes = encodeText(text, choice.encoding);

		if (wasOpen) {
			const tabsClosed = await closeOpenTabsForUri(uri);
			if (!tabsClosed) {
				summary.skipped.push(vscode.l10n.t('{0} (editor tab could not be closed)', uri.fsPath));
				return;
			}
		}

		await vscode.workspace.fs.writeFile(uri, encodedBytes);
		summary.converted.push(uri);

		if (wasOpen) {
			await reopenWithEncoding(uri, choice.encoding, wasActive);
		}
	} catch (error) {
		const detail = error instanceof Error ? error.message : String(error);
		if (error instanceof EncodingLossError) {
			summary.skipped.push(vscode.l10n.t('{0} (characters cannot be represented in {1})', uri.fsPath, choice.label));
		} else {
			summary.failed.push(`${uri.fsPath} (${detail})`);
		}
	}
}

async function closeOpenTabsForUri(uri: vscode.Uri): Promise<boolean> {
	const tabs = vscode.window.tabGroups.all
		.flatMap((group) => group.tabs)
		.filter((tab) => isTabForUri(tab, uri));

	if (tabs.length === 0) {
		return true;
	}

	return vscode.window.tabGroups.close(tabs, true);
}

function isTabForUri(tab: vscode.Tab, uri: vscode.Uri): boolean {
	const input = tab.input;
	if (input instanceof vscode.TabInputText) {
		return getUriKey(input.uri) === getUriKey(uri);
	}

	if (input instanceof vscode.TabInputTextDiff) {
		return getUriKey(input.original) === getUriKey(uri) || getUriKey(input.modified) === getUriKey(uri);
	}

	return false;
}

async function collectFiles(uri: vscode.Uri): Promise<FileCollection> {
	const collection: FileCollection = { files: [], skippedPaths: [] };
	const currentFolderName = path.basename(uri.fsPath).toLowerCase();
	const stat = await vscode.workspace.fs.stat(uri);
	if ((stat.type & vscode.FileType.SymbolicLink) !== 0 || EXCLUDED_FOLDER_NAMES.has(currentFolderName)) {
		collection.skippedPaths.push(uri);
		return collection;
	}

	const entries = await vscode.workspace.fs.readDirectory(uri);

	for (const [name, type] of entries) {
		const child = vscode.Uri.joinPath(uri, name);
		if ((type & vscode.FileType.SymbolicLink) !== 0) {
			collection.skippedPaths.push(child);
			continue;
		}

		if ((type & vscode.FileType.Directory) !== 0) {
			if (EXCLUDED_FOLDER_NAMES.has(name.toLowerCase())) {
				collection.skippedPaths.push(child);
				continue;
			}

			const nestedCollection = await collectFiles(child);
			collection.files.push(...nestedCollection.files);
			collection.skippedPaths.push(...nestedCollection.skippedPaths);
			continue;
		}

		if ((type & vscode.FileType.File) !== 0) {
			collection.files.push(child);
			continue;
		}

		collection.skippedPaths.push(child);
	}

	return collection;
}

async function saveConvertedEncodingRecords(
	folderUri: vscode.Uri | undefined,
	fileUris: vscode.Uri[],
	encoding: string
): Promise<void> {
	const recordsByFolder = new Map<string, { folder: vscode.WorkspaceFolder; records: EncodingRecordFile }>();

	async function getRecords(folder: vscode.WorkspaceFolder) {
		const folderKey = getUriKey(folder.uri);
		const cached = recordsByFolder.get(folderKey);
		if (cached) {
			return cached.records;
		}

		const records = await readRecords(folder);
		recordsByFolder.set(folderKey, { folder, records });
		return records;
	}

	if (folderUri) {
		const workspaceFolder = vscode.workspace.getWorkspaceFolder(folderUri);
		if (workspaceFolder) {
			const records = await getRecords(workspaceFolder);
			setEncodingRecord(records.folders, getRecordKey(folderUri, workspaceFolder), encoding);
		}
	} else {
		for (const fileUri of fileUris) {
			const workspaceFolder = vscode.workspace.getWorkspaceFolder(fileUri);
			if (!workspaceFolder) {
				continue;
			}

			const records = await getRecords(workspaceFolder);
			setEncodingRecord(records.files, getRecordKey(fileUri, workspaceFolder), encoding);
		}
	}

	for (const { folder, records } of recordsByFolder.values()) {
		await writeRecords(folder, records);
	}
}

function containsNullByte(bytes: Uint8Array): boolean {
	return bytes.includes(0);
}

function createConversionSummary(): ConversionSummary {
	return {
		converted: [],
		skipped: [],
		failed: [],
		cancelled: false
	};
}

function showConversionSummary(choice: EncodingChoice, summary: ConversionSummary): void {
	const message = summary.cancelled
		? vscode.l10n.t('Conversion stopped. Converted {0} file(s) to {1}.', summary.converted.length, choice.label)
		: vscode.l10n.t('Converted {0} file(s) to {1}.', summary.converted.length, choice.label);
	const details = [
		...summary.skipped.slice(0, 3).map((entry) => vscode.l10n.t('Skipped: {0}', entry)),
		...summary.failed.slice(0, 3).map((entry) => vscode.l10n.t('Failed: {0}', entry))
	];
	const remaining = summary.skipped.length + summary.failed.length - details.length;
	const suffix = remaining > 0 ? ` ${vscode.l10n.t('{0} more issue(s).', remaining)}` : '';

	if (summary.skipped.length > 0 || summary.failed.length > 0) {
		void vscode.window.showWarningMessage(vscode.l10n.t('{0} {1}{2}', message, details.join(' '), suffix));
		return;
	}

	void vscode.window.showInformationMessage(message);
}

async function getRememberedEncoding(uri: vscode.Uri): Promise<string | undefined> {
	const folder = vscode.workspace.getWorkspaceFolder(uri);
	if (!folder) {
		return undefined;
	}

	const records = await readRecords(folder);
	const recordKey = getRecordKey(uri, folder);
	const fileEncoding = Object.hasOwn(records.files, recordKey) ? records.files[recordKey] : undefined;
	return fileEncoding ?? getFolderEncodingRecord(recordKey, records);
}

async function saveRememberedEncoding(uri: vscode.Uri, encoding: string): Promise<void> {
	const folder = vscode.workspace.getWorkspaceFolder(uri);
	if (!folder) {
		return;
	}

	const records = await readRecords(folder);
	const recordKey = getRecordKey(uri, folder);

	if (records.files[recordKey] === encoding) {
		return;
	}

	setEncodingRecord(records.files, recordKey, encoding);
	await writeRecords(folder, records);
}

async function saveMenuEncodingRecord(uri: vscode.Uri, encoding: string): Promise<boolean> {
	const folder = vscode.workspace.getWorkspaceFolder(uri);
	if (!folder) {
		void vscode.window.showInformationMessage(vscode.l10n.t('Encoding Keeper only records paths inside a workspace folder.'));
		return false;
	}

	const records = await readRecords(folder);
	const recordKey = getRecordKey(uri, folder);

	if (await isDirectory(uri)) {
		setEncodingRecord(records.folders, recordKey, encoding);
	} else {
		setEncodingRecord(records.files, recordKey, encoding);
	}

	await writeRecords(folder, records);
	return true;
}

async function isDirectory(uri: vscode.Uri): Promise<boolean> {
	const stat = await vscode.workspace.fs.stat(uri);
	return (stat.type & vscode.FileType.Directory) !== 0;
}

async function readRecords(folder: vscode.WorkspaceFolder): Promise<EncodingRecordFile> {
	const folderKey = getUriKey(folder.uri);
	const cachedRecords = recordCache.get(folderKey);
	if (cachedRecords) {
		return cachedRecords;
	}

	let bytes: Uint8Array;
	try {
		bytes = await vscode.workspace.fs.readFile(getRecordFileUri(folder));
	} catch (error) {
		if (!(error instanceof vscode.FileSystemError) || error.code !== 'FileNotFound') {
			throw error;
		}

		const records = createEmptyRecordFile();
		recordCache.set(folderKey, records);
		return records;
	}

	const records = parseEncodingRecordFile(new TextDecoder().decode(bytes));
	recordCache.set(folderKey, records);
	return records;
}

async function writeRecords(folder: vscode.WorkspaceFolder, records: EncodingRecordFile): Promise<void> {
	const recordFileUri = getRecordFileUri(folder);
	await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(folder.uri, '.vscode'));
	await vscode.workspace.fs.writeFile(
		recordFileUri,
		new TextEncoder().encode(`${JSON.stringify(records, null, 2)}\n`)
	);
	recordCache.set(getUriKey(folder.uri), records);
}

function getFolderEncodingRecord(fileRecordKey: string, records: EncodingRecordFile): string | undefined {
	const segments = fileRecordKey.split('/');

	while (segments.length > 1) {
		segments.pop();
		const folderKey = segments.join('/');
		const encoding = Object.hasOwn(records.folders, folderKey) ? records.folders[folderKey] : undefined;
		if (encoding) {
			return encoding;
		}
	}

	return Object.hasOwn(records.folders, '') ? records.folders[''] : undefined;
}

async function updateStatusBar(): Promise<void> {
	const editor = vscode.window.activeTextEditor;
	if (!editor || !isLocalFileDocument(editor.document)) {
		statusBarItem.hide();
		return;
	}

	const document = editor.document;
	const activeUriKey = getUriKey(document.uri);
	const currentEncoding = document.encoding;
	try {
		const rememberedEncoding = await getRememberedEncoding(document.uri);

		const activeDocument = vscode.window.activeTextEditor?.document;
		if (activeDocument?.uri.toString() !== activeUriKey || activeDocument.encoding !== currentEncoding) {
			return;
		}

		statusBarItem.text = rememberedEncoding && rememberedEncoding !== currentEncoding
			? vscode.l10n.t('Encoding: {0} / remembered: {1}', currentEncoding, rememberedEncoding)
			: vscode.l10n.t('Encoding: {0}', currentEncoding);
		statusBarItem.tooltip = vscode.l10n.t('Show current file encoding');
		statusBarItem.show();
	} catch (error) {
		console.error('Failed to read the active file encoding record.', error);
		const activeDocument = vscode.window.activeTextEditor?.document;
		if (activeDocument?.uri.toString() === activeUriKey && activeDocument.encoding === currentEncoding) {
			statusBarItem.text = vscode.l10n.t('Encoding: {0}', currentEncoding);
			statusBarItem.tooltip = vscode.l10n.t('Could not read the saved encoding record.');
			statusBarItem.show();
		}
	}
}

function rememberObservedEncoding(document: vscode.TextDocument): void {
	observedEncodings.set(getUriKey(document.uri), document.encoding);
}

function isLocalFileDocument(document: vscode.TextDocument): boolean {
	return document.uri.scheme === 'file';
}

function getEncodingRecordTargetUri(uri: vscode.Uri): vscode.Uri | undefined {
	if (uri.scheme === 'file') {
		return uri;
	}

	if (uri.scheme !== 'git') {
		return undefined;
	}

	try {
		const query = JSON.parse(uri.query) as { path?: unknown };
		if (typeof query.path === 'string' && path.isAbsolute(query.path)) {
			return vscode.Uri.file(query.path);
		}
	} catch {
		// Older Git URI variants can still expose the original file path directly.
	}

	if (path.isAbsolute(uri.fsPath)) {
		return vscode.Uri.file(uri.fsPath);
	}

	return undefined;
}

function getRecordFileUri(folder: vscode.WorkspaceFolder): vscode.Uri {
	return vscode.Uri.joinPath(folder.uri, '.vscode', RECORD_FILE_NAME);
}

function getRecordKey(uri: vscode.Uri, folder: vscode.WorkspaceFolder): string {
	return path.relative(folder.uri.fsPath, uri.fsPath).replace(/\\/g, '/');
}

function getUriKey(uri: vscode.Uri): string {
	return uri.toString();
}

function getActiveFileDocument(): vscode.TextDocument | undefined {
	const document = vscode.window.activeTextEditor?.document;
	if (!document) {
		void vscode.window.showInformationMessage(vscode.l10n.t('No active editor.'));
		return undefined;
	}

	if (!isLocalFileDocument(document)) {
		void vscode.window.showInformationMessage(vscode.l10n.t('Encoding Keeper only supports local files.'));
		return undefined;
	}

	return document;
}

function getTargetFileUri(uriFromMenu?: vscode.Uri): vscode.Uri | undefined {
	if (uriFromMenu) {
		if (uriFromMenu.scheme !== 'file') {
			void vscode.window.showInformationMessage(vscode.l10n.t('Encoding Keeper only supports local files.'));
			return undefined;
		}

		return uriFromMenu;
	}

	return getActiveFileDocument()?.uri;
}

function findOpenDocument(uri: vscode.Uri): vscode.TextDocument | undefined {
	const uriKey = getUriKey(uri);
	return vscode.workspace.textDocuments.find((document) => getUriKey(document.uri) === uriKey);
}

function showError(message: string, error: unknown): void {
	const detail = error instanceof Error ? error.message : String(error);
	void vscode.window.showErrorMessage(vscode.l10n.t('{0} {1}', vscode.l10n.t(message), detail));
}
