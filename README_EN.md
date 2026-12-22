# Encoding Keeper

[中文文档](README.md)

Encoding Keeper is a VS Code extension for projects that contain files with mixed encodings. It remembers the preferred encoding for individual files or folders, restores that encoding when files are opened, and can convert files or folders to another encoding.

## Features

- Record an encoding for a file or folder from the Explorer context menu.
- Store records in `.vscode/encoding-keeper.json` inside the workspace.
- Automatically reopen files with the remembered encoding.
- Prefer exact file records over folder records.
- Show the active file encoding in the status bar.
- Automatically restore remembered encodings for both working-tree files and VS Code Git diff documents.
- Convert a file or folder to another encoding.
- Ask for confirmation before converting a folder, and allow the conversion to be cancelled.
- Skip `.git`, `node_modules`, and symbolic links during folder conversion.
- Skip conversions that would replace characters unsupported by the target encoding.
- Skip dirty files during conversion to avoid overwriting unsaved changes.

## Supported Encodings

- UTF-8
- UTF-8 with BOM
- GB2312
- GBK
- GB18030
- Big5
- Shift JIS
- Windows 1252

## Usage

### Record an Encoding

Right-click a file or folder in Explorer, then choose:

```text
Encoding Keeper: Remember Encoding
```

Select the encoding to remember. Folder records apply to files inside that folder unless a file has its own exact record.

### Convert Encoding

Right-click a file or folder in Explorer, then choose:

```text
Encoding Keeper: Convert Encoding To
```

Select the target encoding. File conversion runs immediately. Folder conversion shows a confirmation dialog first, then processes files recursively.

Folder conversion excludes Git metadata, VS Code settings and test installations, dependencies, generated build output, coverage output, and symbolic links. You can still convert an individual file inside an excluded directory by selecting that file directly.

When converting an open file, Encoding Keeper closes the editor tab before writing the converted bytes. If VS Code cannot close the tab, the file is skipped. If the file was active, it is reopened with the target encoding afterward.

Conversion is skipped when the target encoding cannot represent every character. The original file is left unchanged instead of silently replacing characters with `?` or another fallback.

If every eligible file in a folder converts successfully, the target encoding is saved as a folder record. When conversion is cancelled or any file is skipped or fails, only successfully converted files receive individual records. This avoids applying the target encoding to files that were left unchanged.

If the source bytes are valid UTF-8, conversion decodes them as UTF-8 even when the file is currently displayed with the wrong encoding. This avoids saving already-garbled editor text when, for example, a UTF-8 file was opened as GB2312.

## Record File

Encoding records are stored at:

```text
.vscode/encoding-keeper.json
```

Example:

```json
{
  "version": 1,
  "files": {
    "legacy/gb2312.txt": "gb2312"
  },
  "folders": {
    "legacy": "gbk"
  }
}
```

Matching order:

1. Exact file record in `files`.
2. Nearest parent folder record in `folders`.
3. VS Code default encoding behavior.

The record file is validated before use. If it is malformed or uses an unsupported file format, operations that need to read or update records report the problem and leave the file untouched. The explicit “clear all records” command can reset it after confirmation.

## Commands

- `Encoding Keeper: Show Current Encoding`
- `Encoding Keeper: Open with Remembered Encoding`
- `Encoding Keeper: Clear Encoding Record for Selected Path`
- `Encoding Keeper: Clear All Encoding Records in Workspace`
- `Encoding Keeper: Remember Encoding`
- `Encoding Keeper: Convert Encoding To`

The record and conversion actions are also available from the editor context menu. The single-record clear action is available from both the Explorer and editor context menus. Use the Command Palette to clear all records in the workspace.

## Git Diff for Non-UTF-8 Files

When VS Code opens a Git diff, the committed side uses a virtual `git:` document rather than the local `file:` URI. Encoding Keeper maps that Git URI back to the corresponding workspace file, reads its encoding record, and automatically reopens the Git document with the same encoding.

After recording GB2312/GBK for a file, you can use the normal Source Control diff. No separate Encoding Keeper compare command is required. This is equivalent to manually running VS Code's "Reopen with Encoding" action on the Git side of the diff.

## Notes and Limitations

- Encoding detection is conservative, not perfect. Some non-UTF-8 byte sequences can still be valid UTF-8.
- Pure ASCII files are treated as valid UTF-8, which is normally safe because ASCII bytes are shared by many encodings.
- Binary files with NUL bytes are skipped during conversion.
- Files with unsaved editor changes are skipped during conversion.
- A folder record is written only when every eligible file in that folder converts successfully.
- Git metadata, VS Code settings and test installations, dependencies, generated build output, coverage output, and symbolic links are excluded from recursive conversion.

## Requirements

VS Code 1.100.0 or newer is required.

## Development

Install dependencies:

```bash
npm install
```

Compile and bundle:

```bash
npm run compile
```

Run tests:

```bash
npm test
```

Launch the extension locally by pressing `F5` in VS Code.

## Packaging and Publishing

Build the production bundle when you only need to check the release build:

```bash
npm run package
```

Create a VSIX package. This runs the production build through `vscode:prepublish`:

```bash
npm run vsix
```

Install the generated package locally:

```bash
code --install-extension encoding-keeper-0.0.9.vsix
```

The package-only workflow is `.github/workflows/package.yml`. The Marketplace publishing workflow is `.github/workflows/release.yml`; it requires the `VSCE_PAT` repository secret.

## Release Notes

See [CHANGELOG.md](CHANGELOG.md).
